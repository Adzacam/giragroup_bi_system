"""
backend/routers/glosario.py
---------------------------
V1.1-B3: GET /api/v1/glosario?seccion= — glosario por sección del CMI.

Los términos de KPI salen de `bi.ref_kpi` (nombre, descripción, unidad, sentido) más el texto explicativo de
`services/cmi_metadatos.py` (fórmula, fuente, cómo leerlo). Cada perspectiva incluye su objetivo y pregunta estratégica
desde `bi.ref_perspectiva`. Solo se devuelven los KPI de las perspectivas visibles para el rol (PoLP, HU-12).
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import require_roles
from models.user import User
from routers.cmi import VISIBILIDAD
from services import cache_consultas, cmi_metadatos

router = APIRouter(prefix="/api/v1/glosario", tags=["Glosario"])

UNIDADES = {"PCT": "porcentaje", "BS": "bolivianos", "CANT": "cantidad", "PTS": "puntos"}
SENTIDOS = {"MAX": "Más es mejor", "MIN": "Menos es mejor"}


def _termino_kpi(k: dict) -> dict:
    m = cmi_metadatos.meta(k["codigo"])
    return {
        "codigo": k["codigo"], "termino": k["nombre"], "definicion": k["descripcion"],
        "formula": m["formula"], "fuente": m["fuente"], "como_leerlo": m["como_leerlo"],
        "unidad": UNIDADES.get(k["unidad"], k["unidad"]), "sentido": SENTIDOS.get(k["sentido"], k["sentido"]),
        "perspectiva": k["perspectiva"], "corte_mes_cerrado": m["corte_mes_cerrado"],
    }


def _seccion_texto(clave: str) -> dict:
    s = cmi_metadatos.SECCIONES[clave]
    return {"seccion": clave, "titulo": s["titulo"], "intro": s["intro"],
            "terminos": [{"termino": t, "definicion": d} for t, d in s["terminos"]], "kpis": []}


def _glosario(db: Session, seccion: str, permitidas: list) -> dict:
    kpis = [dict(r) for r in db.execute(text("""
        SELECT codigo, perspectiva, nombre, descripcion, unidad, sentido, orden
        FROM bi.ref_kpi WHERE activo AND perspectiva = ANY(:p) ORDER BY orden"""), {"p": permitidas}).mappings()]
    if seccion in cmi_metadatos.PERSPECTIVAS:
        if seccion not in permitidas:
            raise HTTPException(403, "No tienes acceso a esta perspectiva.")
        p = db.execute(text("SELECT nombre, objetivo, pregunta FROM bi.ref_perspectiva WHERE codigo = :c"),
                       {"c": seccion}).mappings().first()
        if p is None:
            raise HTTPException(404, "Perspectiva no encontrada.")
        return {"seccion": seccion, "titulo": f"Perspectiva {p['nombre']}", "intro": p["objetivo"],
                "objetivo": p["objetivo"], "pregunta": p["pregunta"], "terminos": [],
                "kpis": [_termino_kpi(k) for k in kpis if k["perspectiva"] == seccion]}
    if seccion == "kpis":
        return {"seccion": "kpis", "titulo": "Indicadores del Cuadro de Mando", "intro": None, "terminos": [],
                "kpis": [_termino_kpi(k) for k in kpis]}
    if seccion in cmi_metadatos.SECCIONES:
        return _seccion_texto(seccion)
    raise HTTPException(404, "Sección de glosario no encontrada.")


@router.get("", summary="Glosario por sección (general, perspectivas, kpis, desglose, proyecciones, configuración)")
def get_glosario(
    seccion: Optional[str] = Query(None, max_length=40),
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(list(VISIBILIDAD))),
):
    permitidas = sorted(VISIBILIDAD[user.role])
    if seccion is None:
        disponibles = list(cmi_metadatos.SECCIONES) + ["kpis"] + \
            [p for p in cmi_metadatos.PERSPECTIVAS if p in permitidas]
        return {"secciones": disponibles}
    return cache_consultas.obtener(("glosario", seccion, tuple(permitidas)), 300,
                                   lambda: _glosario(db, seccion, permitidas))
