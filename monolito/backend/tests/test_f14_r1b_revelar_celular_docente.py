"""F14-R1b: revelación auditada de celular y docente (mismo endpoint, mismos roles, falla cerrado).

HTTP completo sobre SQLite en memoria: la autenticación se sustituye solo donde la prueba lo necesita
(sin token se usa la dependencia real y debe dar 401).
"""
import re
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from core.database import Base, get_db  # noqa: E402
from core.security import get_current_user  # noqa: E402
from models.dim_origen import DimOrigenDocumental  # noqa: E402
from models.log_auditoria_nlp import LogAuditoriaNlp  # noqa: E402
from models.staging_entidad import StagingEntidadNoResuelta  # noqa: E402
from models.staging_registro import StagingRegistroCrudo  # noqa: E402
from routers import dataops as d  # noqa: E402
from services.dataops_privacy import registro_beto_publico  # noqa: E402

LINEA = ("NOMBRE COMPLETO: Ana Maria Perez | CI: 4892019 LP | CELULAR: 71234567 | "
         "DOCENTE: Carlos Rojas Vidal | CORREO: ana.perez@unifranz.edu.bo | MODULO: Finanzas 1")
LINEA_SIN_DATOS = "NOMBRE COMPLETO: Luis Soto | CI: 5551234 SC | MODULO: Finanzas 1"
ADMIN = SimpleNamespace(id=1, username="admin_qa", role="ADMIN", is_active=True)
AUDITOR = SimpleNamespace(id=2, username="auditor_qa", role="AUDITOR_CALIDAD", is_active=True)
DIRECTOR = SimpleNamespace(id=3, username="director_qa", role="DIRECTOR_ACADEMICO", is_active=True)

TABLAS = [DimOrigenDocumental.__table__, StagingRegistroCrudo.__table__,
          StagingEntidadNoResuelta.__table__, LogAuditoriaNlp.__table__]


@pytest.fixture()
def entorno():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine, tables=TABLAS)
    Sesion = sessionmaker(bind=engine)
    db = Sesion()
    db.add(DimOrigenDocumental(id_documento=1, id_lote=77, tipo_fuente="ACTA", nombre_archivo="acta.xlsx"))
    db.add(StagingRegistroCrudo(id=10, id_documento=1, hoja="H1", texto_plano=f"{LINEA}\n{LINEA_SIN_DATOS}"))
    db.add(StagingEntidadNoResuelta(
        id_staging=55, id_documento=1, tipo_entidad="ESTUDIANTE", texto_original=LINEA_SIN_DATOS,
        ci_temporal="5551234 SC", motivo="HOMONIMIA",
        payload_json={"raw_line": LINEA, "docente": "Carlos Rojas Vidal", "celular": "71234567"},
    ))
    db.commit()

    app = FastAPI()
    app.include_router(d.router)
    app.dependency_overrides[get_db] = lambda: db
    yield SimpleNamespace(app=app, db=db, engine=engine)
    db.close()
    engine.dispose()


def _con_rol(entorno, usuario):
    entorno.app.dependency_overrides[get_current_user] = lambda: usuario
    return TestClient(entorno.app)


def _url(registro, campo):
    return f"/api/v1/dataops/registro/{registro}/revelar-ci?campo={campo}"


def _bitacora(entorno):
    entorno.db.expire_all()
    return entorno.db.query(LogAuditoriaNlp).order_by(LogAuditoriaNlp.id_log).all()


@pytest.mark.parametrize("campo,esperado,mascara", [
    ("celular", "71234567", "••••567"),
    ("docente", "Carlos Rojas Vidal", "••••"),
])
@pytest.mark.parametrize("usuario", [ADMIN, AUDITOR])
def test_revela_con_rol_permitido_y_deja_una_fila(entorno, usuario, campo, esperado, mascara):
    cli = _con_rol(entorno, usuario)
    r = cli.get(_url("REG_10_1", campo))
    assert r.status_code == 200, r.text
    cuerpo = r.json()
    assert cuerpo["valor"] == esperado
    assert cuerpo["campo"] == campo
    assert cuerpo["valor_enmascarado"] == mascara
    assert cuerpo["auditado"] is True
    assert cuerpo["id_lote"] == 77
    filas = _bitacora(entorno)
    assert len(filas) == 1
    f = filas[0]
    assert f.usuario_auditor == usuario.id
    assert f"REVELAR_{campo.upper()}_AUTORIZADO ({usuario.username})" in f.correccion_humana
    assert "REG_10_1" in f.texto_original and "lote 77" in f.texto_original
    # El valor real no se escribe en la bitácora.
    assert esperado not in f.texto_original and esperado not in (f.prediccion_beto or "")


def test_cada_revelacion_deja_su_propia_fila(entorno):
    cli = _con_rol(entorno, ADMIN)
    for _ in range(2):
        assert cli.get(_url("REG_10_1", "docente")).status_code == 200
    assert cli.get(_url("REG_10_1", "celular")).status_code == 200
    assert len(_bitacora(entorno)) == 3


def test_docente_y_nombre_no_se_confunden(entorno):
    cli = _con_rol(entorno, ADMIN)
    nombre = cli.get(_url("REG_10_1", "nombre")).json()["valor"]
    docente = cli.get(_url("REG_10_1", "docente")).json()["valor"]
    assert nombre == "Ana Maria Perez"
    assert docente == "Carlos Rojas Vidal"
    # Una línea con solo docente no entrega ese docente como nombre.
    entorno.db.add(StagingRegistroCrudo(id=11, id_documento=1, texto_plano="DOCENTE: Marta Quiroga | MODULO: Costos"))
    entorno.db.commit()
    assert cli.get(_url("REG_11_1", "nombre")).status_code == 404
    assert cli.get(_url("REG_11_1", "docente")).json()["valor"] == "Marta Quiroga"


