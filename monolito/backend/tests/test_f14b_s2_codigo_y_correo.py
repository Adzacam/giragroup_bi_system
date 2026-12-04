"""F14B-S2: codigo_estudiante enmascarado en las respuestas y correo de usuarios con revelación auditada.

HTTP completo sobre SQLite en memoria (nunca la base viva): la autenticación se sustituye solo donde la prueba
lo necesita; sin token se usa la dependencia real y debe dar 401.
"""
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, event  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from core.database import Base, get_db  # noqa: E402
from core.security import get_current_user  # noqa: E402
from models.dim_estudiante import DimEstudiante  # noqa: E402
from models.fact_financiero import FactSituacionFinanciera  # noqa: E402
from models.fact_rendimiento import FactRendimientoAcademico  # noqa: E402
from models.log_pipeline import LogPipelineIngesta  # noqa: E402
from models.user import User  # noqa: E402
from routers import catalogs, kpis, riesgos, users  # noqa: E402
from services import cache_consultas  # noqa: E402
from services.privacidad_respuestas import (  # noqa: E402
    enmascarar_codigo_estudiante,
    enmascarar_codigos_en,
    enmascarar_correo,
)

# Códigos numéricos de 8 dígitos (la CI en el 94 % de los casos) y sus CI completas.
CODIGO_1, CI_1 = "48920190", "48920190"          # el código es la CI
CODIGO_2, CI_2 = "76543210", "7654321 LP"        # código numérico distinto de la CI
CODIGO_3, CI_3 = "EST-003", "5551234"            # código institucional: no es personal
CORREO_ANA = "ana.quiroga@giragroup.bo"
CORREO_LUIS = "luis.soto@giragroup.bo"

ADMIN = SimpleNamespace(id=1, username="admin_qa", role="ADMIN", is_active=True)
DIRECTOR = SimpleNamespace(id=3, username="director_qa", role="DIRECTOR_ACADEMICO", is_active=True)
FINANCIERO = SimpleNamespace(id=4, username="financiero_qa", role="ANALISTA_FINANCIERO", is_active=True)
AUDITOR = SimpleNamespace(id=2, username="auditor_qa", role="AUDITOR_CALIDAD", is_active=True)


@pytest.fixture()
def entorno():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

    @event.listens_for(engine, "connect")
    def _adjuntar(dbapi_connection, _registro):
        cur = dbapi_connection.cursor()
        cur.execute("ATTACH DATABASE ':memory:' AS public")
        cur.close()

    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    db.add_all([
        DimEstudiante(id_estudiante=1, nombre_completo="Juan Perez Rojas", codigo_estudiante=CODIGO_1, ci=CI_1),
        DimEstudiante(id_estudiante=2, nombre_completo="Maria Gomez Lima", codigo_estudiante=CODIGO_2, ci=CI_2),
        DimEstudiante(id_estudiante=3, nombre_completo="Pedro Vargas Soto", codigo_estudiante=CODIGO_3, ci=CI_3),
    ])
    for i in (1, 2, 3):
        db.add(FactRendimientoAcademico(id_hecho_aca=i, id_estudiante=i, nota_final=55.0,
                                        incumplimiento_actividades_pct=45.0))
        db.add(FactSituacionFinanciera(id_hecho_fin=i, id_estudiante=i, cuotas_impagas=3,
                                       monto_deuda=900.0, estado_cartera="En Mora"))
    db.add(User(id=1, username="admin_qa", hashed_password="x", role="ADMIN", email=CORREO_ANA))
    db.add(User(id=2, username="luis_soto", hashed_password="x", role="AUDITOR_CALIDAD", email=CORREO_LUIS))
    db.commit()

    app = FastAPI()
    for r in (riesgos.router, users.router, catalogs.router, kpis.router):
        app.include_router(r)
    app.dependency_overrides[get_db] = lambda: db
    cache_consultas.invalidar()
    yield SimpleNamespace(app=app, db=db, engine=engine)
    cache_consultas.invalidar()
    db.close()
    engine.dispose()


def _con_rol(entorno, usuario):
    entorno.app.dependency_overrides[get_current_user] = lambda: usuario
    return TestClient(entorno.app)


def _bitacora(entorno):
    entorno.db.expire_all()
    return entorno.db.query(LogPipelineIngesta).filter(LogPipelineIngesta.etapa == "REVELACION_PII").all()


def _sin_ci_completa(texto):
    """Ni el código ni la CI (con o sin extensión) aparecen completos en la respuesta."""
    for dato in (CODIGO_1, CODIGO_2, "7654321", CI_3):
        assert dato not in texto, f"la respuesta contiene {dato}"


# ── Máscaras ────────────────────────────────────────────────────────────────────

