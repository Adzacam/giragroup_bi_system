"""V1.1-B5: consultas del área Académica (inscritos, perfil, docentes, programas). Solo lectura, SQL parametrizado.

Unidad de conteo de `inscritos`: «registro» = una fila de fact_rendimiento_academico (un estudiante en un módulo/periodo).
Cada bloque informa además los estudiantes distintos. Σ estados = registros del bloque (los nulos van a «Sin dato»).
«Programa» académico = dim_estudiante.programa_origen (dim_modulo.programa solo cruza ~2 %).
"""
import re
from typing import Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from services.cmi_desglose import _ESC, _tipo

K_MIN = 5
SIN_DOCENTE = "Sin docente asignado"
FILTROS = ("gestion", "mes", "escuela", "tipo", "programa", "modalidad")

# Bandas de diagnóstico de % de satisfacción (límite inferior inclusivo, de mayor a menor)
BANDAS_DIAGNOSTICO = (
    (85.0, "Fortaleza", "Satisfacción igual o superior a 85 %"),
    (70.0, "Adecuado", "Satisfacción desde 70 % y menor a 85 %"),
    (0.0, "Por mejorar", "Satisfacción menor a 70 %"),
)

_PROG = "NULLIF(btrim(de.programa_origen), '')"
_TIPO = _tipo("e.tipo_programa")
_PREG = r"btrim(regexp_replace(ev.pregunta_bloque, '^[A-Z]\s+(?=[0-9])', ''))"
_VALIDA = "ev.puntuacion IS NOT NULL AND ev.escala_max > 0 AND ev.puntuacion >= 1 AND ev.puntuacion <= ev.escala_max"
_TIPOS_PREGUNTA = ("DOCENTE", "INSTITUCIONAL", "NPS")

_PERFIL_DIMS = {  # dimensión -> (columna de origen, expresión sobre d)
    "genero": ("genero", "NULLIF(btrim(d.genero), '')"),
    "rango_etario": ("edad", "CASE WHEN d.edad IS NULL THEN NULL WHEN d.edad < 18 THEN '< 18' WHEN d.edad < 25 THEN '18-24' "
                             "WHEN d.edad < 35 THEN '25-34' WHEN d.edad < 45 THEN '35-44' WHEN d.edad < 55 THEN '45-54' ELSE '55+' END"),
    "ciudad": ("ciudad", "NULLIF(btrim(d.ciudad), '')"),
    "nivel_academico": ("nivel_academico", "NULLIF(btrim(d.nivel_academico), '')"),
    "ocupacion": ("ocupacion", "NULLIF(btrim(d.ocupacion), '')"),
}


def _f(v):
    return None if v is None else float(v)


def _pct(num, den, nd=1):
    return round(100.0 * float(num) / float(den), nd) if den else None


def diagnostico(pct: Optional[float]) -> Optional[str]:
    if pct is None:
        return None
    for minimo, nombre, _ in BANDAS_DIAGNOSTICO:
        if pct >= minimo:
            return nombre
    return BANDAS_DIAGNOSTICO[-1][1]


def _norm(f: dict) -> dict:
    out = {}
    for k in FILTROS:
        v = f.get(k)
        if isinstance(v, str):
            v = v.strip() or None
        if v is not None:
            out[k] = v
    return out


