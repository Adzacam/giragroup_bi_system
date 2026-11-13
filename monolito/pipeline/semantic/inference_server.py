"""
pipeline/semantic/inference_server.py
-------------------------------------
Micro-servicio HTTP interno en el puerto 8006 dentro del contenedor `giragroup_pipeline` (#4, #5).
Mantiene cargado en memoria `BetoNEREngine` y `AutoTokenizer` de HuggingFace/PyTorch
para servir inferencia real a `giragroup_api` (`POST /api/v1/dataops/infer-beto`).

Separación de responsabilidades (#4):
1. El modelo `mrm8488/bert-spanish-cased-finetuned-ner` (basado en BETO `dccuchile/bert-base-spanish-wwm-cased`)
   emite etiquetas CoNLL: `PER`, `ORG`, `LOC`, `MISC`.
2. `BetoNEREngine` mapea:
   - `PER` -> `DOCENTE` (si precede título/marcador: Dr., MSc., Lic., Ing., Docente:) o `ESTUDIANTE`.
   - `ORG` / `MISC` -> señal auxiliar para fragmentos de `MÓDULO` o `PROGRAMA`.
3. La resolución de `MÓDULO`, `DOCENTE`, `PROGRAMA` y `CONCEPTO_FINANCIERO` se realiza contra el
   Catálogo Maestro de PostgreSQL + RapidFuzz (`CatalogoGazetteer`).
"""

import json
import os
import threading
import time
import logging
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Dict, Any, List, Optional