def test_mascara_de_codigo_igual_a_la_de_la_ci():
    assert enmascarar_codigo_estudiante("48920190") == "••••190"
    assert enmascarar_codigo_estudiante("4892019 LP") == "••••019 LP"
    assert enmascarar_codigo_estudiante("1234567890") == "••••890"
    # El código que coincide con la CI guardada se enmascara aunque no tenga forma de CI.
    assert enmascarar_codigo_estudiante("AB-1234", ci="ab-1234") == "••••234"


@pytest.mark.parametrize("codigo", ["EST-101", "12345", "12345678901", "S/C", "TEMP-ab12cd", "", None, "••••190"])
def test_codigos_que_no_son_ci_se_dejan(codigo):
    assert enmascarar_codigo_estudiante(codigo) == codigo


def test_mascara_de_correo():
    assert enmascarar_correo(CORREO_ANA) == "••••@giragroup.bo"
    assert enmascarar_correo("sin_arroba") == "••••"
    assert enmascarar_correo(None) == ""
    assert CORREO_ANA.split("@")[0] not in enmascarar_correo(CORREO_ANA)


def test_enmascarar_codigos_en_recorre_dicts_y_listas():
    res = enmascarar_codigos_en({"casos": [{"codigo_estudiante": "48920190", "x": 1}], "otro": {"codigo_estudiante": None}})
    assert res == {"casos": [{"codigo_estudiante": "••••190", "x": 1}], "otro": {"codigo_estudiante": None}}


# ── Respuestas de riesgos ─────────────────────────────────────────────────────

def test_alertas_tempranas_no_devuelve_la_ci_completa(entorno):
    r = _con_rol(entorno, ADMIN).get("/api/v1/riesgos/alertas-tempranas")
    assert r.status_code == 200, r.text
    estudiantes = r.json()["estudiantes"]
    assert len(estudiantes) == 3
    _sin_ci_completa(r.text)
    por_id = {e["id_estudiante"]: e for e in estudiantes}
    assert por_id[1]["codigo_estudiante"] == "••••190"
    assert por_id[2]["codigo_estudiante"] == "••••210"
    assert por_id[3]["codigo_estudiante"] == CODIGO_3          # código institucional: se deja
    assert por_id[1]["ci"].startswith("••••")


def test_alertas_tempranas_cacheadas_tambien_salen_enmascaradas(entorno):
    cli = _con_rol(entorno, ADMIN)
    for _ in range(2):
        r = cli.get("/api/v1/riesgos/alertas-tempranas")
        assert r.status_code == 200
        _sin_ci_completa(r.text)


def test_busqueda_por_ci_sigue_funcionando_y_no_filtra_la_ci(entorno):
    r = _con_rol(entorno, ADMIN).get("/api/v1/riesgos/alertas-tempranas", params={"busqueda": CI_1})
    assert r.status_code == 200
    assert [e["id_estudiante"] for e in r.json()["estudiantes"]] == [1]
    _sin_ci_completa(r.text)


def test_riesgo_cruzado_y_ficha_sin_ci_completa(entorno):
    cli = _con_rol(entorno, ADMIN)
    cruzado = cli.get("/api/v1/riesgos/cruzado")
    assert cruzado.status_code == 200 and cruzado.json()["total_casos_criticos"] == 3
    _sin_ci_completa(cruzado.text)
    ficha = cli.get("/api/v1/riesgos/ficha-estudiante/1")
    assert ficha.status_code == 200
    assert ficha.json()["codigo_estudiante"] == "••••190"
    _sin_ci_completa(ficha.text)


def test_riesgos_sin_nombre_completo_ni_ci_6_digitos(entorno):
    """G2.1: recorre alertas-tempranas, cruzado y ficha-estudiante sin hallar CI de 6+ dígitos ni nombres."""
    import re

    def _recorrer_cadenas(obj):
        if isinstance(obj, str):
            yield obj
        elif isinstance(obj, dict):
            for v in obj.values():
                yield from _recorrer_cadenas(v)
        elif isinstance(obj, list):
            for v in obj:
                yield from _recorrer_cadenas(v)

    cli = _con_rol(entorno, ADMIN)
    nombres_prohibidos = ("juan", "perez", "rojas", "maria", "gomez", "lima", "pedro", "vargas", "soto")
    for url in ("/api/v1/riesgos/alertas-tempranas", "/api/v1/riesgos/cruzado", "/api/v1/riesgos/ficha-estudiante/1"):
        resp = cli.get(url)
        assert resp.status_code == 200, resp.text
        for cadena in _recorrer_cadenas(resp.json()):
            assert not re.search(r"\b\d{6,}\b", cadena), f"CI de 6+ dígitos en {url}: {cadena!r}"
            low = cadena.lower()
            for tok in nombres_prohibidos:
                assert tok not in low, f"Nombre en claro {tok!r} en {url}: {cadena!r}"
    rev_nom = cli.get("/api/v1/riesgos/estudiante/1/revelar", params={"campo": "nombre"})
    rev_ci = cli.get("/api/v1/riesgos/estudiante/1/revelar", params={"campo": "ci"})
    assert rev_nom.status_code == 200 and rev_nom.json()["valor"] == "Juan Perez Rojas"
    assert rev_ci.status_code == 200 and rev_ci.json()["valor"] == CI_1


