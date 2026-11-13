import os
import secrets
import subprocess
import sys
from pathlib import Path

import bcrypt
from sqlalchemy.orm import Session
from core.database import SessionLocal, engine
from models.user import User

# La contraseña de demostración NO vive en el código: viene de DEMO_PASSWORD (entorno o .env, no versionado).
# Las cuentas demo no llevan clave propia; se les asigna la de DEMO_PASSWORD solo al crearlas.
USERS = [
    {
        "username": "admin_general",
        "email": "admin_general@giragroup.local",
        "role": "ADMIN",
    },
    {
        "username": "auditor_dataops",
        "email": "auditor_dataops@giragroup.local",
        "role": "AUDITOR_CALIDAD",
    },
    {
        "username": "dir_academica",
        "email": "direccion.academica@giragroup.bo",
        "role": "DIRECTOR_ACADEMICO",
    },
    {
        "username": "analista_fin",
        "email": "analista_fin@giragroup.local",
        "role": "ANALISTA_FINANCIERO",
    },
    {
        "username": "analista_mkt",
        "email": "analista.marketing@giragroup.bo",
        "role": "ANALISTA_MARKETING",
    },
]

QA_ADMIN_EMAIL = "qa.admin@giragroup.bo"

ARCHIVO_ENV = next((d / ".env" for d in Path(__file__).resolve().parents if (d / ".env").is_file()), Path(__file__).resolve().parent.parent / ".env")


def _leer_variable_env(ruta: Path, nombre: str) -> str:
    """Lee `nombre` de un archivo .env sin exportarlo; cadena vacía si no existe."""
    try:
        for linea in ruta.read_text(encoding="utf-8").splitlines():
            linea = linea.strip()
            if linea.startswith(f"{nombre}="):
                return linea.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        pass
    return ""


def _env_ignorado_por_git(ruta: Path) -> bool:
    """True solo si el archivo existe y git confirma que está ignorado (nunca se versiona)."""
    if not ruta.is_file():
        return False
    try:
        r = subprocess.run(["git", "check-ignore", "-q", ruta.name], cwd=str(ruta.parent),
                           capture_output=True, timeout=10)
        return r.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def obtener_demo_password() -> str:
    """
    DEMO_PASSWORD del entorno o de .env. Si falta, genera una aleatoria con `secrets` y la guarda en .env
    solo si el archivo existe y está ignorado por git. Nunca la imprime.
    """
    clave = os.getenv("DEMO_PASSWORD", "").strip() or _leer_variable_env(ARCHIVO_ENV, "DEMO_PASSWORD")
    if clave:
        os.environ["DEMO_PASSWORD"] = clave
        return clave
    clave = secrets.token_urlsafe(18)
    os.environ["DEMO_PASSWORD"] = clave
    if _env_ignorado_por_git(ARCHIVO_ENV):
        try:
            texto = ARCHIVO_ENV.read_bytes().decode("utf-8")
            nl = "\r\n" if "\r\n" in texto else "\n"
            sep = "" if texto.endswith("\n") or not texto else nl
            with open(ARCHIVO_ENV, "ab") as f:
                f.write(f"{sep}DEMO_PASSWORD={clave}{nl}".encode("utf-8"))
            print("[SEED] DEMO_PASSWORD no estaba definida: se generó una aleatoria y se guardó en .env.")
        except OSError:
            print("[SEED] DEMO_PASSWORD no estaba definida: se generó una aleatoria que NO pudo guardarse en .env.")
    else:
        print("[SEED] DEMO_PASSWORD no estaba definida: se generó una aleatoria (.env ausente o no ignorado: no se guardó).")
    return clave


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
                    hashed_password=hash_password(u.get("password") or obtener_demo_password()),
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
