"""
backend/services/eventos_lectura.py
-----------------------------------
F14-L1 · Eventos legibles de la lectura de BETO para la consola en vivo.

Solo OBSERVA lo que la cascada (CI_EXACTA -> ENCABEZADO -> FUZZY -> REGEX -> BETO) ya calculó para una fila: no
recalcula nada ni cambia ninguna decisión. El evento sale ya enmascarado: nunca lleva una CI completa ni un
nombre de persona (estudiante, docente, asesor); revelarlos pasa por el endpoint auditado de siempre.

El armado es perezoso: durante la lectura solo se guarda una referencia a lo ya calculado (tareas_dataops.registrar_evento)
y `construir_evento` corre como mucho unas 200 veces por volcado, no una vez por fila.
"""
import logging
import re
from typing import Any, Dict, List, Optional, Sequence

from services.dataops_evaluation_service import cis_en_entidades, enmascarar_ci, texto_sin_ci
from services.dataops_privacy import _normalizar, _reemplazar_privados, _valores_privados, texto_publico

logger = logging.getLogger("eventos_lectura")

ETAPAS_CASCADA = ("CI_EXACTA", "ENCABEZADO", "FUZZY", "REGEX", "BETO")
_ETAPA_DE_ORIGEN = {"REGLA_ENCABEZADO": "ENCABEZADO", "ENCABEZADO": "ENCABEZADO", "CI_EXACTA": "CI_EXACTA",
                    "FUZZY": "FUZZY", "REGEX": "REGEX", "BETO": "BETO"}
# Bandas de confianza (invariante: 0,85 / 0,60)
BANDA_ALTA, BANDA_MEDIA = 0.85, 0.60
ENMASCARADO = "••••"
# Etiquetas de persona: su texto y su candidato del catálogo nunca viajan
_ETIQUETAS_PERSONA = ("estudiante", "docente", "persona", "nombre", "per", "asesor")
# Orden en que se elige la entidad que representa la fila (la identidad manda)
_ORDEN_REPRESENTANTE = ("ESTUDIANTE", "DOCENTE", "MÓDULO", "PROGRAMA")
_ORDEN_CANDIDATO = ("ESTUDIANTE", "MÓDULO", "PROGRAMA", "DOCENTE")
MAX_ENTIDADES, MAX_BETO, MAX_TEXTO = 8, 6, 300
_RE_NUMERO_LARGO = re.compile(r"\d{7,}")
# Id del registro que acepta el endpoint auditado de revelación (revelar-ci, campo raw): REG_{stg_id}_{línea del bloque}
_RE_ID_REGISTRO = re.compile(r"REG_\d{1,12}_\d{1,9}")


def _id_registro(valor: Any) -> Optional[str]:
    """F14B-S5b: id técnico de la fila para el botón Ver de la consola. No es un dato personal; sin id válido, None."""
    v = valor if isinstance(valor, str) else None
    return v if v and _RE_ID_REGISTRO.fullmatch(v) else None


def banda_de(puntaje: Optional[float]) -> str:
    """ALTA >= 0,85 · MEDIA 0,60-0,85 · BAJA < 0,60 (sin puntaje: BAJA)."""
    if puntaje is None:
        return "BAJA"
    return "ALTA" if puntaje >= BANDA_ALTA else ("MEDIA" if puntaje >= BANDA_MEDIA else "BAJA")


def _es_persona(etiqueta: Any) -> bool:
    n = _normalizar(etiqueta or "")
    return n in _ETIQUETAS_PERSONA or any(k in n for k in ("estudiante", "docente", "asesor"))


def _protegido(texto: str, privados: Dict[str, str]) -> str:
    """Último filtro: reemplazos privados, campos rotulados, correos y cualquier número largo (CI, celular, NIT)."""
    t = texto_publico(_reemplazar_privados(texto, privados))
    return _RE_NUMERO_LARGO.sub(lambda m: enmascarar_ci(m.group()), t)


def _puntaje(ent: Dict[str, Any]) -> Optional[float]:
    conf = ent.get("confianza")
    if conf is None and ent.get("fuzzScore") is not None:
        conf = float(ent["fuzzScore"]) / 100.0
    return round(float(conf), 4) if conf is not None else None


def _etapa(ent: Dict[str, Any]) -> Optional[str]:
    return _ETAPA_DE_ORIGEN.get(str(ent.get("fuente_resolucion") or ent.get("origen_confianza") or "").upper())