def test_resumen_vista_no_lleva_codigos(entorno):
    # La vista bi no existe en SQLite: el endpoint responde 500 sanitizado, nunca con datos del estudiante.
    r = _con_rol(entorno, ADMIN).get("/api/v1/riesgos/resumen-vista")
    _sin_ci_completa(r.text)


# ── Otros endpoints que devolvían codigo_estudiante ───────────────────────────

def test_alertas_del_cmi_sin_ci_completa(entorno):
    r = _con_rol(entorno, ADMIN).get("/api/v1/alertas")
    assert r.status_code == 200, r.text
    assert r.json()["total_alertas"] > 0
    _sin_ci_completa(r.text)
    codigos = {a["codigo_estudiante"] for a in r.json()["data"]}
    assert "••••190" in codigos


def test_catalogo_de_estudiantes_sin_ci_completa(entorno):
    cli = _con_rol(entorno, ADMIN)
    lista = cli.get("/api/v1/estudiantes")
    assert lista.status_code == 200, lista.text
    assert lista.json()["total"] == 3
    _sin_ci_completa(lista.text)
    detalle = cli.get("/api/v1/estudiantes/1")
    assert detalle.status_code == 200
    assert detalle.json()["codigo_estudiante"] == "••••190"
    _sin_ci_completa(detalle.text)


def test_cruce_entre_fuentes_sin_ci_completa(entorno):
    cli = _con_rol(entorno, ADMIN)
    uno = cli.get("/api/v1/catalogs/financial/cross-source-check/1")
    assert uno.status_code == 200, uno.text
    assert uno.json()["codigo_estudiante"] == "••••190"
    _sin_ci_completa(uno.text)
    lote = cli.get("/api/v1/catalogs/financial/cross-source-audit")
    assert lote.status_code == 200, lote.text
    _sin_ci_completa(lote.text)


def test_resolver_identidad_enmascara_el_codigo_devuelto(entorno):
    r = _con_rol(entorno, ADMIN).post("/api/v1/catalogs/financial/resolve-student", json={"ci": CI_1})
    assert r.status_code == 200, r.text
    assert r.json()["resuelto"] is True
    assert r.json()["codigo_estudiante"] == "••••190"


# ── Revelación del código de estudiante ─────────────────────────────────────────

@pytest.mark.parametrize("usuario", [ADMIN, FINANCIERO, DIRECTOR])
def test_revelar_codigo_con_rol_permitido_deja_una_fila(entorno, usuario):
    r = _con_rol(entorno, usuario).get("/api/v1/riesgos/estudiante/1/revelar", params={"campo": "codigo_estudiante"})
    assert r.status_code == 200, r.text
    assert r.json()["valor"] == CODIGO_1 and r.json()["campo"] == "codigo_estudiante"
    filas = _bitacora(entorno)
    assert len(filas) == 1
    assert usuario.username in filas[0].mensaje and "codigo_estudiante" in filas[0].mensaje
    # El valor real no se escribe en la bitácora.
    assert CODIGO_1 not in filas[0].mensaje
    assert CODIGO_1 not in json.dumps(filas[0].metadata_json)


def test_revelar_codigo_rol_no_permitido_403_y_sin_fila(entorno):
    r = _con_rol(entorno, AUDITOR).get("/api/v1/riesgos/estudiante/1/revelar", params={"campo": "codigo_estudiante"})
    assert r.status_code == 403
    assert CODIGO_1 not in r.text
    assert _bitacora(entorno) == []


def test_revelar_codigo_sin_token_401(entorno):
    r = TestClient(entorno.app).get("/api/v1/riesgos/estudiante/1/revelar", params={"campo": "codigo_estudiante"})
    assert r.status_code == 401
    assert _bitacora(entorno) == []


def test_revelar_ci_y_nombre_siguen_igual(entorno):
    cli = _con_rol(entorno, ADMIN)
    assert cli.get("/api/v1/riesgos/estudiante/2/revelar", params={"campo": "ci"}).json()["valor"] == CI_2
    assert cli.get("/api/v1/riesgos/estudiante/2/revelar", params={"campo": "nombre"}).json()["valor"] == "Maria Gomez Lima"
    assert cli.get("/api/v1/riesgos/estudiante/2/revelar", params={"campo": "otro"}).status_code == 422
    assert len(_bitacora(entorno)) == 2


