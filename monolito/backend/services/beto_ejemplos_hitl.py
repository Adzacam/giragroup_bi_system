"""F15-1: correcciones humanas de `stg_entidad_no_resuelta` -> ejemplos IOB2 en memoria.

Los ejemplos tienen la forma {texto, tokens, tags, spans} (la de train_robusto.jsonl) y viven solo en
la memoria del proceso: este modulo no escribe texto a disco ni a logs. Fuera de la base solo salen
conteos, ids de staging y sha256.

Lectura por SQL plano (funciona en PostgreSQL y SQLite). La linea de texto sale de
`payload_json.raw_line` (o de `staging_registros_crudos.texto_plano`) y las entidades NER de la linea de
`payload_json.entities` (campos `label`, `token`, `fuente_resolucion`).
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
from collections import Counter, OrderedDict
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from sqlalchemy import text as _sql

_RAIZ = Path(__file__).resolve().parents[2]
if _RAIZ.name == "monolito":  # en el equipo el código vive en monolito/; en Docker, en /app
    _RAIZ = _RAIZ.parent
if str(_RAIZ) not in sys.path:
    sys.path.insert(0, str(_RAIZ))

from scripts.preparar_corpus_robusto import (  # noqa: E402
    clave_persona,
    spans_to_iob2,
    strip_accents,
    tokenize_with_offsets,
)

MAX_SUBPALABRAS = 128
MINIMO_POR_DEFECTO = 50  # D2 del plan; configurable con BETO_REENTRENAR_MINIMO
FUENTES_CONFIRMADAS = frozenset({"CI_EXACTA", "ENCABEZADO", "FUZZY", "REGEX"})

# Tabla accion -> etiqueta (leida de revision_acciones_ejecutor.ejecutar_accion_contextual).
# Una accion que confirma un tramo y su tipo; None = la etiqueta sale de tipo_entidad.
ACCION_ETIQUETA: Dict[str, str] = {
    "VINCULAR_PERSONA": "PER_(tipo_entidad)",
    "VINCULAR_ESTUDIANTE": "PER_(tipo_entidad)",
    "VINCULAR_CANDIDATO": "PER_(tipo_entidad)",
    "CREAR_PERFIL_C": "PER_(tipo_entidad)",
    "PERFIL_TEMP_B": "PER_(tipo_entidad)",
    "ACTUALIZAR_NOMBRE_PADRON": "PER_(tipo_entidad)",
    "REGISTRAR_VARIANTE": "PER_(tipo_entidad)",
    "VINCULAR_MODULO": "MODULO",
    "CREAR_MODULO": "MODULO",
    "ASIGNAR_CANONICO": "PROGRAMA (solo si tipo_entidad es programa)",
}
_ACCIONES_PERSONA = {a for a, v in ACCION_ETIQUETA.items() if v.startswith("PER_")}
_ACCIONES_MODULO = {"VINCULAR_MODULO", "CREAR_MODULO"}
_TIPO_PERSONA = {"ESTUDIANTE": "PER_ESTUDIANTE", "DOCENTE": "PER_DOCENTE"}
_LABEL_ENTIDAD = {  # label de payload.entities -> etiqueta NER (CI, MONTO, etc. no son NER)
    "ESTUDIANTE": "PER_ESTUDIANTE", "DOCENTE": "PER_DOCENTE",
    "PROGRAMA": "PROGRAMA", "MODULO": "MODULO", "MÓDULO": "MODULO",
}
ETIQUETAS_NER = ("PER_ESTUDIANTE", "PER_DOCENTE", "PROGRAMA", "MODULO")

MOTIVOS = (
    "tipo_entidad_no_ner", "sin_linea", "linea_ambigua", "sin_entidades_por_linea", "tramo_no_ubicable",
    "etiquetado_parcial", "conflicto_etiqueta", "iob2_invalido", "mas_de_128_subpalabras",
    "fuga_persona_gold", "fuga_texto_gold", "fuga_texto_dev", "duplicado",
)


def normalizar_texto(t: str) -> str:
    return " ".join(strip_accents(str(t or "")).lower().split())


def sha256_texto(t: str) -> str:
    return hashlib.sha256(normalizar_texto(t).encode("utf-8")).hexdigest()


def _norm_pos(t: str) -> str:
    """Normaliza sin tildes ni mayusculas conservando la longitud (para mapear posiciones)."""
    out = []
    for c in t:
        n = strip_accents(c).lower()
        out.append(n[0] if n else c.lower())
    return "".join(out)


def _buscar(linea: str, tramo: str, ocupado: Sequence[Tuple[int, int]] = ()) -> Optional[Tuple[int, int]]:
    """Posicion del tramo: exacta y luego normalizada; evita solapar rangos ya tomados."""
    tramo = (tramo or "").strip()
    if not tramo:
        return None
    for hay, aguja in ((linea, tramo), (_norm_pos(linea), _norm_pos(tramo))):
        i = hay.find(aguja)
        while i != -1:
            f = i + len(aguja)
            if not any(max(i, s) < min(f, e) for s, e in ocupado):
                return (i, f)
            i = hay.find(aguja, i + 1)
    return None


def _payload(v: Any) -> Dict[str, Any]:
    if isinstance(v, dict):
        return v
    if isinstance(v, (str, bytes)):
        try:
            r = json.loads(v)
            return r if isinstance(r, dict) else {}
        except Exception:
            return {}
    return {}


def etiqueta_de_fila(accion: str, tipo_entidad: str) -> Optional[str]:
    tipo = (tipo_entidad or "").strip().upper()
    if accion in _ACCIONES_PERSONA:
        return _TIPO_PERSONA.get(tipo)
    if accion in _ACCIONES_MODULO:
        return "MODULO"
    if accion == "ASIGNAR_CANONICO":
        return "PROGRAMA" if tipo in ("PROGRAMA", "PROGRAMAS") else None
    return None


# ── Lectura ─────────────────────────────────────────────────────────────────────
def leer_filas_resueltas(db) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Filas con resuelto = true (SELECT). Devuelve (filas, resumen por estado y accion; sin texto)."""
    rows = db.execute(_sql(
        "SELECT s.id_staging, s.tipo_entidad, s.estado_resolucion, s.texto_original, s.mejor_candidato, "
        "s.payload_json, s.registro_origen_id, c.texto_plano, c.n_filas "
        "FROM stg_entidad_no_resuelta s LEFT JOIN staging_registros_crudos c ON c.id = s.registro_origen_id "
        "WHERE s.resuelto = :t ORDER BY s.id_staging"), {"t": True}).fetchall()
    filas = []
    por_estado: Counter = Counter()
    por_accion: Counter = Counter()
    for r in rows:
        p = _payload(r[5])
        accion = str(p.get("accion_aplicada") or "").upper() or "(sin_accion)"
        por_estado[r[2] or "(sin_estado)"] += 1
        por_accion[accion] += 1
        filas.append({
            "id_staging": int(r[0]), "tipo_entidad": r[1], "estado": r[2], "texto_original": r[3],
            "mejor_candidato": r[4], "payload": p, "registro_origen_id": r[6],
            "texto_plano": r[7], "n_filas": r[8], "accion": accion,
        })
    return filas, {"resueltas_total": len(filas), "por_estado": dict(por_estado), "por_accion": dict(por_accion)}


