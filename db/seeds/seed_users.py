import os
import secrets
import subprocess
import sys
from pathlib import Path

import psycopg2
import bcrypt

# Database connection settings
DB_HOST = os.getenv("DB_HOST", "localhost")
DB_PORT = os.getenv("DB_PORT", "5432")
DB_NAME = os.getenv("DB_NAME", "giragroup_db")
DB_USER = os.getenv("DB_USER", "giragroup_user")
DB_PASSWORD = os.getenv("DB_PASSWORD", "giragroup_password")

# La contraseña de demostración NO vive en el código: viene de DEMO_PASSWORD (entorno o .env, no versionado).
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

ARCHIVO_ENV = Path(__file__).resolve().parent.parent.parent / ".env"


def _leer_variable_env(ruta, nombre):
    """Lee `nombre` de un archivo .env sin exportarlo; cadena vacía si no existe."""
    try:
        for linea in ruta.read_text(encoding="utf-8").splitlines():
            linea = linea.strip()
            if linea.startswith(f"{nombre}="):
                return linea.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        pass
    return ""


def _env_ignorado_por_git(ruta):
    """True solo si el archivo existe y git confirma que está ignorado (nunca se versiona)."""
    if not ruta.is_file():
        return False
    try:
        r = subprocess.run(["git", "check-ignore", "-q", ruta.name], cwd=str(ruta.parent),
                           capture_output=True, timeout=10)
        return r.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def obtener_demo_password():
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
            print("DEMO_PASSWORD no estaba definida: se generó una aleatoria y se guardó en .env.")
        except OSError:
            print("DEMO_PASSWORD no estaba definida: se generó una aleatoria que NO pudo guardarse en .env.")
    else:
        print("DEMO_PASSWORD no estaba definida: se generó una aleatoria (.env ausente o no ignorado: no se guardó).")
    return clave


def hash_password(password: str) -> str:
    pwd_bytes = password.encode('utf-8')[:72]
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(pwd_bytes, salt).decode('utf-8')

def seed():
    print(f"Connecting to database {DB_NAME} at {DB_HOST}:{DB_PORT} as {DB_USER}...")
    try:
        conn = psycopg2.connect(
            host=DB_HOST,
            port=DB_PORT,
            dbname=DB_NAME,
            user=DB_USER,
            password=DB_PASSWORD
        )
        cur = conn.cursor()
        
        # Ensure users table exists
        cur.execute("""
            CREATE TABLE IF NOT EXISTS public.users (
                id SERIAL PRIMARY KEY,
                username VARCHAR(100) UNIQUE NOT NULL DEFAULT 'sistema',
                hashed_password VARCHAR(255) NOT NULL DEFAULT '$placeholder$',
                role VARCHAR(50) DEFAULT 'admin',
                email VARCHAR(150) UNIQUE NOT NULL DEFAULT 'admin@giragroup.com',
                phone VARCHAR(30),
                is_active BOOLEAN DEFAULT TRUE,
                is_mfa_enabled BOOLEAN DEFAULT TRUE,
                otp_code_hash VARCHAR(255),
                otp_expires_at TIMESTAMP WITH TIME ZONE,
                failed_login_attempts INTEGER DEFAULT 0,
                locked_until TIMESTAMP WITH TIME ZONE,
                created_by_id INTEGER REFERENCES public.users(id),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        """)

        demo_password = obtener_demo_password()
        for user_data in USERS:
            hashed = hash_password(user_data.get("password") or demo_password)
            cur.execute("""
                INSERT INTO public.users (username, email, role, hashed_password, is_active, is_mfa_enabled, failed_login_attempts)
                VALUES (%s, %s, %s, %s, TRUE, TRUE, 0)
                ON CONFLICT (email) DO NOTHING;
            """, (user_data["username"], user_data["email"], user_data["role"], hashed))
            print(f"Seeded user: {user_data['email']} ({user_data['role']})")
            
        conn.commit()
        cur.close()
        conn.close()
        print("Seeding completed successfully!")
    except Exception as e:
        print(f"Error seeding users: {e}")
        sys.exit(1)

if __name__ == "__main__":
    seed()