def test_revelar_codigo_falla_cerrado_si_no_hay_bitacora(entorno):
    LogPipelineIngesta.__table__.drop(entorno.engine)
    r = _con_rol(entorno, ADMIN).get("/api/v1/riesgos/estudiante/1/revelar", params={"campo": "codigo_estudiante"})
    assert r.status_code == 500
    assert CODIGO_1 not in r.text


# ── Usuarios ────────────────────────────────────────────────────────────────────

def test_listado_de_usuarios_con_correo_enmascarado(entorno):
    r = _con_rol(entorno, ADMIN).get("/api/v1/users")
    assert r.status_code == 200, r.text
    assert CORREO_ANA not in r.text and CORREO_LUIS not in r.text
    assert "ana.quiroga" not in r.text and "luis.soto" not in r.text
    filas = {u["username"]: u for u in r.json()}
    assert filas["admin_qa"]["email"] == "••••@giragroup.bo"
    assert filas["luis_soto"]["role"] == "AUDITOR_CALIDAD"


def test_alta_y_edicion_no_devuelven_el_correo_completo_pero_lo_guardan(entorno):
    cli = _con_rol(entorno, ADMIN)
    alta = cli.post("/api/v1/users", json={"username": "nuevo_qa", "email": "nuevo.qa@giragroup.bo",
                                           "password": "x", "role": "AUDITOR_CALIDAD"})
    assert alta.status_code == 200, alta.text
    assert "nuevo.qa" not in alta.text
    nuevo_id = alta.json()["id"]
    entorno.db.expire_all()
    assert entorno.db.get(User, nuevo_id).email == "nuevo.qa@giragroup.bo"
    edicion = cli.put(f"/api/v1/users/{nuevo_id}", json={"email": "otro.qa@giragroup.bo"})
    assert edicion.status_code == 200 and "otro.qa" not in edicion.text
    entorno.db.expire_all()
    assert entorno.db.get(User, nuevo_id).email == "otro.qa@giragroup.bo"
    # Un correo repetido sigue rechazándose con el dato guardado completo.
    repetido = cli.post("/api/v1/users", json={"username": "otro_qa", "email": "otro.qa@giragroup.bo",
                                               "password": "x", "role": "AUDITOR_CALIDAD"})
    assert repetido.status_code == 400


def test_revelar_correo_admin_200_y_una_fila_en_la_bitacora(entorno):
    r = _con_rol(entorno, ADMIN).get("/api/v1/users/2/revelar-correo")
    assert r.status_code == 200, r.text
    cuerpo = r.json()
    assert cuerpo["valor"] == CORREO_LUIS
    assert cuerpo["valor_enmascarado"] == "••••@giragroup.bo"
    assert cuerpo["auditado"] is True
    filas = _bitacora(entorno)
    assert len(filas) == 1
    f = filas[0]
    assert f.modulo == "Usuarios" and f.nivel == "INFO"
    # Usuario que consulta, acción y cuenta consultada; nunca el valor.
    assert "admin_qa" in f.mensaje and "correo" in f.mensaje and "luis_soto" in f.mensaje and "#2" in f.mensaje
    assert f.metadata_json["id_cuenta"] == 2 and f.metadata_json["id_usuario"] == ADMIN.id
    assert "luis.soto" not in f.mensaje and "luis.soto" not in json.dumps(f.metadata_json)


def test_cada_revelacion_deja_su_propia_fila(entorno):
    cli = _con_rol(entorno, ADMIN)
    for _ in range(2):
        assert cli.get("/api/v1/users/2/revelar-correo").status_code == 200
    assert len(_bitacora(entorno)) == 2


@pytest.mark.parametrize("usuario", [AUDITOR, DIRECTOR, FINANCIERO])
def test_revelar_correo_otro_rol_403_y_sin_fila(entorno, usuario):
    r = _con_rol(entorno, usuario).get("/api/v1/users/2/revelar-correo")
    assert r.status_code == 403
    assert "luis.soto" not in r.text
    assert _bitacora(entorno) == []


def test_revelar_correo_sin_token_401(entorno):
    r = TestClient(entorno.app).get("/api/v1/users/2/revelar-correo")
    assert r.status_code == 401
    assert _bitacora(entorno) == []


def test_revelar_correo_cuenta_inexistente_404_y_sin_fila(entorno):
    r = _con_rol(entorno, ADMIN).get("/api/v1/users/999/revelar-correo")
    assert r.status_code == 404
    assert _bitacora(entorno) == []


def test_revelar_correo_falla_cerrado_si_no_hay_bitacora(entorno):
    LogPipelineIngesta.__table__.drop(entorno.engine)
    r = _con_rol(entorno, ADMIN).get("/api/v1/users/2/revelar-correo")
    assert r.status_code == 500
    assert "luis.soto" not in r.text
