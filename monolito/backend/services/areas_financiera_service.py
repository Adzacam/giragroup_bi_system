"""
backend/services/areas_financiera_service.py
--------------------------------------------
V1.1-B4: consultas del área Financiera (resumen, cobranza, cartera, rentabilidad, techos).

* `resumen` repite la lógica de `bi.vw_cmi_valores` (CTE rent/corte/rent_c/rent_g) para que su % de avance, % a la
  fecha y Δ interanual coincidan con KPI-13, KPI-03 y KPI-12.
* Escuela y tipo de programa salen de `services.cmi_desglose` (`_ESC`, `_tipo`), igual que en los desgloses del CMI.
* Los nombres de columna salen de listas cerradas; los valores del usuario viajan siempre como parámetros.
* Sin PII: solo se devuelven agregados (nunca nombre, ci, correo, celular ni código de estudiante).
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import text
from sqlalchemy.orm import Session

from services import cmi_valores
from services.cmi_desglose import _ESC, _tipo, SIN_ASIGNAR

UMBRAL_TRAMOS_PCT = 80.0   # D-B1: tramos de mora solo si dias_mora está en >= 80 % de las filas

FILTROS = ("gestion", "mes", "escuela", "tipo", "programa")
_COL = {"gestion": "gestion", "mes": "mes", "escuela": "escuela", "tipo": "tipo", "programa": "programa"}


def _f(v: Any, nd: Optional[int] = None) -> Optional[float]:
    if v is None:
        return None
    x = float(v)
    return round(x, nd) if nd is not None else x


def _where(filtros: Dict[str, Any], aplicables: Tuple[str, ...]) -> Tuple[str, Dict[str, Any]]:
    """WHERE sobre las columnas de la base (lista cerrada); los valores van como parámetros."""
    cond, params = [], {}
    for k in aplicables:
        if filtros.get(k) is not None:
            cond.append(f"{_COL[k]} = :{k}")
            params[k] = filtros[k]
    return (" WHERE " + " AND ".join(cond)) if cond else "", params


def _meta_filtros(filtros: Dict[str, Any], no_aplicables: Dict[str, str]) -> Dict[str, Any]:
    """filtros_aplicados y filtros_no_aplicables (con motivo) según lo que la fuente soporta."""
    pedidos = {k: v for k, v in filtros.items() if k in FILTROS and v is not None}
    return {
        "filtros_aplicados": {k: v for k, v in pedidos.items() if k not in no_aplicables},
        "filtros_no_aplicables": {k: no_aplicables[k] for k in pedidos if k in no_aplicables},
    }


# ── Resumen (fact_rentabilidad, mismo corte que bi.vw_cmi_valores) ──

_SQL_RENT = """
WITH rent AS (
    SELECT dt.gestion, dt.mes,
           COALESCE(SUM(fr.monto_ejecutado), 0) AS ejecutado,
           COALESCE(SUM(fr.monto_meta) FILTER (WHERE COALESCE(fr.granularidad_meta, 'MENSUAL') = 'MENSUAL'), 0) AS meta_mensual,
           COALESCE(SUM(fr.monto_meta) FILTER (WHERE fr.granularidad_meta = 'ANUAL'), 0) AS meta_anual_celda
    FROM public.fact_rentabilidad fr
    JOIN public.dim_tiempo dt ON dt.id_tiempo = fr.id_tiempo
    JOIN public.dim_categoria_financiera dc ON dc.id_categoria = fr.id_categoria
    WHERE dc.tipo = 'INGRESO'
    GROUP BY dt.gestion, dt.mes
),
corte AS (SELECT MAX(gestion * 100 + mes) AS aaaamm FROM rent WHERE ejecutado > 0),
rent_c AS (
    SELECT r.*, (r.ejecutado > 0 AND ((r.gestion * 100 + r.mes) <> c.aaaamm OR r.mes = 12)) AS cerrado
    FROM rent r CROSS JOIN corte c
)
SELECT gestion, mes, ejecutado, meta_mensual, meta_anual_celda, cerrado
FROM rent_c WHERE gestion IN (:g, :gp) ORDER BY gestion, mes"""

_NA_RESUMEN = {
    "escuela": "fact_rentabilidad no distingue escuela: su id_modulo es un marcador único para todas las filas.",
    "tipo": "fact_rentabilidad no distingue tipo de programa: su id_modulo es un marcador único para todas las filas.",
    "programa": "fact_rentabilidad no distingue programa: su id_modulo es un marcador único para todas las filas.",
}


def resumen(db: Session, filtros: Dict[str, Any]) -> dict:
    g = filtros.get("gestion") or cmi_valores.gestion_vigente(db)   # sin gestión pedida: la vigente del CMI
    meta = _meta_filtros(filtros, _NA_RESUMEN)
    if g is None:
        return {**meta, "gestion": None, "motivo": "Sin gestiones en el CMI.", "meses": []}
    filas = db.execute(text(_SQL_RENT), {"g": g, "gp": g - 1}).mappings().all()
    act = {r["mes"]: r for r in filas if r["gestion"] == g}
    ant = {r["mes"]: r for r in filas if r["gestion"] == g - 1}

    ejec = sum((r["ejecutado"] for r in act.values()), Decimal(0))
    ejec_cerr = [r["ejecutado"] for r in act.values() if r["cerrado"]]
    ejec_cerr_t = sum(ejec_cerr, Decimal(0)) if ejec_cerr else None
    anual_celda = sum((r["meta_anual_celda"] for r in act.values()), Decimal(0))
    meta_anual = sum((r["meta_mensual"] for r in act.values()), Decimal(0)) + anual_celda
    meta_fecha = sum((r["meta_mensual"] for r in act.values() if r["cerrado"]), Decimal(0)) + anual_celda
    meses_cerr = [m for m, r in act.items() if r["cerrado"]]
    ult_cerr = max(meses_cerr) if meses_cerr else None

    pct_avance = 100 * ejec / meta_anual if meta_anual else None
    pct_fecha = 100 * ejec_cerr_t / meta_fecha if ejec_cerr_t is not None and meta_fecha else None
    comp = [m for m in meses_cerr if m in ant]
    a_act = sum((act[m]["ejecutado"] for m in comp), Decimal(0))
    a_ant = sum((ant[m]["ejecutado"] for m in comp), Decimal(0))
    yoy = 100 * (a_act / a_ant - 1) if comp and a_ant else None

    meses = []
    for m in range(1, 13):
        r, p = act.get(m), ant.get(m)
        ej = r["ejecutado"] if r and r["ejecutado"] > 0 else None
        mm = r["meta_mensual"] if r and r["meta_mensual"] else None
        meses.append({
            "mes": m, "ejecutado": _f(ej), "meta_mensual": _f(mm),
            "meta_anual_celda": _f(r["meta_anual_celda"]) if r and r["meta_anual_celda"] else None,
            "cumplimiento_pct": _f(100 * ej / mm, 4) if ej is not None and mm else None,
            "cerrado": bool(r["cerrado"]) if r else None,
            "ejecutado_anio_anterior": _f(p["ejecutado"]) if p and p["ejecutado"] > 0 else None,
        })
    sel = filtros.get("mes")
    return {
        **meta, "gestion": g,
        "ejecutado": _f(ejec), "meta_anual": _f(meta_anual),
        "ejecutado_cerrado": _f(ejec_cerr_t), "meta_a_la_fecha": _f(meta_fecha), "ultimo_mes_cerrado": ult_cerr,
        "pct_avance_anual": _f(pct_avance, 4), "pct_a_la_fecha": _f(pct_fecha, 4),
        "delta_interanual_pct": _f(yoy, 4),
        "ejecutado_anio_anterior": _f(sum((r["ejecutado"] for r in ant.values()), Decimal(0))) if ant else None,
        "ejecutado_anio_anterior_comparable": _f(a_ant) if comp else None, "meses_comparados": comp,
        "mes_seleccionado": next((x for x in meses if x["mes"] == sel), None) if sel else None,
        "meses": meses,
        "fuente": "fact_rentabilidad (categorías INGRESO), misma lógica que bi.vw_cmi_valores (KPI-03, KPI-12, KPI-13)",
    }


# ── Base financiera por estudiante/mes (cobranza y cartera) ──

_BASE_FIN = f"""
WITH base AS (
    SELECT dt.gestion, dt.mes, sf.concepto, sf.estado_cartera, sf.monto_pagado, sf.monto_deuda, sf.cuotas_impagas,
           sf.dias_mora, sf.id_estudiante,
           NULLIF(btrim(m.programa), '') AS programa, e.escuela,
           {_tipo('COALESCE(e.tipo_programa, m.programa)')} AS tipo
    FROM public.fact_situacion_financiera sf
    JOIN public.dim_tiempo dt ON dt.id_tiempo = sf.id_tiempo
    LEFT JOIN public.dim_modulo m ON m.id_modulo = sf.id_modulo
    LEFT JOIN {_ESC} e ON e.id_modulo = sf.id_modulo
)"""

_TODOS = ("gestion", "mes", "escuela", "tipo", "programa")


def cobranza(db: Session, filtros: Dict[str, Any], top: int) -> dict:
    donde, p = _where(filtros, _TODOS)
    sel = ("SUM(monto_pagado) FILTER (WHERE concepto = 'PAGO_MES') AS cobrado, "
           "SUM(monto_deuda) FILTER (WHERE concepto = 'SITUACION_CARTERA') AS deuda")

    def agrupar(cols: str, orden: str, limite: str = "") -> List[dict]:
        return db.execute(text(f"{_BASE_FIN} SELECT {cols}, {sel} FROM base{donde} GROUP BY {cols} "
                               f"ORDER BY {orden} {limite}"), p).mappings().all()

    def fila(r, **extra) -> dict:
        return {**extra, "cobrado": _f(r["cobrado"], 2) or 0.0, "deuda": _f(r["deuda"], 2) or 0.0,
                "facturado": None, "pct_cobro": None}

    tot = db.execute(text(f"{_BASE_FIN} SELECT {sel} FROM base{donde}"), p).mappings().one()
    por_mes = [fila(r, gestion=r["gestion"], mes=r["mes"]) for r in agrupar("gestion, mes", "gestion, mes")]
    por_prog = [fila(r, programa=r["programa"] or SIN_ASIGNAR)
                for r in agrupar("programa", "cobrado DESC NULLS LAST, programa", f"LIMIT {int(top)}")]
    por_esc = [fila(r, escuela=r["escuela"] or SIN_ASIGNAR) for r in agrupar("escuela", "cobrado DESC NULLS LAST")]
    por_tipo = [fila(r, tipo=r["tipo"] or SIN_ASIGNAR) for r in agrupar("tipo", "cobrado DESC NULLS LAST")]
    return {
        **_meta_filtros(filtros, {}), "top": top,
        "total": fila(tot),
        "por_mes": por_mes, "por_programa": por_prog, "por_escuela": por_esc, "por_tipo": por_tipo,
        "facturado": None, "pct_cobro": None,
        "motivo": "Facturado sin fuente: fact_cobranzas_proyectadas tiene 0 filas; no se deriva ni se estima, por lo "
                  "que el % de cobro no se puede calcular.",
        "fuente": "fact_situacion_financiera (PAGO_MES = cobrado; SITUACION_CARTERA = deuda)",
    }


def cartera(db: Session, filtros: Dict[str, Any], top: int) -> dict:
    donde, p = _where(filtros, _TODOS)
    cart = "concepto = 'SITUACION_CARTERA'"
    cols = ("COUNT(DISTINCT id_estudiante) AS n_estudiantes, SUM(monto_deuda) AS deuda, SUM(monto_pagado) AS pagado, "
            "SUM(cuotas_impagas) AS cuotas_impagas")
    cond = (donde + f" AND {cart}") if donde else f" WHERE {cart}"

    def q(grupo: Optional[str], orden: str = "1", limite: str = "") -> List[dict]:
        sel = f"{grupo}, " if grupo else ""
        gb = f" GROUP BY {grupo}" if grupo else ""
        return db.execute(text(f"{_BASE_FIN} SELECT {sel}{cols} FROM base{cond}{gb} ORDER BY {orden} {limite}"),
                          p).mappings().all()

    def fila(r, **extra) -> dict:
        return {**extra, "n_estudiantes": int(r["n_estudiantes"] or 0), "deuda": _f(r["deuda"], 2) or 0.0,
                "pagado": _f(r["pagado"], 2) or 0.0, "cuotas_impagas": int(r["cuotas_impagas"] or 0)}

    total = q(None)[0]
    por_estado = [fila(r, estado_cartera=r["estado_cartera"] or SIN_ASIGNAR) for r in q("estado_cartera", "deuda DESC")]
    por_escuela = [fila(r, escuela=r["escuela"] or SIN_ASIGNAR) for r in q("escuela", "deuda DESC NULLS LAST")]
    sin_prog = db.execute(text(f"{_BASE_FIN} SELECT SUM(monto_deuda) FROM base{cond} AND programa IS NULL"),
                          p).scalar()
    top_prog = [fila(r, programa=r["programa"]) for r in
                db.execute(text(f"{_BASE_FIN} SELECT programa, {cols} FROM base{cond} AND programa IS NOT NULL "
                                f"GROUP BY programa ORDER BY deuda DESC NULLS LAST, programa LIMIT {int(top)}"),
                           p).mappings().all()]

    # D-B1: tramos de mora solo si dias_mora está en >= 80 % de las filas (se mide en vivo sobre toda la tabla).
    n, con = db.execute(text("SELECT COUNT(*), COUNT(dias_mora) FROM public.fact_situacion_financiera")).one()
    pct = 100.0 * con / n if n else 0.0
    if pct >= UMBRAL_TRAMOS_PCT:
        tramos = [dict(r) for r in db.execute(text(
            f"{_BASE_FIN} SELECT CASE WHEN dias_mora <= 30 THEN '0-30' WHEN dias_mora <= 60 THEN '31-60' "
            f"WHEN dias_mora <= 90 THEN '61-90' ELSE '>90' END AS tramo, {cols} FROM base{cond} AND dias_mora IS NOT NULL "
            f"GROUP BY 1 ORDER BY 1"), p).mappings().all()]
        tramos = [fila(r, tramo=r["tramo"]) for r in tramos]
        motivo_tramos = None
    else:
        tramos = None
        pct_txt = f"{pct:.1f}".replace(".", ",")
        motivo_tramos = f"dias_mora presente en {pct_txt} % de las filas (< {int(UMBRAL_TRAMOS_PCT)} %)"
    return {
        **_meta_filtros(filtros, {}), "top": top, "total": fila(total),
        "por_estado": por_estado, "por_escuela": por_escuela,
        "top_programas_deuda": top_prog, "deuda_sin_programa": _f(sin_prog, 2) or 0.0,
        "tramos": tramos, "tramos_motivo": motivo_tramos, "dias_mora_pct": round(pct, 2),
        "fuente": "fact_situacion_financiera (concepto SITUACION_CARTERA)",
    }


# ── Rentabilidad por programa (fact_costo_programa) ──

_NA_RENT = {
    "gestion": "fact_costo_programa no tiene fecha ni gestión: es el costo acumulado por programa.",
    "mes": "fact_costo_programa no tiene fecha ni mes: es el costo acumulado por programa.",
}


def rentabilidad(db: Session, filtros: Dict[str, Any]) -> dict:
    donde, p = _where(filtros, ("escuela", "tipo", "programa"))
    base = f"""
    WITH base AS (
        SELECT COALESCE(NULLIF(btrim(m.programa), ''), NULLIF(btrim(m.nombre_modulo), '')) AS programa,
               e.escuela, {_tipo('COALESCE(e.tipo_programa, m.programa)')} AS tipo,
               c.ingreso, c.egreso_real
        FROM public.fact_costo_programa c
        JOIN public.dim_modulo m ON m.id_modulo = c.id_modulo
        LEFT JOIN {_ESC} e ON e.id_modulo = c.id_modulo
    )"""
    completo = "ingreso IS NOT NULL AND egreso_real IS NOT NULL"
    cond = (donde + f" AND {completo}") if donde else f" WHERE {completo}"
    filas = db.execute(text(f"{base} SELECT programa, SUM(ingreso) AS ingreso, SUM(egreso_real) AS egreso_real "
                            f"FROM base{cond} GROUP BY programa ORDER BY SUM(ingreso) - SUM(egreso_real) DESC, programa"),
                       p).mappings().all()
    items = []
    for r in filas:
        ing, egr = r["ingreso"], r["egreso_real"]
        mg = ing - egr
        items.append({"programa": r["programa"] or SIN_ASIGNAR, "ingreso": _f(ing, 2), "egreso_real": _f(egr, 2),
                      "margen": _f(mg, 2), "pct_margen": _f(100 * mg / ing, 4) if ing else None})
    ti = sum((r["ingreso"] for r in filas), Decimal(0))
    te = sum((r["egreso_real"] for r in filas), Decimal(0))
    inc = db.execute(text(f"{base} SELECT COUNT(*) FILTER (WHERE ingreso IS NOT NULL AND egreso_real IS NULL), "
                          f"COUNT(*) FILTER (WHERE ingreso IS NULL AND egreso_real IS NOT NULL), "
                          f"COUNT(*) FILTER (WHERE ingreso IS NULL AND egreso_real IS NULL) FROM base"
                          f"{donde}"), p).one()
    return {
        **_meta_filtros(filtros, _NA_RENT),
        "totales": {"n_programas": len(items), "ingreso": _f(ti, 2), "egreso_real": _f(te, 2),
                    "margen": _f(ti - te, 2), "pct_margen": _f(100 * (ti - te) / ti, 4) if ti else None},
        "programas": items,
        "excluidos": {"solo_ingreso": int(inc[0]), "solo_egreso": int(inc[1]), "sin_ingreso_ni_egreso": int(inc[2])},
        "nota": "El margen solo se calcula donde la fuente trae ingreso y egreso real; las filas incompletas se cuentan "
                "en `excluidos` y no entran a los totales.",
        "fuente": "fact_costo_programa + dim_modulo",
    }


# ── Techos de convenio (fact_techo_convenio) ──

def techos(db: Session, filtros: Dict[str, Any]) -> dict:
    donde, p = _where(filtros, _TODOS)
    base = f"""
    WITH base AS (
        SELECT tc.gestion, dt.mes, NULLIF(btrim(tc.institucion), '') AS institucion, tc.n_inscritos,
               tc.monto_convenio, tc.id_modulo, tc.clave_convenio,
               NULLIF(btrim(m.programa), '') AS programa, e.escuela,
               {_tipo('COALESCE(e.tipo_programa, m.programa)')} AS tipo
        FROM public.fact_techo_convenio tc
        LEFT JOIN public.dim_tiempo dt ON dt.id_tiempo = tc.id_tiempo
        LEFT JOIN public.dim_modulo m ON m.id_modulo = tc.id_modulo
        LEFT JOIN {_ESC} e ON e.id_modulo = tc.id_modulo
    )"""
    cols = ("SUM(n_inscritos) AS n_inscritos, SUM(monto_convenio) AS monto_convenio, "
            "COUNT(DISTINCT id_modulo) AS n_programas, COUNT(DISTINCT clave_convenio) AS n_convenios")

    def fila(r, **extra) -> dict:
        return {**extra, "n_inscritos": int(r["n_inscritos"] or 0), "monto_convenio": _f(r["monto_convenio"], 2) or 0.0,
                "n_programas": int(r["n_programas"] or 0), "n_convenios": int(r["n_convenios"] or 0)}

    total = db.execute(text(f"{base} SELECT {cols} FROM base{donde}"), p).mappings().one()
    rows = db.execute(text(f"{base} SELECT institucion, gestion, {cols} FROM base{donde} GROUP BY institucion, gestion "
                           f"ORDER BY institucion NULLS LAST, gestion"), p).mappings().all()
    return {
        **_meta_filtros(filtros, {}), "total": fila(total),
        "por_institucion": [fila(r, institucion=r["institucion"] or SIN_ASIGNAR, gestion=r["gestion"]) for r in rows],
        "fuente": "fact_techo_convenio",
    }
