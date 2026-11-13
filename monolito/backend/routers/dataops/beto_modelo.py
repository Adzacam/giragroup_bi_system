"""F15-6: API del modelo BETO reentrenable. Prefijo /api/v1/dataops/beto/modelo.

Ver y consultar: ADMIN y AUDITOR_CALIDAD (control del paquete dataops). Accionar (POST): solo ADMIN.
Ninguna respuesta lleva texto de ejemplos, nombres ni ids_staging. Cada POST deja 1 fila en log_auditoria_nlp.
"""
import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import require_roles
from models.user import User
from services import beto_modelo_servicio as S

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/beto/modelo", tags=["DataOps · Modelo BETO"])

_solo_admin = require_roles(["ADMIN"])


class ActivarRequest(BaseModel):
    version: str = Field(min_length=1, max_length=20, pattern=r"^beto-[a-z0-9]+$")


def _error(e: S.ErrorModelo) -> HTTPException:
    detalle = {"detalle": e.detalle, **e.extra} if e.extra else e.detalle
    return HTTPException(status_code=e.codigo, detail=detalle)


def _accion(db: Session, usuario: User, nombre: str, version_de, ejecutar):
    """Ejecuta la acción y deja siempre 1 fila en la bitácora (éxito o rechazo) con usuario, acción, versión y resultado."""
    try:
        res = ejecutar()
    except S.ErrorModelo as e:
        db.rollback()
        _bitacora(db, usuario, nombre, version_de(None), f"RECHAZADO_{e.codigo}")
        raise _error(e)
    except Exception:
        db.rollback()
        logger.exception("Fallo en %s", nombre)
        _bitacora(db, usuario, nombre, version_de(None), "ERROR_500")
        raise HTTPException(status_code=500, detail="No se pudo completar la acción.")
    _bitacora(db, usuario, nombre, version_de(res), "OK")
    return res


def _bitacora(db: Session, usuario: User, accion: str, version: Optional[str], resultado: str) -> None:
    try:
        S.bitacora(db, usuario, accion, version, resultado)
    except Exception:
        db.rollback()
        logger.exception("No se pudo escribir la bitácora de %s", accion)


@router.get("/estado")
def get_estado(db: Session = Depends(get_db)):
    return S.estado(db)


@router.get("/versiones")
def get_versiones(db: Session = Depends(get_db)):
    return {"versiones": S.listar_versiones(db)}


@router.get("/metricas")
def get_metricas(version: Optional[str] = Query(None, max_length=20), db: Session = Depends(get_db)):
    try:
        return S.metricas_version(db, version)
    except S.ErrorModelo as e:
        raise _error(e)


@router.post("/entrenar", status_code=202)
def post_entrenar(db: Session = Depends(get_db), usuario: User = Depends(_solo_admin)):
    return _accion(db, usuario, "ENTRENAR", lambda r: (r or {}).get("version"), lambda: S.entrenar(db, usuario))


@router.post("/entrenamiento/{id_tarea}/cancelar")
def post_cancelar(id_tarea: int, db: Session = Depends(get_db), usuario: User = Depends(_solo_admin)):
    return _accion(db, usuario, "CANCELAR", lambda r: (r or {}).get("version"), lambda: S.cancelar(db, usuario, id_tarea))


@router.post("/activar")
def post_activar(cuerpo: ActivarRequest, db: Session = Depends(get_db), usuario: User = Depends(_solo_admin)):
    return _accion(db, usuario, "ACTIVAR", lambda r: cuerpo.version, lambda: S.activar(db, usuario, cuerpo.version))
