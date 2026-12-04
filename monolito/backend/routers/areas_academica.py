"""V1.1-B5: router del área Académica bajo /api/v1/areas/academica/ (inscritos, perfil, docentes, programas)."""
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import require_roles
from services import areas_academica_service as svc
from services import cache_consultas

router = APIRouter(prefix="/api/v1/areas/academica", tags=["Área Academica"])

TTL = 60
ROLES = ["ADMIN", "DIRECTOR_ACADEMICO", "ANALISTA_MARKETING"]  # perfil: D-E1
ROLES_NOMBRES = ("ADMIN", "DIRECTOR_ACADEMICO")
ROLES_COMENTARIOS = ["ADMIN", "DIRECTOR_ACADEMICO"]  # D-E2
TIPOS_PREGUNTA = "^(DOCENTE|INSTITUCIONAL|NPS)$"


def _filtros(gestion: Optional[int] = Query(None, ge=2000, le=2100), mes: Optional[int] = Query(None, ge=1, le=12),
             escuela: Optional[str] = Query(None, max_length=120), tipo: Optional[str] = Query(None, max_length=60),
             programa: Optional[str] = Query(None, max_length=200), modalidad: Optional[str] = Query(None, max_length=60)) -> dict:
    return {"gestion": gestion, "mes": mes, "escuela": escuela, "tipo": tipo, "programa": programa, "modalidad": modalidad}


def _clave(nombre, f, *extra):
    return (nombre, *(f.get(k) for k in svc.FILTROS), *extra)


@router.get("/inscritos", summary="Inscritos por gestión, programa y escuela con estados académico/ARCA/tutoría")
def inscritos(f: dict = Depends(_filtros), top: int = Query(20, ge=1, le=50), db: Session = Depends(get_db),
              _u=Depends(require_roles(ROLES))):
    return cache_consultas.obtener(_clave("ac_inscritos", f, top), TTL, lambda: svc.inscritos(db, f, top))


@router.get("/perfil", summary="Perfil demográfico agregado (k >= 5)")
def perfil(f: dict = Depends(_filtros), db: Session = Depends(get_db), _u=Depends(require_roles(ROLES))):
    return cache_consultas.obtener(_clave("ac_perfil", f), TTL, lambda: svc.perfil(db, f))


@router.get("/docentes", summary="Evaluación docente: % satisfacción por docente, módulo y pregunta")
def docentes(f: dict = Depends(_filtros), tipo_pregunta: Optional[str] = Query(None, pattern=TIPOS_PREGUNTA),
             docente: Optional[int] = Query(None, ge=1), limit: int = Query(50, ge=1, le=200), db: Session = Depends(get_db),
             u=Depends(require_roles(ROLES))):
    nombres = u.role in ROLES_NOMBRES
    return cache_consultas.obtener(_clave("ac_docentes", f, tipo_pregunta, docente, limit, nombres), TTL,
                                   lambda: svc.docentes(db, f, tipo_pregunta, docente, nombres, limit))


@router.get("/docentes/comentarios", summary="Comentarios abiertos de evaluación docente (enmascarados, paginados)")
def docentes_comentarios(f: dict = Depends(_filtros), tipo_pregunta: Optional[str] = Query(None, pattern=TIPOS_PREGUNTA),
                         docente: Optional[int] = Query(None, ge=1), limit: int = Query(50, ge=1, le=100),
                         offset: int = Query(0, ge=0), db: Session = Depends(get_db), _u=Depends(require_roles(ROLES_COMENTARIOS))):
    return cache_consultas.obtener(_clave("ac_comentarios", f, tipo_pregunta, docente, limit, offset), TTL,
                                   lambda: svc.comentarios(db, f, tipo_pregunta, docente, limit, offset))


@router.get("/programas", summary="Top N programas por inscritos y por ingreso")
def programas(f: dict = Depends(_filtros), top: int = Query(10, ge=1, le=50), db: Session = Depends(get_db),
              _u=Depends(require_roles(ROLES))):
    return cache_consultas.obtener(_clave("ac_programas", f, top), TTL, lambda: svc.programas(db, f, top))