def _construir(f: dict, ctx: str):
    """ctx: 'rend' (rendimiento), 'eval' (evaluación docente), 'costo' (ingreso por módulo).
    Devuelve (condiciones, params, aplicados, no_aplicables, usa_tiempo, usa_est, usa_esc)."""
    f = _norm(f)
    cond, par, ap, na = [], {}, {}, []
    usa = {"t": False, "de": False, "e": False}
    if "modalidad" in f:
        na.append({"filtro": "modalidad", "motivo": "La fuente no registra modalidad en ninguna tabla del DW."})
    soporta_t = ctx in ("rend", "eval")
    for k in ("gestion", "mes"):
        if k in f:
            if soporta_t:
                cond.append(f"dt.{k} = :{k}")
                par[k] = int(f[k])
                ap[k] = int(f[k])
                usa["t"] = True
            else:
                na.append({"filtro": k, "motivo": "fact_costo_programa no tiene fecha; no puede filtrarse por " + k + "."})
    if "programa" in f:
        if ctx == "costo":
            na.append({"filtro": "programa", "motivo": "El ingreso se agrupa por módulo; dim_modulo.programa solo cruza ~2 %."})
        else:
            cond.append(f"upper({_PROG}) = upper(:programa)")
            par["programa"] = f["programa"]
            ap["programa"] = f["programa"]
            usa["de"] = True
    if "escuela" in f:
        cond.append("upper(e.escuela) = upper(:escuela)")
        par["escuela"] = f["escuela"]
        ap["escuela"] = f["escuela"]
        usa["e"] = True
    if "tipo" in f:
        cond.append(f"upper({_TIPO}) = upper(:tipo)")
        par["tipo"] = f["tipo"]
        ap["tipo"] = f["tipo"]
        usa["e"] = True
    if "escuela" in f or "tipo" in f:
        na.append({"filtro": "cobertura", "motivo": "La escuela/tipo solo cruza con ~3 % de las filas por id_modulo; el resultado cubre ese subconjunto."})
    return cond, par, ap, na, usa


def _where(cond):
    return (" WHERE " + " AND ".join(cond)) if cond else ""


def _base_rend(f, extra_esc=False):
    cond, par, ap, na, usa = _construir(f, "rend")
    sql = ("SELECT ra.id_hecho_aca AS reg, ra.id_estudiante AS u, dt.gestion, " 
           f"COALESCE({_PROG}, 'Sin programa') AS programa, COALESCE(e.escuela, 'Sin escuela') AS escuela, "
           "COALESCE(NULLIF(btrim(ra.estado_academico), ''), 'Sin dato') AS academico, "
           "COALESCE(NULLIF(btrim(ra.estado_arca), ''), 'Sin dato') AS arca, "
           "COALESCE(NULLIF(btrim(ra.estado_tutoria), ''), 'Sin dato') AS tutoria, "
           "COALESCE(NULLIF(upper(btrim(ra.resultado)), ''), 'SIN DATO') AS resultado "
           "FROM public.fact_rendimiento_academico ra "
           "JOIN public.dim_tiempo dt ON dt.id_tiempo = ra.id_tiempo "
           "LEFT JOIN public.dim_estudiante de ON de.id_estudiante = ra.id_estudiante "
           f"LEFT JOIN {_ESC} e ON e.id_modulo = ra.id_modulo" + _where(cond))
    return sql, par, ap, na


def inscritos(db: Session, f: dict, top_programas: int = 20) -> dict:
    base, par, ap, na = _base_rend(f)
    w = f"WITH b AS ({base}) "
    tot = db.execute(text(w + "SELECT count(*), count(DISTINCT u) FROM b"), par).one()
    registros, estudiantes = int(tot[0]), int(tot[1])
    estados = {}
    for clave, col in (("academico", "academico"), ("arca", "arca"), ("tutoria", "tutoria"), ("resultado", "resultado")):
        rows = db.execute(text(w + f"SELECT {col}, count(*), count(DISTINCT u) FROM b GROUP BY 1 ORDER BY 2 DESC, 1"), par).all()
        estados[clave] = {"base": registros, "unidad": "registros",
                          "filas": [{"etiqueta": r[0], "q": int(r[1]), "pct": _pct(r[1], registros), "estudiantes": int(r[2])} for r in rows]}
    bloques = {}
    for clave, col, lim in (("gestion", "gestion", None), ("programa", "programa", top_programas), ("escuela", "escuela", None)):
        tots = db.execute(text(w + f"SELECT {col}, count(*), count(DISTINCT u) FROM b GROUP BY 1 "
                                   "ORDER BY 3 DESC, 1" + (f" LIMIT {int(lim)}" if lim else "")), par).all()
        est = {}
        for r in db.execute(text(w + f"SELECT {col}, academico, count(*) FROM b GROUP BY 1, 2"), par).all():
            est.setdefault(r[0], []).append((r[1], int(r[2])))
        filas = []
        for r in tots:
            n = int(r[1])
            filas.append({"etiqueta": str(r[0]), "registros": n, "estudiantes": int(r[2]),
                          "estado_academico": [{"etiqueta": e, "q": q, "pct": _pct(q, n)} for e, q in sorted(est.get(r[0], []), key=lambda x: -x[1])]})
        if clave == "gestion":
            filas.sort(key=lambda x: x["etiqueta"])
        bloques[clave] = {"base": registros, "filas": filas}
    return {"unidad": "registro = fila de fact_rendimiento_academico (estudiante en módulo/periodo); Σ estados = registros",
            "programa_definicion": "programa = dim_estudiante.programa_origen (dim_modulo.programa solo cruza ~2 %)",
            "total": {"registros": registros, "estudiantes": estudiantes},
            "estados": estados, "por_gestion": bloques["gestion"], "por_programa": bloques["programa"], "por_escuela": bloques["escuela"],
            "filtros_aplicados": ap, "filtros_no_aplicables": na}


