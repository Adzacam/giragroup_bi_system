import logging
from fastapi import APIRouter, Depends, HTTPException, Path, status
from sqlalchemy.orm import Session, load_only
from typing import List

from core.database import get_db
from models.user import User
from schemas.user_schemas import UserCreate, UserUpdate, UserListItem
from services.privacidad_respuestas import enmascarar_correo
from core.security import get_current_user, require_roles, get_password_hash, invalidate_user_cache

router = APIRouter(prefix="/api/v1/users", tags=["Usuarios"])
logger = logging.getLogger("users_router")

@router.get("", response_model=List[UserListItem])
def get_users(db: Session = Depends(get_db), current_user: User = Depends(require_roles(["ADMIN"]))):
    return db.query(User).options(
        load_only(User.id, User.username, User.email, User.phone, User.role, User.is_active, User.created_by_id)
    ).all()


@router.get("/{user_id}/revelar-correo", summary="Revelar el correo de una cuenta con auditoría (F14B-S2)")
def revelar_correo_usuario(
    user_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["ADMIN"])),
):
    """Entrega el correo completo y deja una fila en la bitácora: quién lo vio y de qué cuenta (nunca el valor).
    Falla cerrado: si la bitácora no se escribe, el correo no se entrega."""
    from models.log_pipeline import LogPipelineIngesta

    cuenta = db.query(User).options(load_only(User.id, User.username, User.email)).filter(User.id == user_id).first()
    if not cuenta:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    quien = getattr(current_user, "username", None) or "Usuario"
    rol = getattr(current_user, "role", None) or "SIN_ROL"
    try:
        db.add(
            LogPipelineIngesta(
                id_documento=None,
                etapa="REVELACION_PII",
                nivel="INFO",
                modulo="Usuarios",
                mensaje=f"Revelación de correo para usuario '{quien}' (Rol: {rol}): cuenta #{cuenta.id} ({cuenta.username}).",
                metadata_json={
                    "campo": "correo",
                    "usuario": quien,
                    "id_usuario": getattr(current_user, "id", None),
                    "rol": rol,
                    "id_cuenta": cuenta.id,
                    "cuenta": cuenta.username,
                },
            )
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.error("No se pudo auditar la revelación del correo de la cuenta %s: %s", user_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo registrar la auditoría de la revelación; por seguridad el dato no se entrega.",
        )

    return {
        "status": "success",
        "id": cuenta.id,
        "campo": "correo",
        "valor": cuenta.email,
        "valor_enmascarado": enmascarar_correo(cuenta.email),
        "auditado": True,
    }


@router.post("", response_model=UserListItem)
def create_user(user_in: UserCreate, db: Session = Depends(get_db), current_user: User = Depends(require_roles(["ADMIN"]))):
    if db.query(User).filter(User.email == user_in.email).first():
        raise HTTPException(status_code=400, detail="El email ya esta registrado")
    if db.query(User).filter(User.username == user_in.username).first():
        raise HTTPException(status_code=400, detail="El username ya esta en uso")
        
    new_user = User(
        username=user_in.username,
        email=user_in.email,
        phone=user_in.phone,
        hashed_password=get_password_hash(user_in.password),
        role=user_in.role,
        created_by_id=current_user.id
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    return new_user

@router.put("/{user_id}", response_model=UserListItem)
def update_user(user_id: int, user_in: UserUpdate, db: Session = Depends(get_db), current_user: User = Depends(require_roles(["ADMIN"]))):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
        
    if user_in.email is not None:
        user.email = user_in.email
    if user_in.phone is not None:
        user.phone = user_in.phone
    if user_in.role is not None:
        user.role = user_in.role
    if user_in.is_active is not None:
        user.is_active = user_in.is_active
        
    db.commit()
    invalidate_user_cache(user_id)
    db.refresh(user)
    return user

@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(user_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_roles(["ADMIN"]))):
    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="No puede auto-eliminarse")
        
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
        
    if user.role == "ADMIN":
        active_admins = db.query(User).filter(User.role == "ADMIN", User.is_active == True).count()
        if active_admins <= 1:
            raise HTTPException(status_code=400, detail="No se puede dejar el sistema sin administradores")
            
    db.delete(user)
    db.commit()
    invalidate_user_cache(user_id)
    return None
