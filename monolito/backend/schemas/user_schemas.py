from pydantic import BaseModel, EmailStr, ConfigDict, field_validator
from services.privacidad_respuestas import enmascarar_correo
from typing import Optional
from datetime import datetime

class UserCreate(BaseModel):
    username: str
    email: EmailStr
    phone: Optional[str] = None
    password: str
    role: str

class UserUpdate(BaseModel):
    email: Optional[EmailStr] = None
    phone: Optional[str] = None
    role: Optional[str] = None
    is_active: Optional[bool] = None

class UserResponse(BaseModel):
    id: int
    username: str
    email: str
    phone: Optional[str] = None
    role: str
    is_active: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class UserListItem(UserResponse):
    """Cuenta tal como sale en el listado de /admin/usuarios: el correo va enmascarado (F14B-S2).
    El correo completo solo sale por GET /api/v1/users/{id}/revelar-correo (ADMIN, auditado)."""

    @field_validator("email")
    @classmethod
    def _enmascarar_correo(cls, v):
        return enmascarar_correo(v)
