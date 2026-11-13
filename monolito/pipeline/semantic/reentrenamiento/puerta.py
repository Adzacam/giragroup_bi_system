"""F15-4: evaluación Modo C (BETO puro) y puerta de promoción.

Extraído de scripts/ablacion_beto.py (Modo C); mismo cálculo, misma cuantización INT8.
Puerta (decisión de Lean): pasa = f1_cand >= f1_ref and f1_cand >= 0.85, a 6 decimales,
solo sobre gold_510. layouts_5 y test.conll son informativos y no bloquean.
"""
from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

ROOT_DIR = Path(__file__).resolve().parents[3]
if ROOT_DIR.name == "monolito":  # en el equipo el código vive en monolito/; en Docker, en /app
    ROOT_DIR = ROOT_DIR.parent
TIPOS = ("PER_ESTUDIANTE", "PER_DOCENTE", "MODULO", "PROGRAMA")
UMBRAL_F1 = 0.85
GOLD_510 = "data/test_gold_real.jsonl"
LAYOUTS_5 = "uploads/test/layouts_adversarios/gold_layouts_adversarios.json"
TEST_CONLL = "data/ner/test.conll"


def calcular_f1_relajado(true_tags_list: List[List[str]], pred_tags_list: List[List[str]]) -> Dict[str, Any]:
    """F1 relajado: acierto si coincide el tipo y hay solape de al menos un token con la entidad gold."""
    def extraer(tags):
        ents, cur_type, cur = [], None, []
        for idx, t in enumerate(tags):
            if t.startswith("B-"):
                if cur_type:
                    ents.append((cur_type, set(cur)))
                cur_type, cur = t[2:], [idx]
            elif t.startswith("I-") and cur_type == t[2:]:
                cur.append(idx)
            else:
                if cur_type:
                    ents.append((cur_type, set(cur)))
                cur_type, cur = None, []
        if cur_type:
            ents.append((cur_type, set(cur)))
        return ents

    total_gold = total_pred = hits = 0
    hits_t: Dict[str, int] = {}
    gold_t: Dict[str, int] = {}
    pred_t: Dict[str, int] = {}
    for g_tags, p_tags in zip(true_tags_list, pred_tags_list):
        g_ents, p_ents = extraer(g_tags), extraer(p_tags)
        total_gold += len(g_ents)
        total_pred += len(p_ents)
        for gt, g_idx in g_ents:
            gold_t[gt] = gold_t.get(gt, 0) + 1
            if any(pt == gt and bool(g_idx & p_idx) for pt, p_idx in p_ents):
                hits += 1
                hits_t[gt] = hits_t.get(gt, 0) + 1
        for pt, _ in p_ents:
            pred_t[pt] = pred_t.get(pt, 0) + 1

    p_micro = hits / max(1, total_pred)
    r_micro = hits / max(1, total_gold)
    res = {
        "p_micro_relajado": round(p_micro, 4),
        "r_micro_relajado": round(r_micro, 4),
        "f1_micro_relajado": round(2 * p_micro * r_micro / max(1e-6, p_micro + r_micro), 4),
        "f1_por_tipo": {},
    }
    for t in TIPOS:
        h, g, pc = hits_t.get(t, 0), gold_t.get(t, 0), pred_t.get(t, 0)
        prec, rec = h / max(1, pc), h / max(1, g)
        res["f1_por_tipo"][t] = round(2 * prec * rec / max(1e-6, prec + rec), 4)
    return res


def inferir_tokens(model, tokenizer, tokens: List[str], device=None) -> Tuple[List[str], List[float]]:
    """Inferencia BETO sobre tokens (128 tokens, primera subpalabra de cada palabra)."""
    import torch
    device = device or torch.device("cpu")
    enc = tokenizer(tokens, is_split_into_words=True, return_tensors="pt", truncation=True, max_length=128)
    word_ids = enc.word_ids(batch_index=0)
    with torch.inference_mode():
        out = model(input_ids=enc["input_ids"].to(device), attention_mask=enc["attention_mask"].to(device))
        probs = torch.softmax(out.logits, dim=-1)[0]
        preds = torch.argmax(probs, dim=-1).cpu().numpy()
    id2label = model.config.id2label
    tags, confs, prev = [], [], None
    for i, w in enumerate(word_ids):
        if w is None or w == prev:
            continue
        tags.append(id2label[preds[i]])
        confs.append(float(probs[i, preds[i]].item()))
        prev = w
    while len(tags) < len(tokens):
        tags.append("O")
        confs.append(0.50)
    return tags[:len(tokens)], confs[:len(tokens)]


