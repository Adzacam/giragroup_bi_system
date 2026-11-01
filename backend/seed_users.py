import os
import sys
import bcrypt
from sqlalchemy.orm import Session
from core.database import SessionLocal, engine
from models.user import User

USERS = [
    {
        "username": "admin_general",
        "email": "admin_general@giragroup.local",
        "role": "ADMIN",
        "password": "demo-cambiar-clave",
    },
    {
        "username": "auditor_dataops",
        "email": "auditor_dataops@giragroup.local",
        "role": "AUDITOR_CALIDAD",
        "password": "demo-cambiar-clave",
    },
    {
        "username": "dir_academica",
        "email": "direccion.academica@giragroup.bo",
        "role": "DIRECTOR_ACADEMICO",
        "password": "demo-cambiar-clave",
    },
    {
        "username": "analista_fin",
        "email": "analista_fin@giragroup.local",
        "role": "ANALISTA_FINANCIERO",
        "password": "demo-cambiar-clave",
    },
    {
        "username": "analista_mkt",
        "email": "analista.marketing@giragroup.bo",
        "role": "ANALISTA_MARKETING",
        "password": "demo-cambiar-clave",
    },
]

QA_ADMIN_EMAIL = "qa.admin@giragroup.bo"


def _usuarios_a_sembrar():
    """
    Usuarios demo y, solo con APP_ENV=test, el ADMIN de QA que usan Postman y Locust.
    Su contraseña viene de QA_ADMIN_PASSWORD (.env, no versionado); sin ella no se crea.
    """
    usuarios = list(USERS)
    qa_password = os.getenv("QA_ADMIN_PASSWORD", "").strip()
    if os.getenv("APP_ENV", "").strip().lower() == "test" and qa_password:
        usuarios.append({"username": "qa_admin", "email": QA_ADMIN_EMAIL, "role": "ADMIN", "password": qa_password})
    return usuarios


def hash_password(password: str) -> str:
    pwd_bytes = password.encode('utf-8')[:72]
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(pwd_bytes, salt).decode('utf-8')

def seed_default_users():
    db: Session = SessionLocal()
    try:
        for u in _usuarios_a_sembrar():
            existing = db.query(User).filter(User.email == u["email"]).first()
            if not existing:
                new_user = User(
                    username=u["username"],
                    email=u["email"],
                    role=u["role"],
                    hashed_password=hash_password(u["password"]),
                    is_active=True,
                    is_mfa_enabled=True,
                    failed_login_attempts=0,
                )
                db.add(new_user)
                print(f"[SEED] Created demo user: {u['email']} as {u['role']}")
            else:
                print(f"[SEED] User already exists (password preserved): {u['email']}")
        db.commit()
        print("[SEED] All demo users verified in database.")
    except Exception as e:
        db.rollback()
        print(f"[SEED ERROR] Failed to seed users: {e}")
    finally:
        db.close()

if __name__ == "__main__":
    seed_default_users()