def _privados_de(linea: str, tipo_fuente: Optional[str], ents: Sequence[Dict[str, Any]], ci: Optional[str]) -> Dict[str, str]:
    """Valores a ocultar en el texto: lo rotulado como personal, las CI y los nombres que leyó la cascada."""
    privados = _valores_privados(linea, tipo_fuente)
    for c in cis_en_entidades(list(ents), ci):
        if "•" not in c:
            privados[c] = enmascarar_ci(c)
    for e in ents:
        if _es_persona(e.get("label")):
            for clave in ("token", "matchedCanonical"):
                v = e.get(clave)
                if v and "•" not in str(v) and len(str(v).strip()) >= 3:
                    privados[str(v).strip()] = ENMASCARADO
    return privados


def construir_evento(n: int, t: str, crudo: Dict[str, Any]) -> Dict[str, Any]:
    """
    Evento público de una fila. `crudo` (lo que ya calculó la lectura): linea, ents, ci, score, estado, motivo,
    fila, archivo, tipo_fuente, beto (EntidadBeto de BETO o None) e id_registro (REG_{stg_id}_{n}, el id que el endpoint auditado
    de revelación acepta; null si la lectura no lo trae). Ante cualquier fallo devuelve un evento sin texto.
    """
    ents: List[Dict[str, Any]] = [e for e in (crudo.get("ents") or []) if isinstance(e, dict)]
    base = {"n": n, "t": t, "archivo": crudo.get("archivo"), "fila": crudo.get("fila"), "id_registro": _id_registro(crudo.get("id_registro"))}
    try:
        linea = str(crudo.get("linea") or "")
        privados = _privados_de(linea, crudo.get("tipo_fuente"), ents, crudo.get("ci"))
        texto = _protegido(texto_sin_ci(linea, cis_en_entidades(ents, crudo.get("ci"))), privados)
        if len(texto) > MAX_TEXTO:
            texto = texto[:MAX_TEXTO - 1] + "…"

        entidades = []
        for e in ents:
            label = str(e.get("label") or "")
            if label == "DOCUMENTO / CI":
                visible = enmascarar_ci(e.get("token")) if e.get("token") else None
            elif _es_persona(label):
                visible = ENMASCARADO
            else:
                visible = _protegido(str(e.get("matchedCanonical") or e.get("token") or ""), privados)[:60] or None
            entidades.append({"tipo": label, "iob2": e.get("tag") or e.get("conllTag"), "texto": visible,
                              "etapa": _etapa(e), "puntaje": _puntaje(e)})
            if len(entidades) >= MAX_ENTIDADES:
                break

        representante = next((e for lbl in _ORDEN_REPRESENTANTE for e in ents if e.get("label") == lbl and _etapa(e)), None) \
            or next((e for e in ents if _etapa(e)), None)
        etapa = _etapa(representante) if representante else None
        etapas = [s for s in ETAPAS_CASCADA if any(_etapa(e) == s for e in ents)]

        cand_ent = next((e for lbl in _ORDEN_CANDIDATO for e in ents if e.get("label") == lbl and e.get("matchedCanonical")), None)
        candidato = None
        if cand_ent is not None:
            nombre = ENMASCARADO if _es_persona(cand_ent.get("label")) else _protegido(str(cand_ent["matchedCanonical"]), privados)[:80]
            candidato = {"tipo": cand_ent.get("label"), "nombre": nombre, "puntaje": _puntaje(cand_ent)}

        indice = int(round(float(crudo.get("score") or 0.0) * 100))
        puntaje_banda = candidato["puntaje"] if candidato and candidato["puntaje"] is not None else indice / 100.0
        beto = []
        for be in (crudo.get("beto") or [])[:MAX_BETO]:
            texto_be = ENMASCARADO if (_es_persona(be.tipo) or be.tipo in ("PER",)) else _protegido(str(be.texto), privados)[:60]
            beto.append({"tipo": be.tipo, "texto": texto_be, "puntaje": round(float(be.score), 4)})

        return {**base, "texto": texto, "etapa": etapa, "etapas": etapas, "entidades": entidades, "beto": beto,
                "candidato": candidato, "indice": indice, "banda": banda_de(puntaje_banda),
                "decision": crudo.get("estado"), "motivo": crudo.get("motivo")}
    except Exception as e:  # el evento es auxiliar: jamás se cae la lectura ni se filtra texto sin proteger
        logger.warning("No se pudo armar el evento de la fila %s: %s", crudo.get("fila"), e)
        return {**base, "texto": ENMASCARADO, "etapa": None, "etapas": [], "entidades": [], "beto": [], "candidato": None,
                "indice": None, "banda": "BAJA", "decision": crudo.get("estado"), "motivo": crudo.get("motivo")}