def perfil(db: Session, f: dict) -> dict:
    base, par, ap, na = _base_rend(f)
    w = f"WITH b AS ({base}), s AS (SELECT DISTINCT u FROM b) "
    n_est = int(db.execute(text(w + "SELECT count(*) FROM s"), par).scalar())
    dims = {}
    for clave, (col, expr) in _PERFIL_DIMS.items():
        rows = db.execute(text(w + f"SELECT {expr} AS v, count(*) FROM public.dim_estudiante d JOIN s ON s.u = d.id_estudiante "
                                   "GROUP BY 1 ORDER BY 2 DESC, 1"), par).all()
        con_dato = sum(int(r[1]) for r in rows if r[0] is not None)
        filas, ocultas = [], 0
        for r in rows:
            if r[0] is None:
                continue
            n = int(r[1])
            if n < K_MIN:
                ocultas += 1
                filas.append({"etiqueta": str(r[0]), "n": None, "valor": f"< {K_MIN}"})
            else:
                filas.append({"etiqueta": str(r[0]), "n": n, "pct": _pct(n, con_dato)})
        d = {"base": n_est, "con_dato": con_dato, "filas": filas, "k_min": K_MIN}
        if con_dato == 0:
            d["motivo"] = f"la fuente no trae {col}; 0 de {n_est} estudiantes con dato"
        dims[clave] = d
    return {"k_min": K_MIN, "estudiantes": n_est, "dimensiones": dims, "filtros_aplicados": ap, "filtros_no_aplicables": na}


def _agg_eval(db, f, tipo_pregunta, docente, group_expr, nombre_cols, extra_join="", limit=None, nombres=False):
    cond, par, ap, na, usa = _construir(f, "eval")
    cond = [_VALIDA] + cond
    if tipo_pregunta:
        cond.append("ev.tipo_pregunta = :tp")
        par["tp"] = tipo_pregunta
    if docente is not None:
        cond.append("ev.id_docente = :doc")
        par["doc"] = docente
    joins = ("JOIN public.dim_tiempo dt ON dt.id_tiempo = ev.id_tiempo " if usa["t"] else "")
    joins += ("LEFT JOIN public.dim_estudiante de ON de.id_estudiante = ev.id_estudiante " if usa["de"] else "")
    joins += (f"LEFT JOIN {_ESC} e ON e.id_modulo = ev.id_modulo " if usa["e"] else "")
    sql = (f"SELECT {group_expr} AS k, sum(ev.puntuacion), sum(ev.escala_max), count(*) FROM public.fact_evaluacion_docente ev "
           f"{joins}{extra_join}{_where(cond)} GROUP BY 1")
    return sql, par, ap, na