def cargar_ejemplos(ruta: str) -> List[Dict[str, Any]]:
    p = Path(ruta)
    if not p.is_absolute():
        p = ROOT_DIR / p
    if p.suffix == ".jsonl":
        with open(p, encoding="utf-8") as f:
            return [json.loads(l) for l in f if l.strip()]
    if p.suffix == ".conll":
        ejemplos, toks, tags = [], [], []
        with open(p, encoding="utf-8") as f:
            for linea in f:
                linea = linea.rstrip("\n")
                if not linea.strip():
                    if toks:
                        ejemplos.append({"tokens": toks, "tags": tags})
                    toks, tags = [], []
                else:
                    partes = linea.split()
                    toks.append(partes[0])
                    tags.append(partes[-1])
        if toks:
            ejemplos.append({"tokens": toks, "tags": tags})
        return ejemplos
    with open(p, encoding="utf-8") as f:
        return json.load(f).get("ejemplos", [])


def _limpiar(tag: str) -> str:
    return tag if any(k in tag for k in TIPOS) else "O"


def cargar_modelo(ruta_modelo: str, int8: bool = False):
    import torch
    from transformers import BertForTokenClassification, BertTokenizerFast
    tok = BertTokenizerFast.from_pretrained(ruta_modelo)
    model = BertForTokenClassification.from_pretrained(ruta_modelo)
    model.to(torch.device("cpu"))
    model.eval()
    if int8:
        model = torch.quantization.quantize_dynamic(model, {torch.nn.Linear}, dtype=torch.qint8)  # explícito, sin leer BETO_INT8
    return model, tok


def evaluar_modo_c(ruta_modelo: str, gold_path: str, int8: bool = False, _cargado=None,
                   al_lote=None) -> Dict[str, Any]:
    """Modo C (BETO puro) sobre un gold. Devuelve {tp, fp, fn, precision, recall, f1, por_clase, relajado}.

    al_lote(i, n): opcional; tras cada linea evaluada (i de 1 a n). No cambia el resultado."""
    from seqeval.metrics import classification_report
    from seqeval.metrics.sequence_labeling import get_entities
    model, tok = _cargado or cargar_modelo(ruta_modelo, int8)
    ejemplos = cargar_ejemplos(gold_path)
    true_l, pred_l = [], []
    tp = fp = fn = 0
    for i, item in enumerate(ejemplos, 1):
        pred, _ = inferir_tokens(model, tok, item["tokens"])
        g = [_limpiar(t) for t, _ in zip(item["tags"], pred)]
        p = [_limpiar(t) for _, t in zip(item["tags"], pred)]
        true_l.append(g)
        pred_l.append(p)
        ge, pe = set(get_entities(g)), set(get_entities(p))
        tp += len(ge & pe)
        fp += len(pe - ge)
        fn += len(ge - pe)
        if al_lote is not None:
            al_lote(i, len(ejemplos))
    rep = classification_report(true_l, pred_l, output_dict=True, digits=4, zero_division=0)
    prec = tp / (tp + fp) if tp + fp else 0.0
    rec = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
    return {
        "tp": tp, "fp": fp, "fn": fn,
        "precision": round(prec, 6), "recall": round(rec, 6), "f1": round(f1, 6),
        "por_clase": {t: {k: (round(float(v), 6) if k != "support" else int(v)) for k, v in rep.get(t, {}).items()} for t in TIPOS},
        "relajado": calcular_f1_relajado(true_l, pred_l),
        "total_lineas": len(ejemplos),
    }


def aplicar_puerta(f1_cand: Optional[float], f1_ref: float, error: Optional[str] = None) -> Dict[str, Any]:
    """pasa = f1_cand >= f1_ref and f1_cand >= 0.85, comparados a 6 decimales."""
    if error is not None or f1_cand is None:
        return {"pasa": False, "f1_cand": None, "f1_ref": round(float(f1_ref), 6), "umbral": UMBRAL_F1,
                "motivos": [f"error de evaluación: {error or 'sin F1'}"]}
    c, r = round(float(f1_cand), 6), round(float(f1_ref), 6)
    motivos: List[str] = []
    if c < r:
        motivos.append(f"f1_cand {c:.6f} < f1_ref {r:.6f}")
    if c < UMBRAL_F1:
        motivos.append(f"f1_cand {c:.6f} < umbral {UMBRAL_F1:.2f}")
    return {"pasa": not motivos, "f1_cand": c, "f1_ref": r, "umbral": UMBRAL_F1, "motivos": motivos}


