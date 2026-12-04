"""V1.1-B4: router del área Financiera bajo /api/v1/areas/financiera/ (solo lectura, agregados sin PII)."""
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import require_roles
from models.user import User
from services import areas_financiera_service as svc
from services import cache_consultas

router = APIRouter(prefix="/api/v1/areas/financiera", tags=["Área Financiera"])

TTL_SEG = 60
ROLES = ["ADMIN", "ANALISTA_FINANCIERO", "DIRECTOR_ACADEMICO"]
ROLES_RENTABILIDAD = ["ANALISTA_FINANCIERO", "ADMIN"]   # D-D1: el margen por programa es información restringida


def _filtros(gestion, mes, escuela, tipo, programa) -> dict:
    return {"gestion": gestion, "mes": mes, "escuela": escuela or None, "tipo": tipo or None,
            "programa": programa or None}


def _clave(nombre, f: dict, *extra) -> tuple:
    return (f"areas_fin_{nombre}", f["gestion"], f["mes"], f["escuela"], f["tipo"], f["programa"], *extra)


@router.get("/resumen", summary="Ejecutado vs. meta anual y mensual, % de avance y Δ interanual")
def get_resumen(gestion: Optional[int] = Query(None), mes: Optional[int] = Query(None, ge=1, le=12),
                escuela: Optional[str] = Query(None), tipo: Optional[str] = Query(None),
                programa: Optional[str] = Query(None), db: Session = Depends(get_db),
                _u: User = Depends(require_roles(ROLES))):
    f = _filtros(gestion, mes, escuela, tipo, programa)
    return cache_consultas.obtener(_clave("resumen", f), TTL_SEG, lambda: svc.resumen(db, f))


@router.get("/cobranza", summary="Cobrado y deuda por mes, programa, escuela y tipo (facturado sin fuente)")
def get_cobranza(gestion: Optional[int] = Query(None), mes: Optional[int] = Query(None, ge=1, le=12),
                 escuela: Optional[str] = Query(None), tipo: Optional[str] = Query(None),
                 programa: Optional[str] = Query(None), top: int = Query(20, ge=1, le=50),
                 db: Session = Depends(get_db), _u: User = Depends(require_roles(ROLES))):
    f = _filtros(gestion, mes, escuela, tipo, programa)
    return cache_consultas.obtener(_clave("cobranza", f, top), TTL_SEG, lambda: svc.cobranza(db, f, top))


@router.get("/cartera", summary="Cartera por estado, escuela y top de programas con deuda (sin PII)")
def get_cartera(gestion: Optional[int] = Query(None), mes: Optional[int] = Query(None, ge=1, le=12),
                escuela: Optional[str] = Query(None), tipo: Optional[str] = Query(None),
                programa: Optional[str] = Query(None), top: int = Query(10, ge=1, le=50),
                db: Session = Depends(get_db), _u: User = Depends(require_roles(ROLES))):
    f = _filtros(gestion, mes, escuela, tipo, programa)
    return cache_consultas.obtener(_clave("cartera", f, top), TTL_SEG, lambda: svc.cartera(db, f, top))


@router.get("/rentabilidad", summary="Ingreso, egreso real y margen por programa (solo analista financiero y admin)")
def get_rentabilidad(gestion: Optional[int] = Query(None), mes: Optional[int] = Query(None, ge=1, le=12),
                     escuela: Optional[str] = Query(None), tipo: Optional[str] = Query(None),
                     programa: Optional[str] = Query(None), db: Session = Depends(get_db), _u: User = Depends(require_roles(ROLES_RENTABILIDAD))):
    f = _filtros(gestion, mes, escuela, tipo, programa)
    return cache_consultas.obtener(_clave("rentabilidad", f), TTL_SEG, lambda: svc.rentabilidad(db, f))


@router.get("/techos", summary="Inscritos, monto y programas por institución y gestión (techos de convenio)")
def get_techos(gestion: Optional[int] = Query(None), mes: Optional[int] = Query(None, ge=1, le=12),
               escuela: Optional[str] = Query(None), tipo: Optional[str] = Query(None),
               programa: Optional[str] = Query(None), db: Session = Depends(get_db),
               _u: User = Depends(require_roles(ROLES))):
    f = _filtros(gestion, mes, escuela, tipo, programa)
    return cache_consultas.obtener(_clave("techos", f), TTL_SEG, lambda: svc.techos(db, f))
