"""F15-2: registro de versiones BETO. Las pruebas 'postgres' corren contra la copia tmpfs (DATABASE_URL postgresql, puerto 55432)
dentro de una transaccion que se revierte; la migracion ya debe estar aplicada. No toca la base viva."""
import os
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
os.environ.setdefault("DATABASE_URL", "sqlite://")

from core.migraciones import MIGRACIONES_EN_ARRANQUE  # noqa: E402

URL = os.environ["DATABASE_URL"]
es_copia = URL.startswith("postgresql") and "55432" in URL
postgres = pytest.mark.skipif(not es_copia, reason="requiere la copia tmpfs (postgresql :55432)")
postgres_marca = pytest.mark.postgres

SQL = Path(BACKEND_DIR) / "scripts" / "migrations" / "030_f15_beto_modelo_version.sql"


def test_migracion_registrada_al_final():
    assert MIGRACIONES_EN_ARRANQUE[-1] == "030_f15_beto_modelo_version.sql"
    assert SQL.exists()


def test_sql_en_esquema_app_e_idempotente():
    t = SQL.read_text(encoding="utf-8")
    assert "app.beto_modelo_version" in t and "IF NOT EXISTS" in t
    assert "WHERE activo" in t and "WHERE es_version_tesis" in t
    assert "ux_dataops_tarea_entrenamiento_unico" in t


def test_modelo_declara_indices_parciales():
    from models.beto_modelo_version import BetoModeloVersion
    nombres = {i.name for i in BetoModeloVersion.__table__.indexes}
    assert {"ux_beto_modelo_version_activo", "ux_beto_modelo_version_tesis"} <= nombres
    assert BetoModeloVersion.__table__.schema == "app"


@pytest.fixture
def con():
    import psycopg2
    c = psycopg2.connect(URL.replace("postgresql+psycopg2://", "postgresql://"))
    c.autocommit = False
    yield c
    c.rollback()
    c.close()


def _viola(con, sql, params=()):
    import psycopg2
    cur = con.cursor()
    cur.execute("SAVEPOINT s")
    with pytest.raises(psycopg2.errors.UniqueViolation):
        cur.execute(sql, params)
    cur.execute("ROLLBACK TO SAVEPOINT s")


INS = ("INSERT INTO app.beto_modelo_version (version, estado, activo, es_version_tesis) "
       "VALUES (%s, 'PROMOVIDA', %s, %s)")


@postgres
@postgres_marca
def test_no_dos_activas(con):
    con.cursor().execute(INS, ("beto-t1", False, False))
    _viola(con, INS, ("beto-t2", True, False))  # ya existe beto-v2 activa


@postgres
@postgres_marca
def test_no_dos_version_tesis(con):
    _viola(con, INS, ("beto-t3", False, True))


@postgres
@postgres_marca
def test_check_modelo_base_y_estado(con):
    import psycopg2
    cur = con.cursor()
    for sql in ("INSERT INTO app.beto_modelo_version (version, estado, modelo_base) VALUES ('x1','ERROR','otro')",
                "INSERT INTO app.beto_modelo_version (version, estado) VALUES ('x2','INVENTADO')"):
        cur.execute("SAVEPOINT s")
        with pytest.raises(psycopg2.errors.CheckViolation):
            cur.execute(sql)
        cur.execute("ROLLBACK TO SAVEPOINT s")


@postgres
@postgres_marca
def test_no_dos_entrenamientos_en_curso(con):
    cur = con.cursor()
    ins = "INSERT INTO public.dataops_tarea (tipo, estado, total, procesados) VALUES ('ENTRENAMIENTO_BETO', %s, 1, 0)"
    cur.execute(ins, ("COMPLETADA",))
    cur.execute(ins, ("COMPLETADA",))  # varias terminadas: permitido
    cur.execute(ins, ("EN_CURSO",))
    _viola(con, ins, ("EN_CURSO",))


@postgres
@postgres_marca
def test_semilla_beto_v2(con):
    cur = con.cursor()
    cur.execute("SELECT activo, es_version_tesis, f1_gold_estricto, left(sha256_modelo, 8) FROM app.beto_modelo_version WHERE version='beto-v2'")
    f = cur.fetchone()
    assert f[0] and f[1] and float(f[2]) == 0.979552 and f[3] == "9ff7fb9d"