def _rutas_evaluacion(informativos: bool, con_int8: bool) -> List[Tuple[str, str, bool]]:
    """(nombre, ruta, int8) de cada medicion que hace evaluar_candidato, en orden."""
    r = [("gold_510", GOLD_510, False)]
    if informativos:
        r += [(n, p, False) for n, p in (("layouts_5", LAYOUTS_5), ("test_conll", TEST_CONLL)) if (ROOT_DIR / p).exists()]
    if con_int8:
        r.append(("informativo_int8", GOLD_510, True))
    return r


def unidades_evaluacion(informativos: bool = True, con_int8: bool = True) -> int:
    """Lineas que evalua evaluar_candidato (las unidades de al_lote)."""
    return sum(len(cargar_ejemplos(p)) for _, p, _ in _rutas_evaluacion(informativos, con_int8))


def evaluar_candidato(ruta_modelo: str, informativos: bool = True, con_int8: bool = True,
                      al_lote=None) -> Dict[str, Any]:
    """La puerta mide en fp32 (cifra de la tesis). INT8 de producción y layouts_5/test.conll son informativos.

    al_lote(hechas, total): opcional; avance acumulado en lineas evaluadas sobre todas las mediciones."""
    cargado = cargar_modelo(ruta_modelo, False)
    total = unidades_evaluacion(informativos, con_int8) if al_lote is not None else 0
    base = [0]

    def _hook(i, n):
        al_lote(base[0] + i, total)

    def _med(ruta, int8, c):
        r = evaluar_modo_c(ruta_modelo, ruta, int8, c, _hook if al_lote is not None else None)
        base[0] += r["total_lineas"]
        return r

    out: Dict[str, Any] = {"gold_510": _med(GOLD_510, False, cargado)}
    if informativos:
        for nombre, ruta in (("layouts_5", LAYOUTS_5), ("test_conll", TEST_CONLL)):
            out[nombre] = _med(ruta, False, cargado) if (ROOT_DIR / ruta).exists() else None
    if con_int8:
        out["informativo_int8"] = {"gold_510": _med(GOLD_510, True, None)}
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="F15-4 evaluación y puerta")
    ap.add_argument("--modelo", required=True)
    ap.add_argument("--solo-regresion", action="store_true", help="C4.1: evalúa y compara con la línea base")
    ap.add_argument("--f1-ref", type=float, default=None, help="F1 de la versión activa (aplica la puerta)")
    ap.add_argument("--salida", required=True)
    a = ap.parse_args(argv)
    t0 = time.time()
    meta = {"modelo": a.modelo, "precision_puerta": "fp32", "OMP_NUM_THREADS": os.getenv("OMP_NUM_THREADS"),
            "fecha": time.strftime("%Y-%m-%d %H:%M:%S")}
    try:
        res, error = evaluar_candidato(a.modelo), None
    except Exception as e:  # noqa: BLE001
        res, error = {}, f"{type(e).__name__}: {e}"
    doc: Dict[str, Any] = {"metadata": meta, "resultado": res, "error": error, "segundos": round(time.time() - t0, 1)}
    if a.solo_regresion:
        esperado = {"tp": 503, "fp": 14, "fn": 7, "f1": 0.979552}
        g = res.get("gold_510", {}) if res else {}
        obt = {k: g.get(k) for k in esperado}
        doc["regresion_c41"] = {"esperado": esperado, "obtenido": obt, "exacto": obt == esperado, "precision": "fp32"}
        doc["hallazgo_int8"] = ("La cifra de la tesis (f3r_ablacion filas.4) es fp32. INT8 de produccion sobre beto_local da "
                                "0,896282 en Windows (0,913894 en contenedor); ver resultado.informativo_int8.")
    if a.f1_ref is not None:
        doc["puerta"] = aplicar_puerta(res.get("gold_510", {}).get("f1") if res else None, a.f1_ref, error)
    p = Path(a.salida)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in doc.items() if k != "resultado"}, ensure_ascii=False))
    if a.solo_regresion:
        return 0 if doc["regresion_c41"]["exacto"] else 2
    return 0 if error is None else 1


if __name__ == "__main__":
    raise SystemExit(main())
