"""V1.1-B6: facetas de filtros de las áreas bajo /api/v1/areas/facetas (solo lectura, SQL parametrizado).

Cada faceta sale de la misma base y de las mismas expresiones que usan los endpoints del área:
* financiera: `_BASE_FIN` (fact_situacion_financiera), la base de /cobranza.
* académica: FROM de fact_rendimiento_academico con `_PROG` (programa) y `_tipo` (tipo), la base de /inscritos.
Así, usar cualquier valor devuelto como filtro produce al menos una fila.
"""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import get_current_user
from services import cache_consultas
from services.areas_academica_service import _PROG
from services.areas_financiera_service import _BASE_FIN
from services.cmi_desglose import _ESC, _tipo

router = APIRouter(prefix="/api/v1/areas", tags=["Áreas: facetas"])

TTL_SEG = 60
TOP_PROGRAMAS = 200
FACETAS = ("gestion", "mes", "escuela", "tipo", "programa")
ROLES_POR_AMBITO = {
    "financiera": ["ADMIN", "ANALISTA_FINANCIERO", "DIRECTOR_ACADEMICO"],
    "academica": ["ADMIN", "DIRECTOR_ACADEMICO", "ANALISTA_MARKETING"],
}
MOTIVO_MODALIDAD = "La modalidad no existe en ninguna tabla del DW (fact_* ni dim_*); no hay valores que ofrecer."

_ACA_FROM = (
    "FROM public.fact_rendimiento_academico ra "
    "JOIN public.dim_tiempo dt ON dt.id_tiempo = ra.id_tiempo "
    "LEFT JOIN public.dim_estudiante de ON de.id_estudiante = ra.id_estudiante "
    f"LEFT JOIN {_ESC} e ON e.id_modulo = ra.id_modulo"
)
_ACA_EXPR = {
    "gestion": "dt.gestion",
    "mes": "dt.mes",
    "escuela": "e.escuela",
    "tipo": _tipo("e.tipo_programa"),
    "programa": _PROG,
}


def _faceta(db: Session, ambito: str, faceta: str) -> list:
    if ambito == "financiera":
        sql = f"{_BASE_FIN} SELECT {faceta} AS v, count(*) AS n FROM base WHERE {faceta} IS NOT NULL GROUP BY 1"
    else:
        expr = _ACA_EXPR[faceta]
        sql = f"SELECT {expr} AS v, count(*) AS n {_ACA_FROM} WHERE {expr} IS NOT NULL GROUP BY 1"
    if faceta in ("gestion", "mes"):
        sql += " ORDER BY 1"
    elif faceta == "programa":
        sql += f" ORDER BY 2 DESC, 1 LIMIT {TOP_PROGRAMAS}"
    else:
        sql += " ORDER BY 2 DESC, 1"
    return [{"valor": r[0], "n": int(r[1])} for r in db.execute(text(sql)).all()]


def _calcular(db: Session, ambito: str) -> dict:
    facetas = {f: _faceta(db, ambito, f) for f in FACETAS}
    facetas["modalidad"] = []
    return {"ambito": ambito, "facetas": facetas, "no_aplicables": {"modalidad": MOTIVO_MODALIDAD}}


@router.get("/facetas", summary="Valores disponibles y número de filas por filtro de un ámbito (financiera o académica)")
def get_facetas(ambito: Literal["financiera", "academica"] = Query(...), db: Session = Depends(get_db),
                u=Depends(get_current_user)):
    if u.role not in ROLES_POR_AMBITO[ambito]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No tiene permisos suficientes.")
    return cache_consultas.obtener(("areas_facetas", ambito), TTL_SEG, lambda: _calcular(db, ambito))