def _fila_eval(sp, sm, n):
    pct = round(100.0 * float(sp) / float(sm), 2) if sm else None
    return {"pct_satisfaccion": pct, "promedio": round(float(sp) / n, 2) if n else None, "n": int(n),
            "suma_puntuacion": float(sp), "suma_escala_max": float(sm), "diagnostico": diagnostico(pct), "muestra_insuficiente": n < K_MIN}


def docentes(db: Session, f: dict, tipo_pregunta: Optional[str], docente: Optional[int], con_nombres: bool, limit: int = 50) -> dict:
    sql, par, ap, na = _agg_eval(db, f, tipo_pregunta, docente, "ev.id_docente", None)
    if tipo_pregunta:
        ap["tipo_pregunta"] = tipo_pregunta
    if docente is not None:
        ap["docente"] = docente
    tot = db.execute(text(sql.replace("ev.id_docente AS k", "1 AS k")), par).all()
    sp = sum(r[1] for r in tot) if tot else 0
    sm = sum(r[2] for r in tot) if tot else 0
    n = sum(r[3] for r in tot) if tot else 0
    rows = db.execute(text(sql + " ORDER BY 4 DESC, 1 NULLS LAST"), par).all()
    nombres = {}
    ids = [r[0] for r in rows if r[0] is not None]
    if con_nombres and ids:
        nombres = {r[0]: r[1] for r in db.execute(text("SELECT id_docente, nombre_completo FROM public.dim_docente WHERE id_docente = ANY(:ids)"), {"ids": ids})}
    por_docente = []
    for r in rows:
        etq = SIN_DOCENTE if r[0] is None else (nombres.get(r[0]) or f"Docente #{r[0]}") if con_nombres else f"Docente #{r[0]}"
        por_docente.append({"id_docente": r[0], "docente": etq, **_fila_eval(r[1], r[2], r[3])})
    total_docentes = len(por_docente)
    sql_m, par_m, _, _ = _agg_eval(db, f, tipo_pregunta, docente, "ev.id_modulo", None)
    sql_m = sql_m.replace("SELECT ev.id_modulo AS k,", "SELECT ev.id_modulo AS k,")
    rows_m = db.execute(text(sql_m + " ORDER BY 4 DESC, 1 NULLS LAST LIMIT :lim"), {**par_m, "lim": limit}).all()
    nm = {r[0]: r[1] for r in db.execute(text("SELECT id_modulo, nombre_modulo FROM public.dim_modulo WHERE id_modulo = ANY(:ids)"),
                                          {"ids": [r[0] for r in rows_m if r[0] is not None] or [-1]})}
    por_modulo = [{"id_modulo": r[0], "modulo": (nm.get(r[0]) or (f"Módulo #{r[0]}" if r[0] is not None else "Sin módulo")), **_fila_eval(r[1], r[2], r[3])} for r in rows_m]
    sql_p, par_p, _, _ = _agg_eval(db, f, tipo_pregunta, docente, _PREG, None)
    rows_p = db.execute(text(sql_p + " ORDER BY 1"), par_p).all()
    por_pregunta = [{"pregunta": r[0], **_fila_eval(r[1], r[2], r[3])} for r in rows_p]
    return {"total": _fila_eval(sp, sm, n), "bandas": [{"desde": b[0], "diagnostico": b[1], "descripcion": b[2]} for b in BANDAS_DIAGNOSTICO],
            "criterio_validez": "puntuacion no nula, escala_max > 0 y 1 <= puntuacion <= escala_max (igual que KPI-19/20)",
            "formula": "% satisfacción = 100 x Σ puntuacion / Σ escala_max; promedio = Σ puntuacion / n",
            "por_docente": por_docente[:limit], "total_docentes": total_docentes, "por_modulo": por_modulo, "por_pregunta": por_pregunta,
            "filtros_aplicados": ap, "filtros_no_aplicables": na}


_RE_CORREO = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_RE_CI = re.compile(r"(?<![\w])\d{6,9}\s?-?\s?[1-9][A-Za-z](?![\w])")
_RE_TEL = re.compile(r"(?<!\d)(?:\+?591[\s-]?)?\d{7,8}(?!\d)")
_RE_NUM = re.compile(r"(?<!\d)\d{6,10}(?!\d)")


