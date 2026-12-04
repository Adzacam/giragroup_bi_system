"""Cliente de pruebas v1.1 para el CMI sobre la COPIA (TEST_DATABASE_URL); nunca la base viva ni el snapshot."""
import os
from types import SimpleNamespace

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

PROHIBIDAS = {"giragroup_db", "snapshot_dw_20261110_1201"}
ADMIN = SimpleNamespace(id=1, username="admin", role="ADMIN", is_active=True)


def url_copia():
    url = os.environ.get("TEST_DATABASE_URL", "")
    return url if url.startswith("postgresql") else None


def copia_disponible() -> bool:
    url = url_copia()
    if not url:
        return False
    try:
        with create_engine(url).connect() as c:
            return c.execute(text("SELECT current_database()")).scalar() not in PROHIBIDAS
    except Exception:
        return False


def cliente(usuario=ADMIN):
    """TestClient con get_db apuntando a la copia y el usuario dado (sin login)."""
    from fastapi.testclient import TestClient

    from core.database import get_db
    from core.security import get_current_user
    from main import app
    from services import cache_consultas

    cache_consultas.invalidar()
    sesion = sessionmaker(bind=create_engine(url_copia()))

    def _db():
        db = sesion()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _db
    app.dependency_overrides[get_current_user] = lambda: usuario
    return TestClient(app)


def sesion_copia():
    return sessionmaker(bind=create_engine(url_copia()))()