def test_registro_por_id_numerico_de_entidad(entorno):
    cli = _con_rol(entorno, AUDITOR)
    assert cli.get(_url("55", "celular")).json()["valor"] == "71234567"
    assert cli.get(_url("55", "docente")).json()["valor"] == "Carlos Rojas Vidal"
    assert len(_bitacora(entorno)) == 2


@pytest.mark.parametrize("campo", ["celular", "docente"])
def test_rol_no_permitido_da_403_y_no_audita(entorno, campo):
    r = _con_rol(entorno, DIRECTOR).get(_url("REG_10_1", campo))
    assert r.status_code == 403
    assert "71234567" not in r.text and "Carlos" not in r.text
    assert _bitacora(entorno) == []


@pytest.mark.parametrize("campo", ["celular", "docente"])
def test_sin_token_da_401(entorno, campo):
    r = TestClient(entorno.app).get(_url("REG_10_1", campo))
    assert r.status_code == 401
    assert _bitacora(entorno) == []


@pytest.mark.parametrize("campo", ["celular", "docente"])
def test_sin_dato_da_404_y_no_audita(entorno, campo):
    cli = _con_rol(entorno, ADMIN)
    r = cli.get(_url("REG_10_2", campo))  # la segunda línea no trae celular ni docente
    assert r.status_code == 404
    assert cli.get(_url("REG_99_1", campo)).status_code == 404
    assert _bitacora(entorno) == []


def test_un_valor_ya_enmascarado_no_se_entrega_como_dato(entorno):
    entorno.db.add(StagingRegistroCrudo(id=12, id_documento=1, texto_plano="CELULAR: ••••567 | DOCENTE: ••••"))
    entorno.db.commit()
    cli = _con_rol(entorno, ADMIN)
    assert cli.get(_url("REG_12_1", "celular")).status_code == 404
    assert cli.get(_url("REG_12_1", "docente")).status_code == 404
    assert _bitacora(entorno) == []


def test_campo_desconocido_da_422(entorno):
    r = _con_rol(entorno, ADMIN).get(_url("REG_10_1", "password"))
    assert r.status_code == 422
    assert _bitacora(entorno) == []


def test_si_la_bitacora_falla_no_se_entrega_el_dato(entorno, caplog):
    cli = _con_rol(entorno, ADMIN)
    # Se rompe solo la bitácora: la tabla desaparece y el commit falla.
    LogAuditoriaNlp.__table__.drop(entorno.engine)
    with caplog.at_level("ERROR"):
        r = cli.get(_url("REG_10_1", "celular"))
    assert r.status_code == 500
    assert "71234567" not in r.text
    assert any("auditoría de revelación" in m for m in caplog.messages)


def test_sin_ci_completa_fuera_de_la_respuesta_de_revelacion(entorno):
    cli = _con_rol(entorno, ADMIN)
    for campo in ("celular", "docente"):
        cuerpo = cli.get(_url("REG_10_1", campo)).text
        assert "4892019" not in cuerpo  # revelar celular o docente no arrastra la cédula
    # Las vistas públicas de la misma línea siguen enmascaradas.
    publico = str(registro_beto_publico({"raw_text": LINEA, "tipo_fuente": "ACTA", "ci": "4892019 LP", "lectura": {"texto": LINEA}}))
    assert not re.search(r"\d{7}", publico)
    assert "71234567" not in publico
    assert "Carlos Rojas Vidal" not in publico


def test_texto_preparado_entrega_la_linea_dentro_del_bloque_que_usa_el_endpoint(entorno):
    """El id REG_{stg}_{n} del texto preparado debe apuntar a la línea correcta aunque haya varios bloques."""
    from services.texto_preparado_service import obtener_texto_preparado

    otra = "NOMBRE COMPLETO: Rosa Leon | CELULAR: 70011122 | DOCENTE: Mario Pardo Soliz | MODULO: Costos"
    entorno.db.add(StagingRegistroCrudo(id=13, id_documento=1, texto_plano=f"{LINEA_SIN_DATOS}\n\n{otra}", es_ruido=False))
    entorno.db.query(StagingRegistroCrudo).filter(StagingRegistroCrudo.id == 10).update({"es_ruido": False})
    entorno.db.commit()
    doc = entorno.db.query(DimOrigenDocumental).first()
    filas = obtener_texto_preparado(entorno.db, [doc], page=1, page_size=10)["registros"]
    fila = next(f for f in filas if f["stg_id"] == 13 and "Rosa" not in f["oracion_beto"] and "CELULAR" in f["oracion_beto"])
    assert fila["line_number"] == 4 and fila["linea_en_bloque"] == 2
    cli = _con_rol(entorno, ADMIN)
    id_fila = f"REG_{fila['stg_id']}_{fila['linea_en_bloque']}"
    assert cli.get(_url(id_fila, "celular")).json()["valor"] == "70011122"
    assert cli.get(_url(id_fila, "docente")).json()["valor"] == "Mario Pardo Soliz"
    # Con el número global el endpoint no encuentra la línea: el dato no sale equivocado.
    assert cli.get(_url(f"REG_13_{fila['line_number']}", "celular")).status_code == 404
