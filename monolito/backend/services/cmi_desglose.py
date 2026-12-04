"""
backend/services/cmi_desglose.py
--------------------------------
V1.1-B2: desglose de un KPI del CMI por dimensión (qué programa, mes, escuela… mueve el número).

Cada KPI factible declara una consulta base sobre los MISMOS hechos y filtros que `bi.vw_cmi_valores`, con columnas de
dimensión y una medida expresada como numerador/denominador. El desglose agrupa esa base por la dimensión pedida y
compara el total recalculado con el valor publicado por el scorecard:

* KPI aditivos (montos, conteos): Σ filas = total del scorecard (diferencia 0).
* Tasas y promedios: Σ numerador / Σ denominador de las filas (promedio ponderado por el peso) = total ± 0,05.

Si no reconcilia se responde `reconcilia: false` y el front lo avisa. Solo se ofrecen las dimensiones que B0 midió como
válidas sobre la copia (cobertura ≥ 80 % y reconciliación en todas las gestiones con dato): `DIMENSIONES_VALIDAS`.
Las dimensiones se eligen de una lista cerrada, nunca se interpolan textos del usuario en el SQL.

Sin tablas ni vistas nuevas (regla 3 del maestro v1.1): todo es SQL parametrizado sobre los hechos existentes.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from services import cmi_valores

TOLERANCIA_TASA = 0.05      # puntos (pp o unidad del KPI) para tasas y promedios
TOLERANCIA_ADITIVO = 0.005  # redondeo de numeric → float
SIN_ASIGNAR = "Sin asignar"

MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre",
         "Noviembre", "Diciembre"]

NOMBRES_DIMENSION: Dict[str, str] = {
    "mes": "Mes",
    "programa": "Programa",
    "programa_origen": "Programa del estudiante",
    "escuela": "Escuela",
    "tipo": "Tipo de programa",
    "modulo": "Módulo",
    "categoria": "Categoría de ingreso",
    "pregunta": "Pregunta de la encuesta",
    "fuente": "Tipo de fuente",
    "institucion": "Institución",
    "concepto": "Concepto",
    "prioridad": "Nivel de prioridad",
}

# Escuela y tipo de programa por módulo, tomados de la planificación (la fila más reciente con escuela).
_ESC = """(SELECT DISTINCT ON (id_modulo) id_modulo, NULLIF(btrim(escuela), '') AS escuela, tipo_programa
           FROM public.fact_planificacion_programa
           WHERE id_modulo IS NOT NULL
           ORDER BY id_modulo, (NULLIF(btrim(escuela), '') IS NULL), id_planificacion DESC)"""


def _tipo(expr: str) -> str:
    """Tipo de programa normalizado (Diplomado, Programa experto, Curso…) a partir del texto de la fuente."""
    u = f"upper(btrim(COALESCE({expr}, '')))"
    return (f"CASE WHEN {u} LIKE 'DIPLOMADO%' THEN 'Diplomado' "
            f"WHEN {u} LIKE 'PROGRAMA EXPERTO%' THEN 'Programa experto' "
            f"WHEN {u} LIKE 'CURSO%' THEN 'Curso' WHEN {u} LIKE 'WEBINAR%' THEN 'Webinar' "
            f"WHEN {u} LIKE 'TALLER%' THEN 'Taller' WHEN {u} LIKE 'MAESTR%' THEN 'Maestría' "
            f"WHEN {u} LIKE 'ESPECIALIDAD%' THEN 'Especialidad' ELSE NULL END")


# ── Bases por familia de hechos (mismos filtros que bi.vw_cmi_valores) ──

_FIN = f"""
fin_rows AS (
    SELECT sf.id_hecho_fin, sf.id_estudiante, sf.monto_pagado, sf.monto_deuda, sf.cuotas_impagas,
           dt.mes, NULLIF(btrim(m.programa), '') AS programa, e.escuela,
           {_tipo('COALESCE(e.tipo_programa, m.programa)')} AS tipo,
           NULLIF(btrim(sf.concepto), '') AS concepto, NULLIF(btrim(de.programa_origen), '') AS programa_origen
    FROM public.fact_situacion_financiera sf
    JOIN public.dim_tiempo dt ON dt.id_tiempo = sf.id_tiempo
    LEFT JOIN public.dim_modulo m ON m.id_modulo = sf.id_modulo
    LEFT JOIN {_ESC} e ON e.id_modulo = sf.id_modulo
    LEFT JOIN public.dim_estudiante de ON de.id_estudiante = sf.id_estudiante
    WHERE dt.gestion = :g
),
fin_est AS (
    SELECT id_estudiante, bool_or(cuotas_impagas >= 2) AS en_mora, bool_or(cuotas_impagas IS NOT NULL) AS con_cartera
    FROM fin_rows GROUP BY id_estudiante
),
base AS (
    SELECT r.*, r.id_estudiante AS u, COALESCE(fe.en_mora, FALSE) AS en_mora, COALESCE(fe.con_cartera, FALSE) AS con_cartera
    FROM fin_rows r JOIN fin_est fe USING (id_estudiante)
)"""

# Ingresos (fact_rentabilidad, categorías de tipo INGRESO) con el corte de mes cerrado de la vista.
_RENT_CORTE = """
rent_m AS (
    SELECT dt.gestion, dt.mes, COALESCE(SUM(fr.monto_ejecutado), 0) AS ejec
    FROM public.fact_rentabilidad fr
    JOIN public.dim_tiempo dt ON dt.id_tiempo = fr.id_tiempo
    JOIN public.dim_categoria_financiera dc ON dc.id_categoria = fr.id_categoria
    WHERE dc.tipo = 'INGRESO'
    GROUP BY dt.gestion, dt.mes
),
corte AS (SELECT MAX(gestion * 100 + mes) AS aaaamm FROM rent_m WHERE ejec > 0),
cerr AS (
    SELECT r.gestion, r.mes, (r.ejec > 0 AND ((r.gestion * 100 + r.mes) <> c.aaaamm OR r.mes = 12)) AS cerrado
    FROM rent_m r CROSS JOIN corte c
),
ult AS (SELECT gestion, MAX(mes) FILTER (WHERE cerrado) AS um FROM cerr GROUP BY gestion),
rent_rows AS (
    SELECT fr.id_hecho_rent AS u, dt.gestion, dt.mes, NULLIF(btrim(dc.nombre_categoria), '') AS categoria,
           COALESCE(fr.monto_ejecutado, 0) AS ejec, COALESCE(fr.monto_meta, 0) AS meta,
           COALESCE(fr.granularidad_meta, 'MENSUAL') AS gran, cerr.cerrado, (dt.mes = ult.um) AS es_ultimo
    FROM public.fact_rentabilidad fr
    JOIN public.dim_tiempo dt ON dt.id_tiempo = fr.id_tiempo
    JOIN public.dim_categoria_financiera dc ON dc.id_categoria = fr.id_categoria AND dc.tipo = 'INGRESO'
    JOIN cerr ON cerr.gestion = dt.gestion AND cerr.mes = dt.mes
    LEFT JOIN ult ON ult.gestion = dt.gestion
)"""

_RENT = _RENT_CORTE + """,
base AS (SELECT * FROM rent_rows WHERE gestion = :g)"""

# KPI-12: meses cerrados de la gestión frente a los mismos meses de la gestión anterior.
_RENT_YOY = _RENT_CORTE + """,
meses_cerr AS (
    SELECT c.mes FROM cerr c JOIN rent_m p ON p.gestion = c.gestion - 1 AND p.mes = c.mes
    WHERE c.gestion = :g AND c.cerrado
),
base AS (
    SELECT u, mes, categoria, ejec AS actual, 0::numeric AS previo FROM rent_rows
    WHERE gestion = :g AND mes IN (SELECT mes FROM meses_cerr)
    UNION ALL
    SELECT u, mes, categoria, 0::numeric, ejec FROM rent_rows
    WHERE gestion = :g - 1 AND mes IN (SELECT mes FROM meses_cerr)
)"""

_MKT = f"""
base AS (
    SELECT fm.id_hecho_mkt AS u, dt.mes, NULLIF(btrim(m.programa), '') AS programa, e.escuela,
           {_tipo('COALESCE(e.tipo_programa, m.programa)')} AS tipo,
           fm.inscritos_captacion, fm.leads_captacion
    FROM public.fact_marketing fm
    JOIN public.dim_tiempo dt ON dt.id_tiempo = fm.id_tiempo
    LEFT JOIN public.dim_modulo m ON m.id_modulo = fm.id_modulo
    LEFT JOIN {_ESC} e ON e.id_modulo = fm.id_modulo
    WHERE dt.gestion = :g AND fm.leads_captacion > 0 AND fm.inscritos_captacion >= 0
      AND fm.inscritos_captacion <= fm.leads_captacion
)"""

_DESERTOR = """(upper(translate(COALESCE({c}, ''), 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')) IN ('DESERCION', 'ABANDONO'))"""

_ACA = f"""
base AS (
    SELECT ra.id_hecho_aca, ra.id_estudiante AS u, ra.nota_final, ra.nivel_confianza_ia, dt.mes,
           NULLIF(btrim(m.nombre_modulo), '') AS modulo, e.escuela,
           NULLIF(btrim(de.programa_origen), '') AS programa_origen, NULLIF(btrim(od.tipo_fuente), '') AS fuente,
           COALESCE(ra.resultado, CASE WHEN ra.nota_final >= 70 THEN 'APROBADO'
                                       WHEN ra.nota_final IS NOT NULL THEN 'REPROBADO' END) AS resultado_ef,
           ({_DESERTOR.format(c='ra.estado_academico')} OR {_DESERTOR.format(c='ra.estado_tutoria')}) AS es_desertor,
           COALESCE(ra.estado_de_fuente, {_DESERTOR.format(c='ra.estado_academico')}
                    OR {_DESERTOR.format(c='ra.estado_tutoria')}) AS estado_en_fuente
    FROM public.fact_rendimiento_academico ra
    JOIN public.dim_tiempo dt ON dt.id_tiempo = ra.id_tiempo
    LEFT JOIN public.dim_modulo m ON m.id_modulo = ra.id_modulo
    LEFT JOIN {_ESC} e ON e.id_modulo = ra.id_modulo
    LEFT JOIN public.dim_estudiante de ON de.id_estudiante = ra.id_estudiante
    LEFT JOIN public.dim_origen_documental od ON od.id_documento = ra.id_documento
    WHERE dt.gestion = :g
)"""

_RIESGO = """
base AS (
    SELECT r.id_estudiante AS u, NULLIF(btrim(r.programa), '') AS programa,
           NULLIF(btrim(de.programa_origen), '') AS programa_origen, r.nivel_prioridad AS prioridad,
           r.regla_a_academico, r.k_reglas, r.prom_notas
    FROM bi.vw_riesgo_estudiante r
    LEFT JOIN public.dim_estudiante de ON de.id_estudiante = r.id_estudiante
    WHERE r.gestion = :g
)"""

_EVAL = f"""
base AS (
    SELECT ev.id_hecho_eval AS u, ev.tipo_pregunta, 100.0 * ev.puntuacion / ev.escala_max AS pct, dt.mes,
           NULLIF(btrim(m.nombre_modulo), '') AS modulo, e.escuela,
           NULLIF(btrim(regexp_replace(ev.pregunta_bloque, '^[A-Z]\\s+(?=[0-9])', '')), '') AS pregunta
    FROM public.fact_evaluacion_docente ev
    JOIN public.dim_tiempo dt ON dt.id_tiempo = ev.id_tiempo
    LEFT JOIN public.dim_modulo m ON m.id_modulo = ev.id_modulo
    LEFT JOIN {_ESC} e ON e.id_modulo = ev.id_modulo
    WHERE dt.gestion = :g AND ev.puntuacion IS NOT NULL AND ev.escala_max > 0
      AND ev.puntuacion >= 1 AND ev.puntuacion <= ev.escala_max
)"""

_TECHO = """
base AS (
    SELECT tc.id_hecho_techo AS u, tc.n_inscritos, dt.mes, NULLIF(btrim(tc.institucion), '') AS institucion,
           NULLIF(btrim(m.nombre_modulo), '') AS programa
    FROM public.fact_techo_convenio tc
    LEFT JOIN public.dim_tiempo dt ON dt.id_tiempo = tc.id_tiempo
    LEFT JOIN public.dim_modulo m ON m.id_modulo = tc.id_modulo
    WHERE tc.gestion = :g
)"""

_PLAN = f"""
plan_pm AS (
    SELECT dt.gestion, dt.mes, fp.id_tiempo_plan,
           COALESCE(NULLIF(upper(btrim(fp.pos_code_fuente)), ''), 'ORIGEN:' || fp.clave_fila_origen) AS programa_mes,
           MAX(NULLIF(btrim(fp.escuela), '')) AS escuela,
           MAX({_tipo('COALESCE(fp.tipo_programa, fp.nombre_programa)')}) AS tipo,
           bool_or(fp.estado_fuente IN ('Inicio Confirmado', 'En curso', 'Finalizo')) AS iniciado,
           bool_or(fp.estado_fuente IN ('Por iniciar', 'Inicio Confirmado', 'En curso', 'Finalizo')) AS planificado
    FROM public.fact_planificacion_programa fp
    JOIN public.dim_tiempo dt ON dt.id_tiempo = fp.id_tiempo_plan
    WHERE dt.gestion = :g
    GROUP BY dt.gestion, dt.mes, fp.id_tiempo_plan, 4
),
base AS (SELECT programa_mes || ':' || id_tiempo_plan AS u, * FROM plan_pm)"""


@dataclass(frozen=True)
class Desglose:
    """Medida de un KPI sobre su base: valor = factor · Σnum / Σden + desplazamiento (o Σnum si no hay den)."""
    ctes: str
    num: str
    den: Optional[str] = None
    factor: float = 1.0
    desplazamiento: float = 0.0
    aditivo: bool = False
    candidatas: tuple = ()
    peso: str = "denominador"   # qué representa el peso de cada fila en la interfaz
    acotar_cero: bool = False   # el total publicado es GREATEST(Σ, 0) (brecha de meta)
    nota: str = ""
    extra: Dict[str, str] = field(default_factory=dict)


_EVAL_OK = "TRUE"

REGISTRO: Dict[str, Desglose] = {
    "KPI-01": Desglose(_FIN, num="SUM(monto_pagado)", den="COUNT(DISTINCT id_estudiante)",
                      candidatas=("programa_origen", "mes", "programa", "escuela", "tipo", "concepto"),
                      peso="estudiantes con registro financiero"),
    "KPI-02": Desglose(_RENT, num="SUM(ejec) FILTER (WHERE es_ultimo)",
                      den="SUM(meta) FILTER (WHERE es_ultimo AND gran = 'MENSUAL')", factor=100.0,
                      candidatas=("categoria",), peso="meta del último mes cerrado (Bs)"),
    "KPI-03": Desglose(_RENT, num="SUM(ejec) FILTER (WHERE cerrado)",
                      den="SUM(meta) FILTER (WHERE (gran = 'MENSUAL' AND cerrado) OR gran = 'ANUAL')", factor=100.0,
                      candidatas=("mes", "categoria"), peso="meta a la fecha (Bs)"),
    "KPI-04": Desglose(_FIN, num="COUNT(DISTINCT id_estudiante) FILTER (WHERE en_mora)", aditivo=True,
                      candidatas=("programa_origen", "programa", "escuela", "tipo", "mes"),
                      peso="estudiantes en mora"),
    "KPI-05": Desglose(_FIN, num="COUNT(DISTINCT id_estudiante) FILTER (WHERE en_mora)",
                      den="COUNT(DISTINCT id_estudiante) FILTER (WHERE con_cartera)", factor=100.0,
                      candidatas=("programa_origen", "programa", "escuela", "tipo", "mes"),
                      peso="estudiantes con cartera"),
    "KPI-06": Desglose(_MKT, num="SUM(inscritos_captacion)", den="SUM(leads_captacion)", factor=100.0,
                      candidatas=("mes", "programa", "escuela", "tipo"), peso="interesados (leads)"),
    "KPI-07": Desglose(_ACA, num="SUM(nota_final) FILTER (WHERE {f})", den="COUNT(nota_final) FILTER (WHERE {f})",
                      candidatas=("mes", "modulo", "programa_origen", "fuente", "escuela"), peso="calificaciones",
                      extra={"f": "nota_final BETWEEN 0 AND 100 AND COALESCE(resultado_ef, '') NOT IN "
                                  "('INASISTENCIA', 'EXIMIDO', 'SIN_NOTA')"}),
    "KPI-08": Desglose(_ACA, num="COUNT(*) FILTER (WHERE resultado_ef = 'APROBADO')",
                      den="COUNT(*) FILTER (WHERE resultado_ef IN ('APROBADO', 'REPROBADO', 'INASISTENCIA'))",
                      factor=100.0, candidatas=("mes", "modulo", "programa_origen", "fuente", "escuela"),
                      peso="calificaciones con resultado"),
    "KPI-09": Desglose(_RIESGO, num="COUNT(*) FILTER (WHERE regla_a_academico = 1)", aditivo=True,
                      candidatas=("programa", "programa_origen", "prioridad"), peso="estudiantes en riesgo"),
    "KPI-10": Desglose(_ACA, num="SUM(nivel_confianza_ia)", den="COUNT(nivel_confianza_ia)", factor=100.0,
                      candidatas=("mes", "modulo", "fuente", "programa_origen"), peso="registros con confianza"),
    "KPI-11": Desglose(_ACA, num="COUNT(*) FILTER (WHERE nivel_confianza_ia >= 0.85)",
                      den="COUNT(nivel_confianza_ia)", factor=100.0,
                      candidatas=("mes", "modulo", "fuente", "programa_origen"), peso="registros con confianza"),
    "KPI-12": Desglose(_RENT_YOY, num="SUM(actual)", den="SUM(previo)", factor=100.0, desplazamiento=-100.0,
                      candidatas=("mes", "categoria"), peso="ingreso de la gestión anterior (Bs)"),
    "KPI-13": Desglose(_RENT, num="SUM(ejec)", den="SUM(meta) FILTER (WHERE gran IN ('MENSUAL', 'ANUAL'))",
                      factor=100.0, candidatas=("mes", "categoria"), peso="meta anual (Bs)"),
    "KPI-14": Desglose(_RENT, num="SUM(meta) FILTER (WHERE gran IN ('MENSUAL', 'ANUAL')) - SUM(ejec)", aditivo=True,
                      candidatas=("mes", "categoria"), peso="brecha (Bs)", acotar_cero=True,
                      nota="La brecha total se acota a 0 cuando la meta ya se superó; por fila puede ser negativa."),
    "KPI-15": Desglose(_FIN, num="SUM(monto_deuda) FILTER (WHERE en_mora)",
                      den="SUM(monto_deuda) FILTER (WHERE con_cartera)", factor=100.0,
                      candidatas=("programa_origen", "programa", "escuela", "tipo", "mes", "concepto"),
                      peso="deuda de la cartera (Bs)"),
    "KPI-16": Desglose(_ACA, num="COUNT(DISTINCT u) FILTER (WHERE es_desertor)", den="COUNT(DISTINCT u)",
                      factor=100.0, candidatas=("programa_origen", "modulo", "mes"), peso="estudiantes"),
    "KPI-17": Desglose(_RIESGO, num="COUNT(*) FILTER (WHERE k_reglas >= 2)", aditivo=True,
                      candidatas=("programa", "programa_origen", "prioridad"), peso="estudiantes críticos"),
    "KPI-19": Desglose(_EVAL, num="SUM(pct) FILTER (WHERE tipo_pregunta = 'DOCENTE')",
                      den="COUNT(*) FILTER (WHERE tipo_pregunta = 'DOCENTE')",
                      candidatas=("mes", "modulo", "pregunta", "escuela"), peso="respuestas"),
    "KPI-20": Desglose(_EVAL, num="SUM(pct) FILTER (WHERE tipo_pregunta = 'INSTITUCIONAL')",
                      den="COUNT(*) FILTER (WHERE tipo_pregunta = 'INSTITUCIONAL')",
                      candidatas=("mes", "modulo", "pregunta", "escuela"), peso="respuestas"),
    "KPI-21": Desglose(_ACA, num="COUNT(DISTINCT u)", aditivo=True,
                      candidatas=("programa_origen", "modulo", "mes", "fuente"), peso="estudiantes"),
    "KPI-22": Desglose(_TECHO, num="SUM(n_inscritos)", aditivo=True,
                      candidatas=("institucion", "programa", "mes"), peso="inscritos en convenio"),
    "KPI-23": Desglose(_PLAN, num="COUNT(*) FILTER (WHERE iniciado)", den="COUNT(*) FILTER (WHERE planificado)",
                      factor=100.0, candidatas=("escuela", "tipo", "mes"), peso="programas planificados"),
}

# KPI sin desglose y su motivo (el front muestra EstadoVacio con este texto).
SIN_DESGLOSE: Dict[str, str] = {
    "KPI-18": "Los pendientes de revisión se fechan leyendo el texto de cada documento; no tienen programa, mes ni "
              "escuela asociados, así que no se pueden repartir sin inventar la asignación.",
}

# Dimensiones validadas por B0 sobre la copia (cobertura ≥ 80 % y reconciliación en todas las gestiones con dato).
# Las genera scripts/v11_perfil_datos.py --desglose; se fijan aquí para que el contrato no dependa de una medición
# en caliente. El orden es el que muestra el selector.
DIMENSIONES_VALIDAS: Dict[str, List[str]] = {
    "KPI-01": ["programa_origen"],  # Parcial
    "KPI-02": ["categoria"],  # Parcial
    "KPI-03": ["mes", "categoria"],  # Parcial
    "KPI-04": ["programa_origen"],  # Parcial
    "KPI-05": ["programa_origen"],  # Parcial
    "KPI-06": ["mes", "programa", "escuela", "tipo"],  # Construir
    "KPI-07": ["mes", "modulo", "programa_origen"],  # Construir
    "KPI-08": ["mes", "modulo", "programa_origen"],  # Construir
    "KPI-09": ["programa", "programa_origen", "prioridad"],  # Construir
    "KPI-10": ["mes", "modulo", "programa_origen"],  # Construir
    "KPI-11": ["mes", "modulo", "programa_origen"],  # Construir
    "KPI-12": ["mes", "categoria"],  # Parcial
    "KPI-13": ["mes", "categoria"],  # Parcial
    "KPI-14": ["mes", "categoria"],  # Parcial
    "KPI-15": ["programa_origen", "programa", "escuela", "tipo", "mes"],  # Construir
    "KPI-16": ["programa_origen"],  # Parcial
    "KPI-17": ["programa", "programa_origen", "prioridad"],  # Construir
    "KPI-19": ["mes", "modulo", "pregunta"],  # Construir
    "KPI-20": ["mes", "modulo", "pregunta"],  # Construir
    "KPI-21": ["programa_origen"],  # Parcial
    "KPI-22": ["institucion", "programa"],  # Parcial
    "KPI-23": ["escuela", "tipo", "mes"],  # Construir
}


def dimensiones(codigo: str) -> List[str]:
    """Dimensiones ofrecidas para un KPI (vacío si no tiene desglose)."""
    return list(DIMENSIONES_VALIDAS.get(codigo, []))


def _sql(spec: Desglose, dim: Optional[str]) -> str:
    num = spec.num.format(**spec.extra)
    den = spec.den.format(**spec.extra) if spec.den else "NULL"
    etiqueta = f"{dim}::text" if dim else "NULL::text"
    grupo = "GROUP BY 1" if dim else ""
    return (f"WITH {spec.ctes.strip()} SELECT {etiqueta} AS etiqueta, ({num})::float AS num, ({den})::float AS den, "
            f"COUNT(DISTINCT u) AS n FROM base {grupo}")


def _valor(spec: Desglose, num: Optional[float], den: Optional[float]) -> Optional[float]:
    if spec.den is None:
        return None if num is None else float(num)
    if not den:
        return None
    return spec.factor * float(num or 0) / float(den) + spec.desplazamiento


def _etiqueta(dim: str, v: Optional[str]) -> str:
    if v is None:
        return SIN_ASIGNAR
    if dim == "mes":
        try:
            return MESES[int(v) - 1]
        except (ValueError, IndexError):
            return str(v)
    return str(v)


def calcular(db: Session, codigo: str, gestion: Optional[int], dim: str, validar: bool = True) -> dict:
    """Desglose de `codigo` por `dim` en la gestión (la vigente si no se pide). Lanza KeyError/ValueError si no aplica."""
    if codigo in SIN_DESGLOSE:
        raise LookupError(SIN_DESGLOSE[codigo])
    spec = REGISTRO.get(codigo)
    if spec is None:
        raise KeyError(codigo)
    permitidas = dimensiones(codigo) if validar else list(spec.candidatas)
    if dim not in permitidas:
        raise ValueError(dim)

    g = cmi_valores.gestion_vigente(db, gestion)
    total = cmi_valores.valores(db, g).get(codigo) if g is not None else None
    base = {
        "codigo": codigo, "gestion": g, "dimension": dim, "dimension_nombre": NOMBRES_DIMENSION.get(dim, dim),
        "dimensiones": permitidas, "aditivo": spec.aditivo, "peso": spec.peso, "nota": spec.nota or None,
        "total": cmi_valores.redondear(total, 4),
    }
    if total is None:
        return {**base, "filas": [], "total_recalculado": None, "reconcilia": None, "cobertura_pct": None,
                "motivo": "El indicador no tiene valor en esta gestión; no hay nada que desglosar."}

    params = {"g": g}
    filas_sql = db.execute(text(_sql(spec, dim)), params).mappings().all()

    filas = []
    for r in filas_sql:
        num, den, n = r["num"], r["den"], int(r["n"] or 0)
        valor = _valor(spec, num, den)
        if spec.aditivo and (num is None or num == 0) and n == 0:
            continue
        if not spec.aditivo and not den and not num:
            continue   # fila sin numerador ni base: no aporta a la tasa
        filas.append({"etiqueta": _etiqueta(dim, r["etiqueta"]), "clave": r["etiqueta"], "valor": valor, "n": n,
                      "numerador": None if num is None else float(num), "denominador": None if den is None else float(den)})

    if spec.aditivo:
        suma = sum(f["valor"] or 0 for f in filas)
        recalculado = max(suma, 0.0) if spec.acotar_cero else suma
        reconcilia = abs(recalculado - total) <= TOLERANCIA_ADITIVO
        for f in filas:
            f["aporte_pct"] = round(100.0 * (f["valor"] or 0) / suma, 2) if suma else None
    else:
        s_num = sum(f["numerador"] or 0 for f in filas)
        s_den = sum(f["denominador"] or 0 for f in filas)
        recalculado = spec.factor * s_num / s_den + spec.desplazamiento if s_den else None
        reconcilia = recalculado is not None and abs(recalculado - total) <= TOLERANCIA_TASA
        for f in filas:
            f["aporte_pct"] = round(100.0 * (f["denominador"] or 0) / s_den, 2) if s_den else None

    sin_asignar = sum(f["aporte_pct"] or 0 for f in filas if f["clave"] is None)
    if dim == "mes":
        filas.sort(key=lambda f: (f["clave"] is None, int(f["clave"]) if f["clave"] is not None else 99))
    else:
        filas.sort(key=lambda f: (f["clave"] is None, -(f["aporte_pct"] or 0)))
    for f in filas:
        f["valor"] = cmi_valores.redondear(f["valor"], 4)
        f.pop("clave", None)

    return {**base, "filas": filas, "total_recalculado": cmi_valores.redondear(recalculado, 4),
            "reconcilia": bool(reconcilia), "cobertura_pct": round(100.0 - sin_asignar, 2) if filas else None, "motivo": None}