def enmascarar(txt: str) -> str:
    txt = _RE_CORREO.sub("[correo]", txt)
    txt = _RE_CI.sub("[ci]", txt)
    txt = _RE_TEL.sub("[telefono]", txt)
    return _RE_NUM.sub("[ci]", txt)


def comentarios(db: Session, f: dict, tipo_pregunta: Optional[str], docente: Optional[int], limit: int, offset: int) -> dict:
    cond, par, ap, na, usa = _construir(f, "eval")
    cond = ["ev.comentario IS NOT NULL", "btrim(ev.comentario) <> ''"] + cond
    if tipo_pregunta:
        cond.append("ev.tipo_pregunta = :tp")
        par["tp"] = tipo_pregunta
        ap["tipo_pregunta"] = tipo_pregunta
    if docente is not None:
        cond.append("ev.id_docente = :doc")
        par["doc"] = docente
        ap["docente"] = docente
    joins = "LEFT JOIN public.dim_tiempo dt ON dt.id_tiempo = ev.id_tiempo "
    joins += ("LEFT JOIN public.dim_estudiante de ON de.id_estudiante = ev.id_estudiante " if usa["de"] else "")
    joins += (f"LEFT JOIN {_ESC} e ON e.id_modulo = ev.id_modulo " if usa["e"] else "")
    frm = f"FROM public.fact_evaluacion_docente ev {joins}LEFT JOIN public.dim_modulo m ON m.id_modulo = ev.id_modulo {_where(cond)}"
    total = int(db.execute(text("SELECT count(*) " + frm), par).scalar())
    rows = db.execute(text(f"SELECT ev.id_hecho_eval, ev.id_docente, m.nombre_modulo, dt.gestion, dt.mes, {_PREG}, ev.comentario "
                           + frm + " ORDER BY ev.id_hecho_eval LIMIT :lim OFFSET :off"), {**par, "lim": limit, "off": offset}).all()
    filas = [{"id_comentario": r[0], "id_docente": r[1], "modulo": r[2], "gestion": r[3], "mes": r[4], "pregunta": r[5],
              "comentario": enmascarar(r[6])} for r in rows]
    return {"total": total, "limit": limit, "offset": offset, "enmascarado": "correo, teléfono (7-8 dígitos) y CI",
            "filas": filas, "filtros_aplicados": ap, "filtros_no_aplicables": na}


def programas(db: Session, f: dict, top: int) -> dict:
    base, par, ap, na = _base_rend(f)
    ins = db.execute(text(f"WITH b AS ({base}) SELECT programa, count(DISTINCT u) FROM b WHERE programa <> 'Sin programa' "
                          "GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT :top"), {**par, "top": top}).all()
    cond, pc, _, na_c, usa = _construir(f, "costo")
    joins = f"LEFT JOIN {_ESC} e ON e.id_modulo = fc.id_modulo " if usa["e"] else ""
    ing = db.execute(text("SELECT m.nombre_modulo, max(m.programa), sum(fc.ingreso) FROM public.fact_costo_programa fc "
                          "JOIN public.dim_modulo m ON m.id_modulo = fc.id_modulo " + joins + _where(cond + ["fc.ingreso IS NOT NULL"])
                          + " GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT :top"), {**pc, "top": top}).all()
    na = na + [x for x in na_c if x not in na]
    return {"por_inscritos": {"definicion": "estudiantes distintos por dim_estudiante.programa_origen (fact_rendimiento_academico)",
                              "filas": [{"programa": r[0], "inscritos": int(r[1])} for r in ins]},
            "por_ingreso": {"definicion": "Σ fact_costo_programa.ingreso por dim_modulo.nombre_modulo (sin dimensión de tiempo)",
                            "filas": [{"modulo": r[0], "programa": r[1], "ingreso": _f(r[2])} for r in ing]},
            "top": top, "filtros_aplicados": ap, "filtros_no_aplicables": na}