def es_elegible(f: Dict[str, Any]) -> bool:
    return f["estado"] == "RESUELTO_HUMANO" and f["accion"] in ACCION_ETIQUETA


# ── Conversion ──────────────────────────────────────────────────────────────────
def _linea_de(f: Dict[str, Any], candidatos: Sequence[str]) -> Tuple[Optional[str], Optional[str]]:
    """(linea, motivo_descarte)."""
    raw = f["payload"].get("raw_line")
    if isinstance(raw, str) and raw.strip():
        return raw, None
    plano = f.get("texto_plano")
    if not isinstance(plano, str) or not plano.strip():
        return None, "sin_linea"
    lineas = [x for x in plano.splitlines() if x.strip()]
    if (f.get("n_filas") or 1) <= 1 or len(lineas) <= 1:
        return plano.strip(), None
    cand = [x for x in lineas if any(_buscar(x, t) for t in candidatos if t)]
    return (cand[0], None) if len(cand) == 1 else (None, "linea_ambigua")


def _candidatos_tramo(f: Dict[str, Any], etiqueta: str) -> List[str]:
    p = f["payload"]
    out = [str(p.get(k) or "") for k in ("valor_recibido", "entidad_texto", "tramo")]
    for e in p.get("entities") or []:
        if isinstance(e, dict) and _LABEL_ENTIDAD.get(str(e.get("label") or "").upper()) == etiqueta \
                and e.get("fuente_resolucion") not in FUENTES_CONFIRMADAS:
            out.append(str(e.get("token") or ""))
    lin = p.get("raw_line") or ""
    for k in ("texto_original", "mejor_candidato"):
        v = f.get(k)
        if isinstance(v, str) and v.strip() and v.strip() != str(lin).strip():
            out.append(v)
    return [x for x in out if x.strip()]