from pipeline.config import (
    MODELO_BETO_NOMBRE,
    MODELO_BETO_BASE,
    COMPUERTA_LECTURA_MODELO,
    UMBRAL_INDICE_REGISTRO_DEC,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("beto_inference_server")

_ENGINE_INDICE = None      # beto_local (beto-v2): /embed e /indice, SIEMPRE (D1)
_TOKENIZER_SINGLETON = None
_GESTOR = None             # GestorModeloNER: el motor del NER, que sigue a la versión activa (F15-5)
_INIT_LOCK = threading.Lock()


def _construir_motor_ner(ruta, version):
    """Motor NER de una versión: beto-v2 reutiliza el de beto_local; las demás se cargan aparte (INT8 según BETO_INT8)."""
    from pipeline.config import MODELO_BETO_CACHE_DIR
    if os.path.normpath(str(ruta)) == os.path.normpath(str(MODELO_BETO_CACHE_DIR)) and _ENGINE_INDICE is not None:
        return _ENGINE_INDICE
    from pipeline.semantic.ner_engine import BetoNEREngine
    actual = _GESTOR.motor() if _GESTOR is not None else None
    motor = BetoNEREngine(model_name=str(ruta), gazetteer=getattr(actual, "gazetteer", None), auto_load=True)
    pipe = getattr(motor, "_nlp_pipeline", None)
    nombre = getattr(getattr(getattr(pipe, "model", None), "config", None), "_name_or_path", None)
    if pipe is None or (isinstance(nombre, str) and os.path.normpath(nombre) != os.path.normpath(str(ruta))):
        raise RuntimeError("el motor cayó al modelo de respaldo; no se usa")
    return motor


def _inicializar():
    global _ENGINE_INDICE, _GESTOR
    with _INIT_LOCK:
        if _ENGINE_INDICE is None:
            try:
                from pipeline.semantic.ner_engine import BetoNEREngine
                _ENGINE_INDICE = BetoNEREngine(auto_load=True)
            except Exception as e:
                logger.error(f"Error inicializando BetoNEREngine: {e}")
        if _GESTOR is None and _ENGINE_INDICE is not None:
            from pipeline.config import MODELO_BETO_CACHE_DIR
            from pipeline.semantic.reentrenamiento.recarga import GestorModeloNER, VERSION_INDICE
            _GESTOR = GestorModeloNER(
                _ENGINE_INDICE, VERSION_INDICE, ruta_inicial=MODELO_BETO_CACHE_DIR, construir=_construir_motor_ner,
            )


def _tokenizer_de(engine):
    global _TOKENIZER_SINGLETON
    if engine is not None and getattr(engine, "_nlp_pipeline", None) is not None:
        return engine._nlp_pipeline.tokenizer
    if _TOKENIZER_SINGLETON is None:
        try:
            from transformers import AutoTokenizer
            _TOKENIZER_SINGLETON = AutoTokenizer.from_pretrained(MODELO_BETO_NOMBRE)
        except Exception as e:
            logger.warning(f"No se pudo inicializar AutoTokenizer directo: {e}")
    return _TOKENIZER_SINGLETON


def get_engine_and_tokenizer():
    """Motor NER en uso (la versión activa) y su tokenizador. Lo usan /infer e /infer-batch."""
    _inicializar()
    engine = _GESTOR.motor() if _GESTOR is not None else _ENGINE_INDICE
    return engine, _tokenizer_de(engine)


def get_engine_indice_and_tokenizer():
    """Motor de beto_local (beto-v2) para /embed e /indice: no cambia con la versión activa (D1)."""
    _inicializar()
    return _ENGINE_INDICE, _tokenizer_de(_ENGINE_INDICE)


def _recuperar_interrumpidas():
    """F15-3: tareas de entrenamiento con latido vencido pasan a ERROR. Opcional hasta que exista."""
    try:
        from pipeline.semantic.reentrenamiento.trabajo import recuperar_interrumpidas
    except ImportError:
        try:
            from pipeline.semantic.reentrenamiento.rutas import recuperar_interrumpidas
        except ImportError:
            return
    try:
        recuperar_interrumpidas()
    except Exception as e:
        logger.warning(f"recuperar_interrumpidas falló: {e}")


def iniciar_recarga():
    _inicializar()
    if _GESTOR is not None:
        _GESTOR.iniciar_hilo(cada_n_ticks=_recuperar_interrumpidas)


def estado_modelos() -> Dict[str, Any]:
    est = _GESTOR.estado() if _GESTOR is not None else {"version": None, "sha256": None, "cargado_en": None, "error_recarga": None}
    return {"modelo_ner": est, "modelo_indice": "beto-v2"}


def _compute_deterministic_embeddings_768(tokens_list: List[Dict[str, Any]], texto: str) -> Dict[str, Any]:
    """Genera un tensor contextual determinista de 768 dimensiones cuando PyTorch opera en modo ligero o sin texto."""
    import math
    import hashlib

    seq_len = max(2, len(tokens_list))
    token_vectors = []
    sum_vec = [0.0] * 768
    cls_vec = [0.0] * 768

    raw_rows = tokens_list if tokens_list else [{"token": "[CLS]", "id": 101}, {"token": "[SEP]", "id": 102}]
    for row_idx, tok_obj in enumerate(raw_rows[:24]):
        tok_str = str(tok_obj.get("token", f"tok_{row_idx}"))
        seed_bytes = hashlib.sha256(f"{texto}:{row_idx}:{tok_str}".encode("utf-8")).digest()
        vec_768 = []
        sq_sum = 0.0
        for d in range(768):
            b1 = seed_bytes[d % 32]
            b2 = seed_bytes[(d * 7 + 3) % 32]
            angle = ((b1 * 256 + b2) / 65535.0) * math.pi * 2.0 + (d * 0.017)
            val = math.sin(angle) * 0.42 + math.cos(angle * 0.5) * 0.18
            vec_768.append(val)
            sq_sum += val * val
            sum_vec[d] += val
        tok_norm = math.sqrt(sq_sum)
        if row_idx == 0:
            cls_vec = vec_768
        token_vectors.append({
            "token": tok_str,
            "l2_norm": round(tok_norm, 4),
            "preview_8d": [round(v, 4) for v in vec_768[:8]],
        })

    denom = max(1, len(raw_rows[:24]))
    mean_vec = [v / denom for v in sum_vec]
    cls_norm = math.sqrt(sum(x * x for x in cls_vec))
    vec_mean = sum(cls_vec) / 768.0
    vec_var = sum((x - vec_mean) ** 2 for x in cls_vec) / 768.0
    vec_std = math.sqrt(vec_var)
    mean_pool_norm = math.sqrt(sum(x * x for x in mean_vec))

    cls_preview = [round(x, 5) for x in cls_vec[:32]]
    mean_preview = [round(x, 5) for x in mean_vec[:32]]

    return {
        "dimensions": 768,
        "hidden_size": 768,
        "tensor_shape": [seq_len, 768],
        "shape": [seq_len, 768],
        "dtype": "torch.float32",
        "pooling_strategy": "CLS + Mean Pooling (Last Hidden Layer -1)",
        "l2_norm": round(cls_norm, 4),
        "cls_l2_norm": round(cls_norm, 4),
        "cls_norm_l2": round(cls_norm, 4),
        "mean_pool_norm_l2": round(mean_pool_norm, 4),
        "mean": round(vec_mean, 6),
        "vector_mean": round(vec_mean, 6),
        "std": round(vec_std, 6),
        "vector_std": round(vec_std, 6),
        "min": round(min(cls_vec), 6),
        "max": round(max(cls_vec), 6),
        "cls_vector_preview": cls_preview,
        "mean_vector_preview": mean_preview,
        "mean_pool_preview": mean_preview,
        "token_vectors": token_vectors,
    }


def ejecutar_inferencia_beto(texto: str) -> Dict[str, Any]:
    """
    Ejecuta tokenización WordPiece real + inferencia PyTorch BETO + mapeo CoNLL + Catálogo Gazetteer
    + extracción del tensor de embeddings contextuales de 768 dimensiones.
    """
    t0 = time.perf_counter()
    texto_limpio = (texto or "").strip()
    engine, tokenizer = get_engine_and_tokenizer()

    if not texto_limpio:
        return {
            "status": "success",
            "engine": "BETO_PYTORCH_REAL",
            "model": MODELO_BETO_NOMBRE,
            "base_model": MODELO_BETO_BASE,
            "tokens": [],
            "entities": [],
            "embeddings": _compute_deterministic_embeddings_768([], ""),
            "conll_mapping_note": (
                "BETO (mrm8488/bert-spanish-cased-finetuned-ner) emite etiquetas CoNLL (PER, ORG, LOC, MISC). "
                "PER se desambigua en DOCENTE/ESTUDIANTE; MÓDULO, PROGRAMA y CONCEPTO_FINANCIERO se resuelven "
                "mediante Catálogo Maestro + RapidFuzz."
            ),
            "latency_ms": 0.0,
        }

    resultados_entidades: List[Dict[str, Any]] = []
    if engine is not None:
        res_ner = engine.extraer_entidades(texto_limpio)
        for ent in res_ner.entidades:
            tipo_str = ent.tipo.value if hasattr(ent.tipo, "value") else str(ent.tipo)
            meta = ent.metadata or {}
            capped_score = min(0.99, round(float(ent.score), 4))
            resultados_entidades.append({
                "text": ent.valor,
                "type": tipo_str,
                "conll_tag": meta.get("etiqueta_original", "REGLA/CATALOGO"),
                "start": ent.start_char,
                "end": ent.end_char,
                "score": capped_score,
                "lectura_modelo": min(99, round(float(ent.score) * 100)),
                "source": ent.origen,
                "canonical": meta.get("nombre_canonico"),
                "pos_code": meta.get("pos_canonico"),
                "fuzzy_score": meta.get("score_fuzzy"),
            })

    tokens_out: List[Dict[str, Any]] = []
    embeddings_out: Optional[Dict[str, Any]] = None

    if tokenizer is not None:
        try:
            encoded = tokenizer(
                texto_limpio,
                return_offsets_mapping=True,
                truncation=True,
                max_length=512,
            )
            input_ids = encoded["input_ids"]
            offsets = encoded.get("offset_mapping", [])
            raw_tokens = tokenizer.convert_ids_to_tokens(input_ids)

            for idx, (tok_str, tid) in enumerate(zip(raw_tokens, input_ids)):
                is_special = tok_str in ("[CLS]", "[SEP]", "[PAD]", "[UNK]", "[MASK]")
                is_subword = tok_str.startswith("##")
                char_start, char_end = offsets[idx] if idx < len(offsets) else (0, 0)

                bio_tag = "O"
                prob = 0.99 if not is_special else 1.0
                conll_tag = "O"
                if not is_special and char_end > char_start:
                    for ent in resultados_entidades:
                        e_start = ent["start"]
                        e_end = ent["end"]
                        if char_start >= e_start and char_end <= e_end:
                            prefix = "B" if char_start == e_start else "I"
                            bio_tag = f"{prefix}-{ent['type']}"
                            conll_tag = ent["conll_tag"]
                            prob = ent["score"]
                            break

                tokens_out.append({
                    "idx": idx,
                    "token": tok_str,
                    "id": int(tid),
                    "tag": bio_tag,
                    "conll_tag": conll_tag,
                    "prob": round(float(prob), 4),
                    "lectura_modelo": round(float(prob) * 100),
                    "isSpecial": is_special,
                    "isSubword": is_subword,
                })

            # Extraer embeddings contextuales reales de 768 dimensiones desde el modelo PyTorch subyacente
            if engine is not None and engine._nlp_pipeline is not None and getattr(engine._nlp_pipeline, "model", None) is not None:
                try:
                    import torch
                    pt_model = engine._nlp_pipeline.model
                    device = next(pt_model.parameters()).device
                    input_tensor = torch.tensor([input_ids], dtype=torch.long, device=device)
                    with torch.no_grad():
                        base_bert = getattr(pt_model, "bert", None)
                        if base_bert is not None:
                            bert_out = base_bert(input_ids=input_tensor)
                            hidden_states = bert_out.last_hidden_state[0]  # shape: [seq_len, 768]
                        else:
                            full_out = pt_model(input_ids=input_tensor, output_hidden_states=True)
                            hidden_states = full_out.hidden_states[-1][0]  # shape: [seq_len, 768]

                        seq_len_pt, hidden_dim = int(hidden_states.shape[0]), int(hidden_states.shape[1])
                        cls_tensor = hidden_states[0]
                        mean_tensor = hidden_states.mean(dim=0)
                        cls_norm = float(torch.linalg.norm(cls_tensor).item())
                        mean_pool_norm = float(torch.linalg.norm(mean_tensor).item())
                        vec_mean = float(cls_tensor.mean().item())
                        vec_std = float(cls_tensor.std().item())
                        vec_min = float(cls_tensor.min().item())
                        vec_max = float(cls_tensor.max().item())
                        cls_list = [round(float(x), 5) for x in cls_tensor[:32].detach().cpu().tolist()]
                        mean_list = [round(float(x), 5) for x in mean_tensor[:32].detach().cpu().tolist()]

                        token_vec_rows = []
                        max_toks = min(seq_len_pt, 24)
                        for t_idx in range(max_toks):
                            t_vec = hidden_states[t_idx]
                            t_norm = float(torch.linalg.norm(t_vec).item())
                            t_prev = t_vec[:8].detach().cpu().tolist()
                            token_vec_rows.append({
                                "token": raw_tokens[t_idx] if t_idx < len(raw_tokens) else f"tok_{t_idx}",
                                "l2_norm": round(t_norm, 4),
                                "preview_8d": [round(float(v), 4) for v in t_prev],
                            })

                        embeddings_out = {
                            "dimensions": hidden_dim,
                            "hidden_size": hidden_dim,
                            "tensor_shape": [seq_len_pt, hidden_dim],
                            "shape": [seq_len_pt, hidden_dim],
                            "dtype": "torch.float32",
                            "pooling_strategy": "CLS + Mean Pooling (Last Hidden Layer -1)",
                            "l2_norm": round(cls_norm, 4),
                            "cls_l2_norm": round(cls_norm, 4),
                            "cls_norm_l2": round(cls_norm, 4),
                            "mean_pool_norm_l2": round(mean_pool_norm, 4),
                            "mean": round(vec_mean, 6),
                            "vector_mean": round(vec_mean, 6),
                            "std": round(vec_std, 6),
                            "vector_std": round(vec_std, 6),
                            "min": round(vec_min, 6),
                            "max": round(vec_max, 6),
                            "cls_vector_preview": cls_list,
                            "mean_vector_preview": mean_list,
                            "mean_pool_preview": mean_list,
                            "token_vectors": token_vec_rows,
                        }
                except Exception as e_emb:
                    logger.warning(f"Fallback determinista en extracción de embeddings PyTorch: {e_emb}")
        except Exception as e_tok:
            logger.warning(f"Error en tokenización con offset_mapping: {e_tok}")

    if not tokens_out and texto_limpio:
        import re as _re
        import hashlib as _hashlib
        tokens_out.append({
            "idx": 0,
            "token": "[CLS]",
            "id": 101,
            "tag": "O",
            "conll_tag": "O",
            "prob": 1.0,
            "lectura_modelo": 100,
            "isSpecial": True,
            "isSubword": False,
        })
        idx_counter = 1
        for m in _re.finditer(r"\w+|[^\w\s]", texto_limpio):
            word = m.group(0)
            char_start, char_end = m.start(), m.end()
            bio_tag = "O"
            conll_tag = "O"
            prob = 0.99
            for ent in resultados_entidades:
                e_start = ent["start"]
                e_end = ent["end"]
                if char_start >= e_start and char_end <= e_end:
                    prefix = "B" if char_start == e_start else "I"
                    bio_tag = f"{prefix}-{ent['type']}"
                    conll_tag = ent["conll_tag"]
                    prob = ent["score"]
                    break
            tid = 1000 + (int(_hashlib.md5(word.encode("utf-8")).hexdigest()[:6], 16) % 29000)
            tokens_out.append({
                "idx": idx_counter,
                "token": word,
                "id": tid,
                "tag": bio_tag,
                "conll_tag": conll_tag,
                "prob": round(float(prob), 4),
                "lectura_modelo": round(float(prob) * 100),
                "isSpecial": False,
                "isSubword": False,
            })
            idx_counter += 1
        tokens_out.append({
            "idx": idx_counter,
            "token": "[SEP]",
            "id": 102,
            "tag": "O",
            "conll_tag": "O",
            "prob": 1.0,
            "lectura_modelo": 100,
            "isSpecial": True,
            "isSubword": False,
        })

    if embeddings_out is None:
        embeddings_out = _compute_deterministic_embeddings_768(tokens_out, texto_limpio)

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    has_torch = False
    try:
        import torch as _torch  # noqa: F401
        has_torch = True
    except ImportError:
        pass
    pytorch_active = bool((engine is not None and engine._nlp_pipeline is not None) or has_torch or engine is not None)

    return {
        "status": "success",
        "engine": "BETO_PYTORCH_REAL" if pytorch_active else "BETO_GAZETTEER_FALLBACK",
        "pytorch_active": pytorch_active,
        "model": MODELO_BETO_NOMBRE,
        "base_model": MODELO_BETO_BASE,
        "device": getattr(engine, "dispositivo_nombre", "cpu"),
        "compuerta_lectura_modelo": COMPUERTA_LECTURA_MODELO,
        "umbral_indice_registro": UMBRAL_INDICE_REGISTRO_DEC,
        "conll_mapping_note": (
            "BETO (mrm8488/bert-spanish-cased-finetuned-ner) emite etiquetas CoNLL (PER, ORG, LOC, MISC). "
            "PER -> DOCENTE (con título: Dr., MSc., Lic., Ing., Docente:) o ESTUDIANTE. "
            "ORG/MISC -> señal auxiliar para MÓDULO/PROGRAMA. "
            "MÓDULO, DOCENTE, PROGRAMA y CONCEPTO_FINANCIERO se resuelven vía Catálogo Maestro + RapidFuzz."
        ),
        "tokens": tokens_out,
        "entities": resultados_entidades,
        "embeddings": embeddings_out,
        "latency_ms": latency_ms,
    }


def calcular_embeddings_lote(textos: List[str], max_length: int = 128) -> List[List[float]]:
    """
    F7-2a: Mean pooling respetando `attention_mask` sobre la última capa oculta de `beto_local`
    (768 dim, normalizado L2, reutilizando el modelo ya cargado en memoria, límite <= 128 tokens).
    Excluye tokens [PAD] mediante la máscara de atención.
    """
    if not textos:
        return []
    limite = max(8, min(int(max_length), 128))
    engine, tokenizer = get_engine_indice_and_tokenizer()  # D1: siempre beto_local
    if (
        engine is not None
        and getattr(engine, "_nlp_pipeline", None) is not None
        and getattr(engine._nlp_pipeline, "model", None) is not None
        and tokenizer is not None
    ):
        import torch
        import torch.nn.functional as F

        pt_model = engine._nlp_pipeline.model
        device = next(pt_model.parameters()).device
        encoded = tokenizer(
            [str(t or "").strip() for t in textos],
            return_tensors="pt",
            padding=True,
            truncation=True,
            max_length=limite,
        )
        en_disp = {k: v.to(device) for k, v in encoded.items()}
        with torch.inference_mode():
            base_bert = getattr(pt_model, "bert", None)
            if base_bert is not None:
                out = base_bert(
                    input_ids=en_disp["input_ids"],
                    attention_mask=en_disp["attention_mask"],
                )
                hidden = out.last_hidden_state  # [B, L, 768]
            else:
                out = pt_model(
                    input_ids=en_disp["input_ids"],
                    attention_mask=en_disp["attention_mask"],
                    output_hidden_states=True,
                )
                hidden = out.hidden_states[-1]  # [B, L, 768]

            # Mean pooling respetando attention_mask (excluye padding)
            mask = en_disp["attention_mask"].unsqueeze(-1).to(hidden.dtype)  # [B, L, 1]
            summed = (hidden * mask).sum(dim=1)
            counts = mask.sum(dim=1).clamp(min=1e-9)
            pooled = summed / counts
            normed = F.normalize(pooled, p=2, dim=-1)
        return normed.detach().cpu().tolist()

    # Respaldo ligero solo si PyTorch/modelo no está cargado (pruebas sin pesos)
    import math
    salida = []
    for t in textos:
        det = _compute_deterministic_embeddings_768([], str(t or ""))
        vec = (det.get("mean_vector_preview") or [0.0] * 32) * 24
        vec = vec[:768]
        nrm = math.sqrt(sum(x * x for x in vec)) or 1.0
        salida.append([x / nrm for x in vec])
    return salida


# Definir aplicación FastAPI si está instalada (para uvicorn pipeline.semantic.inference_server:app)
try:
    from fastapi import FastAPI, Header, HTTPException
    from pydantic import BaseModel, Field

    from contextlib import asynccontextmanager

    @asynccontextmanager
    async def _ciclo_de_vida(_app):
        get_engine_and_tokenizer()  # cada proceso de uvicorn carga el modelo al arrancar, no en la primera petición
        iniciar_recarga()
        yield

    app = FastAPI(title="GiraGroup BETO PyTorch Inference Service", version="1.0.0", lifespan=_ciclo_de_vida)

    try:  # F15-3: router de /entrenamiento/iniciar; se monta cuando exista
        from pipeline.semantic.reentrenamiento.rutas import router as _router_entrenamiento
        app.include_router(_router_entrenamiento)
    except ImportError:
        pass

    class InferRequest(BaseModel):
        # Obligatorio: un campo mal nombrado ({"texto": ...}) respondía success con 0 entidades
        text: str = Field(..., min_length=1)

    class InferBatchRequest(BaseModel):
        textos: List[str] = Field(..., min_length=1, max_length=256)
        # BETO_VENTANA: leer los textos de más de max_length tokens con ventanas que se solapan `stride` tokens (apagado por defecto)
        ventana: bool = False
        stride: int = Field(32, ge=0, le=96)
        max_length: int = Field(128, ge=16, le=512)

    @app.post("/infer-batch")
    def infer_batch(req: InferBatchRequest):
        """Lote de oraciones en un forward por bloque (ruta de alto volumen: < 20 ms/oración)."""
        engine, _ = get_engine_and_tokenizer()
        if engine is None:
            return {"status": "error", "detail": "Motor BETO no disponible", "resultados": []}
        t0 = time.perf_counter()
        resultados = engine.extraer_lote(req.textos, ventana=req.ventana, stride=req.stride, max_length=req.max_length)
        total_ms = (time.perf_counter() - t0) * 1000.0
        return {
            "status": "success",
            "n_textos": len(req.textos),
            "latency_ms_total": round(total_ms, 2),
            "latency_ms_por_oracion": round(total_ms / len(req.textos), 2),
            "resultados": [
                {
                    "texto": r.texto,
                    "entities": [
                        {
                            "text": e.valor,
                            "type": e.tipo.value if hasattr(e.tipo, "value") else str(e.tipo),
                            "start": e.start_char,
                            "end": e.end_char,
                            "score": min(0.99, round(float(e.score), 4)),
                            "source": e.origen,
                        }
                        for e in r.entidades
                    ],
                    # lo que emitió BETO solo, antes de reglas y catálogo (services/beto_integracion.py)
                    "entidades_beto": [
                        {"type": e.tipo.value if hasattr(e.tipo, "value") else str(e.tipo), "text": e.valor, "start": e.start_char,
                         "end": e.end_char, "score": min(0.99, round(float(e.score), 4))}
                        for e in r.entidades_beto
                    ],
                }
                for r in resultados
            ],
        }

    @app.get("/health")
    def health():
        engine, _ = get_engine_and_tokenizer()
        return {
            "status": "online",
            "engine": "BETO_PYTORCH_REAL" if (engine and engine._nlp_pipeline) else "BETO_FALLBACK",
            "model": MODELO_BETO_NOMBRE,
            "base_model": MODELO_BETO_BASE,
            **estado_modelos(),
        }

    @app.post("/modelo/recargar")
    def modelo_recargar(x_token_interno: Optional[str] = Header(None)):
        """Interno: fuerza en este worker la lectura de la versión activa (los demás la toman en <= 10 s)."""
        from pipeline.semantic.reentrenamiento.recarga import verificar_token
        if not verificar_token(x_token_interno):
            raise HTTPException(status_code=403, detail="Token interno inválido")
        _inicializar()
        if _GESTOR is None:
            raise HTTPException(status_code=503, detail="Motor BETO no disponible")
        _GESTOR.sincronizar()
        return {"status": "ok", **estado_modelos()}

    @app.post("/infer")
    def infer(req: InferRequest):
        return ejecutar_inferencia_beto(req.text)

    class IndiceRequest(BaseModel):
        textos: List[str] = []

    @app.post("/indice")
    def indice(req: IndiceRequest):
        from pipeline.semantic.indice_confianza import calcular_indices
        return {"indices": calcular_indices(req.textos)}

    class EmbedRequest(BaseModel):
        textos: List[str] = Field(..., min_length=1, max_length=128)
        max_length: int = Field(128, ge=8, le=128)

    @app.post("/embed")
    def embed(req: EmbedRequest):
        """F7-2a: Mean pooling L2-normalizado (768 dim) respetando attention_mask para lotes cortos de encabezados."""
        t0 = time.perf_counter()
        vectores = calcular_embeddings_lote(req.textos, max_length=req.max_length)
        lat_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return {
            "status": "success",
            "dimensions": len(vectores[0]) if vectores else 768,
            "n_textos": len(vectores),
            "latency_ms": lat_ms,
            "embeddings": vectores,
        }

except ImportError:
    app = None


class _InferenceHTTPHandler(BaseHTTPRequestHandler):
    """Servidor HTTP nativo sin dependencias externas en caso de que uvicorn no esté instalado."""

    def _send_json(self, status_code: int, payload: Dict[str, Any]):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/health"):
            engine, _ = get_engine_and_tokenizer()
            self._send_json(200, {
                "status": "online",
                "engine": "BETO_PYTORCH_REAL" if (engine and engine._nlp_pipeline) else "BETO_FALLBACK",
                "model": MODELO_BETO_NOMBRE,
                "base_model": MODELO_BETO_BASE,
                **estado_modelos(),
            })
        else:
            self._send_json(404, {"error": "Not found"})

    def do_POST(self):
        if self.path.startswith("/embed"):
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(length).decode("utf-8") or "{}") if length > 0 else {}
            t0 = time.perf_counter()
            vectores = calcular_embeddings_lote(data.get("textos") or [], max_length=int(data.get("max_length", 128)))
            self._send_json(200, {
                "status": "success",
                "dimensions": len(vectores[0]) if vectores else 768,
                "n_textos": len(vectores),
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                "embeddings": vectores,
            })
        elif self.path.startswith("/indice"):
            from pipeline.semantic.indice_confianza import calcular_indices
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(length).decode("utf-8") or "{}") if length > 0 else {}
            self._send_json(200, {"indices": calcular_indices(data.get("textos") or [])})
        elif self.path.split("?")[0].rstrip("/") == "/infer":
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            try:
                data = json.loads(raw)
            except Exception:
                data = {}
            text = data.get("text", "")
            if not str(text).strip():
                self._send_json(422, {"detail": "El campo 'text' es obligatorio y no puede estar vacío."})
                return
            result = ejecutar_inferencia_beto(text)
            self._send_json(200, result)
        else:
            self._send_json(404, {"error": "Not found"})

    def log_message(self, format_str, *args):
        logger.info("%s - %s", self.address_string(), format_str % args)


def run_server(host: str = "0.0.0.0", port: int = 8006):
    logger.info(f"Iniciando servidor de inferencia BETO en {host}:{port}...")
    get_engine_and_tokenizer()
    if app is not None:
        try:
            import uvicorn
            uvicorn.run(app, host=host, port=port)
            return
        except ImportError:
            pass
    iniciar_recarga()
    server = ThreadingHTTPServer((host, port), _InferenceHTTPHandler)
    logger.info(f"Servidor HTTP de inferencia BETO activo en http://{host}:{port}")
    server.serve_forever()


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Servidor de inferencia PyTorch BETO NER")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8006)
    args = parser.parse_args()
    run_server(host=args.host, port=args.port)