def _convertir_grupo(filas: List[Dict[str, Any]]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Filas elegibles de una misma linea -> (ejemplo, None) o (None, motivo)."""
    base = filas[0]
    cands0 = _candidatos_tramo(base, etiqueta_de_fila(base["accion"], base["tipo_entidad"]) or "")
    linea, motivo = _linea_de(base, cands0)
    if linea is None:
        return None, motivo
    ents_payload = base["payload"].get("entities")
    if not isinstance(ents_payload, list) or not ents_payload:
        return None, "sin_entidades_por_linea"
    spans: List[Dict[str, Any]] = []
    ocupado: List[Tuple[int, int]] = []
    for f in filas:  # correcciones humanas primero (ganan sobre el resto)
        etq = etiqueta_de_fila(f["accion"], f["tipo_entidad"])
        pos = None
        for t in _candidatos_tramo(f, etq):
            pos = _buscar(linea, t, ocupado)
            if pos:
                break
        if pos is None:
            return None, "tramo_no_ubicable"
        spans.append({"tipo": etq, "start": pos[0], "end": pos[1], "val": linea[pos[0]:pos[1]]})
        ocupado.append(pos)
    humanos = list(spans)
    for e in ents_payload:  # resto de entidades NER de la linea
        if not isinstance(e, dict):
            continue
        etq = _LABEL_ENTIDAD.get(str(e.get("label") or "").upper())
        if etq is None:
            continue  # CI, MONTO...: no son etiquetas NER
        pos = _buscar(linea, str(e.get("token") or ""), [])
        if pos is None:
            if e.get("fuente_resolucion") in FUENTES_CONFIRMADAS:
                return None, "tramo_no_ubicable"
            return None, "etiquetado_parcial"
        solapa = [h for h in humanos if max(pos[0], h["start"]) < min(pos[1], h["end"])]
        if solapa:
            if any(h["tipo"] != etq for h in solapa):
                return None, "conflicto_etiqueta"
            continue
        if e.get("fuente_resolucion") not in FUENTES_CONFIRMADAS:
            return None, "etiquetado_parcial"
        if any(max(pos[0], s["start"]) < min(pos[1], s["end"]) for s in spans):
            continue
        spans.append({"tipo": etq, "start": pos[0], "end": pos[1], "val": linea[pos[0]:pos[1]]})
    spans.sort(key=lambda s: s["start"])
    toks = tokenize_with_offsets(linea)
    tags = spans_to_iob2(toks, spans)
    return {
        "texto": linea, "tokens": [t[0] for t in toks], "tags": tags, "spans": spans,
        "ids_staging": [f["id_staging"] for f in filas],
    }, None


def iob2_valido(tags: Sequence[str]) -> bool:
    prev = "O"
    for t in tags:
        if t == "O":
            prev = t
            continue
        if len(t) < 3 or t[1] != "-" or t[0] not in "BI":
            return False
        if t[0] == "I" and prev[2:] != t[2:]:  # I-X solo tras B-X o I-X
            return False
        prev = t
    return True


def convertir_filas(
    filas: Iterable[Dict[str, Any]],
    contar_subpalabras: Callable[[List[str]], int],
    personas_gold: Set[str],
    textos_gold: Set[str],
    textos_dev: Set[str],
) -> Dict[str, Any]:
    """Convierte las filas resueltas. Cada fila elegible termina en convertible o en un motivo de descarte."""
    filas = list(filas)
    elegibles = [f for f in filas if es_elegible(f)]
    descartes: Dict[int, str] = {}
    grupos: "OrderedDict[Tuple[Any, str], List[Dict[str, Any]]]" = OrderedDict()
    for f in elegibles:
        if etiqueta_de_fila(f["accion"], f["tipo_entidad"]) is None:
            descartes[f["id_staging"]] = "tipo_entidad_no_ner"
            continue
        raw = f["payload"].get("raw_line")
        clave = (f["registro_origen_id"], hashlib.sha256(str(raw or f["id_staging"]).encode()).hexdigest())
        grupos.setdefault(clave, []).append(f)
    ejemplos: List[Dict[str, Any]] = []
    vistos: Set[str] = set()
    for gfilas in grupos.values():
        ej, motivo = _convertir_grupo(gfilas)
        if ej is not None:
            norm = normalizar_texto(ej["texto"])
            claves = {clave_persona(s["val"]) for s in ej["spans"] if s["tipo"].startswith("PER_")}
            if not iob2_valido(ej["tags"]):
                ej, motivo = None, "iob2_invalido"
            elif contar_subpalabras(ej["tokens"]) > MAX_SUBPALABRAS:
                ej, motivo = None, "mas_de_128_subpalabras"
            elif claves & personas_gold:
                ej, motivo = None, "fuga_persona_gold"
            elif norm in textos_gold:
                ej, motivo = None, "fuga_texto_gold"
            elif norm in textos_dev:
                ej, motivo = None, "fuga_texto_dev"
            elif norm in vistos:
                ej, motivo = None, "duplicado"
            else:
                vistos.add(norm)
        if ej is None:
            for f in gfilas:
                descartes[f["id_staging"]] = motivo
        else:
            ej["sha256_texto"] = sha256_texto(ej["texto"])
            ejemplos.append(ej)
    return {"ejemplos": ejemplos, "descartes": descartes, "elegibles": len(elegibles)}


# ── Conteos y resumen sin datos personales ──────────────────────────────────────
def contar_ejemplos_nuevos(ejemplos: Sequence[Dict[str, Any]], ids_entrenados: Iterable[int]) -> int:
    """Ejemplos cuyo ningun id_staging esta en el conjunto de entrenamiento de la version activa."""
    ya = set(ids_entrenados)
    return sum(1 for e in ejemplos if not (set(e["ids_staging"]) & ya))


def minimo_para_entrenar() -> int:
    try:
        return int(os.getenv("BETO_REENTRENAR_MINIMO", MINIMO_POR_DEFECTO))
    except ValueError:
        return MINIMO_POR_DEFECTO


def sha256_conjunto(ejemplos: Sequence[Dict[str, Any]]) -> str:
    h = hashlib.sha256()
    for s in sorted(e["sha256_texto"] for e in ejemplos):
        h.update(s.encode("ascii"))
    return h.hexdigest()


def resumen_sin_texto(res: Dict[str, Any], resumen_filas: Dict[str, Any], ids_entrenados: Iterable[int] = ()) -> Dict[str, Any]:
    ejemplos = res["ejemplos"]
    motivos = Counter(res["descartes"].values())
    ids_conv = sorted(i for e in ejemplos for i in e["ids_staging"])
    n_conv = len(ids_conv)
    n_desc = len(res["descartes"])
    nuevos = contar_ejemplos_nuevos(ejemplos, ids_entrenados)
    etq = Counter(s["tipo"] for e in ejemplos for s in e["spans"])
    return {
        **resumen_filas,
        "elegibles": res["elegibles"],
        "convertibles_filas": n_conv,
        "descartados_filas": n_desc,
        "cuadra": n_conv + n_desc == res["elegibles"],
        "descartados_por_motivo": {m: motivos.get(m, 0) for m in MOTIVOS},
        "ejemplos": len(ejemplos),
        "spans_por_etiqueta": {k: etq.get(k, 0) for k in ETIQUETAS_NER},
        "ids_staging_convertibles": ids_conv,
        "conjunto_sha256": sha256_conjunto(ejemplos),
        "ejemplos_nuevos": nuevos,
        "minimo_para_entrenar": minimo_para_entrenar(),
        "habilita_entrenar": nuevos >= minimo_para_entrenar(),
    }
