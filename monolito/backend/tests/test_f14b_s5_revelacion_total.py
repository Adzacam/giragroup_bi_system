"""F14B-S5: todo campo censurado que ve el usuario se puede revelar por un endpoint auditado.

Cubre lo nuevo de S5 sobre el patrón de revelar_ci_registro: nombre y persona del padrón por separado (marcadores
nombre_a y nombre_b del motivo), línea original de una fila de texto preparado (raw), ejemplo de un grupo, valor
recibido de un aviso (AVISO-n) y los ids de alerta para revelar nombre y código en /admin/auditoria.

HTTP completo sobre SQLite en memoria (nunca la base viva). Sin token se usa la dependencia real y debe dar 401.
"""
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
from models.dim_origen import DimOrigenDocumental  # noqa: E402
from models.fact_financiero import FactSituacionFinanciera  # noqa: E402
from models.fact_rendimiento import FactRendimientoAcademico  # noqa: E402
from models.log_auditoria_nlp import LogAuditoriaNlp  # noqa: E402
from models.log_inconsistencia import LogInconsistencia  # noqa: E402
from models.staging_entidad import StagingEntidadNoResuelta  # noqa: E402
from models.staging_registro import StagingRegistroCrudo  # noqa: E402
from routers import dataops as d  # noqa: E402
from routers import kpis, riesgos  # noqa: E402
from services import cache_consultas  # noqa: E402
from services.revision_acciones_ejecutor import consultar_avisos  # noqa: E402
from services.revision_consulta import caso_guardado, grupos_publicos  # noqa: E402
from services.revision_formularios import construir_motivo_detalle, construir_motivo_partes  # noqa: E402

LINEA = ("NOMBRE COMPLETO: Ana Maria Perez | CI: 4892019 LP | CELULAR: 71234567 | "
         "DOCENTE: Carlos Rojas Vidal | CORREO: ana.perez@unifranz.edu.bo | MODULO: Finanzas 1")
LINEA_2 = "NOMBRE COMPLETO: Luis Soto | CI: 5551234 SC | MODULO: Finanzas 1"
NOMBRE_FUENTE = "Ana Maria Perez"
NOMBRE_PADRON = "Ana Maria Perez Quiroga"
CI_VALOR = "5551234 SC"

ADMIN = SimpleNamespace(id=1, username="admin_qa", role="ADMIN", is_active=True)
AUDITOR = SimpleNamespace(id=2, username="auditor_qa", role="AUDITOR_CALIDAD", is_active=True)
DIRECTOR = SimpleNamespace(id=3, username="director_qa", role="DIRECTOR_ACADEMICO", is_active=True)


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
    db.add(DimOrigenDocumental(id_documento=1, id_lote=77, tipo_fuente="ACTA", nombre_archivo="acta.xlsx"))
    db.add(StagingRegistroCrudo(id=10, id_documento=1, hoja="H1", texto_plano=f"{LINEA}\n{LINEA_2}"))
    db.add(StagingEntidadNoResuelta(
        id_staging=55, id_documento=1, tipo_entidad="ESTUDIANTE", texto_original=LINEA_2,
        ci_temporal=CI_VALOR, motivo="CI_NOMBRE_DISCORDANTE", mejor_candidato=NOMBRE_PADRON, score_fuzzy=62.0,
        payload_json={"raw_line": LINEA, "estudiante": NOMBRE_FUENTE},
    ))
    db.add(LogInconsistencia(id_inconsistencia=7, id_documento=1, fila_origen=3, campo_afectado="ci",
                             valor_recibido="4892019 LP", tipo_regla="CI_DUDOSA", severidad="ALTA",
                             estado_resolucion="PENDIENTE"))
    db.add(LogInconsistencia(id_inconsistencia=8, id_documento=1, fila_origen=4, campo_afectado="modulo",
                             valor_recibido="Finanzas 1", tipo_regla="POS_NO_EN_DIM_MODULO", severidad="ALTA",
                             estado_resolucion="PENDIENTE"))
    db.add(DimEstudiante(id_estudiante=1, nombre_completo="Juan Perez Rojas", codigo_estudiante="48920190", ci="48920190"))
    db.add(FactRendimientoAcademico(id_hecho_aca=1, id_estudiante=1, nota_final=55.0, incumplimiento_actividades_pct=45.0))
    db.add(FactSituacionFinanciera(id_hecho_fin=1, id_estudiante=1, cuotas_impagas=3, monto_deuda=900.0, estado_cartera="En Mora"))
    db.commit()

    app = FastAPI()
    for r in (d.router, riesgos.router, kpis.router):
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


def _url(registro, campo):
    return f"/api/v1/dataops/registro/{registro}/revelar-ci?campo={campo}"


def _bitacora(entorno):
    entorno.db.expire_all()
    return entorno.db.query(LogAuditoriaNlp).order_by(LogAuditoriaNlp.id_log).all()


# ── Motivo con marcadores por campo ─────────────────────────────────────────────

DATOS = {"ci": "5551234 SC", "nombre": "••••", "sugerencia": "••••"}


def test_motivo_en_trozos_lleva_un_marcador_por_nombre():
    partes = construir_motivo_partes("academico", "CI_NOMBRE_DISCORDANTE", DATOS)
    marcadores = [p for p in partes if "marcador" in p]
    assert [(m["marcador"], m["campo"]) for m in marcadores] == [("nombre_b", "sugerencia"), ("nombre_a", "nombre")]
    assert all(m["mascara"] == "••••" for m in marcadores)
    # Los trozos de texto nunca traen un nombre y, unidos con las máscaras, dan el mismo texto que el motivo de siempre.
    assert "".join(p.get("texto") or p["mascara"] for p in partes) == construir_motivo_detalle("academico", "CI_NOMBRE_DISCORDANTE", DATOS)


def test_motivo_sin_sugerencia_solo_trae_el_nombre_de_la_fuente():
    partes = construir_motivo_partes("academico", "CI_NOMBRE_DISCORDANTE", {"ci": "5551234", "nombre": "••••"})
    assert [p["marcador"] for p in partes if "marcador" in p] == ["nombre_a"]


@pytest.mark.parametrize("categoria,motivo", [("academico", "HOMONIMIA"), ("academico", "BAJA_CONFIANZA_IA"),
                                              ("rentabilidad", "CI_NOMBRE_DISCORDANTE")])
def test_motivos_sin_nombres_no_traen_marcadores(categoria, motivo):
    assert construir_motivo_partes(categoria, motivo, DATOS) is None


def test_caso_guardado_expone_los_marcadores_y_ningun_nombre(entorno):
    ent = entorno.db.query(StagingEntidadNoResuelta).get(55)
    doc = entorno.db.query(DimOrigenDocumental).get(1)
    caso = caso_guardado(ent, doc)
    assert [p["marcador"] for p in caso["motivo_partes"] if "marcador" in p] == ["nombre_b", "nombre_a"]
    texto = str(caso)
    for secreto in (NOMBRE_FUENTE, NOMBRE_PADRON, "Perez"):
        assert secreto not in texto
    assert "5551234" not in str(caso["motivo_partes"])


def test_caso_de_otro_motivo_no_trae_partes(entorno):
    ent = entorno.db.query(StagingEntidadNoResuelta).get(55)
    ent.motivo = "HOMONIMIA"
    entorno.db.commit()
    assert caso_guardado(ent, entorno.db.query(DimOrigenDocumental).get(1))["motivo_partes"] is None


# ── Nombre y persona del padrón, cada uno con su revelación ────────────────────

def test_cada_nombre_se_revela_por_separado_y_deja_su_fila(entorno):
    cli = _con_rol(entorno, AUDITOR)
    a = cli.get(_url("55", "nombre"))
    b = cli.get(_url("55", "sugerencia"))
    assert a.status_code == 200 and b.status_code == 200
    assert a.json()["valor"] == NOMBRE_FUENTE
    assert b.json()["valor"] == NOMBRE_PADRON
    filas = _bitacora(entorno)
    assert [f.correccion_humana.split(" ")[0] for f in filas] == ["REVELAR_NOMBRE_AUTORIZADO", "REVELAR_SUGERENCIA_AUTORIZADO"]
    for f in filas:
        assert NOMBRE_FUENTE not in f.texto_original and NOMBRE_PADRON not in f.texto_original
        assert NOMBRE_PADRON not in (f.prediccion_beto or "")


def test_revelar_nombre_ya_no_arrastra_otros_datos(entorno):
    cuerpo = _con_rol(entorno, ADMIN).get(_url("55", "nombre")).json()
    assert "sugerencia" not in cuerpo and "raw" not in cuerpo
    assert NOMBRE_PADRON not in str(cuerpo) and "4892019" not in str(cuerpo) and "71234567" not in str(cuerpo)
    assert len(_bitacora(entorno)) == 1


# ── Línea original de una fila de texto preparado ──────────────────────────────

def test_raw_de_una_fila_entrega_la_linea_completa_y_audita(entorno):
    r = _con_rol(entorno, ADMIN).get(_url("REG_10_1", "raw"))
    assert r.status_code == 200, r.text
    assert r.json()["valor"] == LINEA
    assert r.json()["auditado"] is True and r.json()["id_lote"] == 77
    filas = _bitacora(entorno)
    assert len(filas) == 1 and "REVELAR_RAW_AUTORIZADO (admin_qa)" in filas[0].correccion_humana
    assert LINEA not in filas[0].texto_original and "4892019" not in (filas[0].prediccion_beto or "")


def test_raw_cuenta_la_linea_dentro_de_su_bloque(entorno):
    assert _con_rol(entorno, AUDITOR).get(_url("REG_10_2", "raw")).json()["valor"] == LINEA_2


def test_raw_fuera_de_rango_o_ya_enmascarado_da_404_sin_bitacora(entorno):
    entorno.db.add(StagingRegistroCrudo(id=11, id_documento=1, texto_plano="NOMBRE: •••• | CI: ••••019"))
    entorno.db.commit()
    cli = _con_rol(entorno, ADMIN)
    assert cli.get(_url("REG_10_9", "raw")).status_code == 404
    assert cli.get(_url("REG_11_1", "raw")).status_code == 404
    assert _bitacora(entorno) == []


# ── Ejemplo de un grupo ─────────────────────────────────────────────────────────

def test_ejemplo_entrega_el_texto_del_caso_del_grupo(entorno):
    r = _con_rol(entorno, AUDITOR).get(_url("55", "ejemplo"))
    assert r.status_code == 200 and r.json()["valor"] == LINEA_2
    assert len(_bitacora(entorno)) == 1


def test_grupos_publicos_trae_id_ejemplo_y_ningun_dato(entorno):
    doc = entorno.db.query(DimOrigenDocumental).get(1)
    resp = grupos_publicos(entorno.db, [doc])
    grupo = next(g for g in resp["grupos"] if g["motivo"] == "CI_NOMBRE_DISCORDANTE")
    assert grupo["id_ejemplo"] == 55
    assert "Luis Soto" not in str(resp) and "5551234" not in str(resp)


# ── Valor recibido de un aviso ──────────────────────────────────────────────────

def test_aviso_enmascarado_se_marca_para_revelar(entorno):
    items = {i["id"]: i for i in consultar_avisos(entorno.db, [1])["items"]}
    assert items[7]["valor_enmascarado"] is True and "4892019" not in items[7]["valor_recibido"]
    # Un módulo no es un dato personal: sale tal cual y no ofrece botón.
    assert items[8]["valor_enmascarado"] is False and items[8]["valor_recibido"] == "Finanzas 1"


@pytest.mark.parametrize("usuario", [ADMIN, AUDITOR])
def test_revelar_valor_de_aviso_con_rol_permitido(entorno, usuario):
    r = _con_rol(entorno, usuario).get(_url("AVISO-7", "valor"))
    assert r.status_code == 200, r.text
    assert r.json()["valor"] == "4892019 LP" and r.json()["id_lote"] == 77
    filas = _bitacora(entorno)
    assert len(filas) == 1
    assert f"REVELAR_VALOR_AUTORIZADO ({usuario.username})" in filas[0].correccion_humana
    assert "AVISO-7" in filas[0].texto_original and "4892019" not in filas[0].texto_original


def test_revelar_valor_de_aviso_rol_no_permitido_403_sin_bitacora(entorno):
    r = _con_rol(entorno, DIRECTOR).get(_url("AVISO-7", "valor"))
    assert r.status_code == 403 and "4892019" not in r.text
    assert _bitacora(entorno) == []


def test_revelar_valor_de_aviso_sin_token_401(entorno):
    assert TestClient(entorno.app).get(_url("AVISO-7", "valor")).status_code == 401
    assert _bitacora(entorno) == []


def test_revelar_aviso_inexistente_u_otro_campo_da_404(entorno):
    cli = _con_rol(entorno, ADMIN)
    assert cli.get(_url("AVISO-999", "valor")).status_code == 404
    assert cli.get(_url("AVISO-7", "nombre")).status_code == 404
    assert cli.get(_url("7", "valor")).status_code == 404  # un id numérico no es un aviso
    assert _bitacora(entorno) == []


def test_revelar_aviso_ya_enmascarado_da_404(entorno):
    entorno.db.add(LogInconsistencia(id_inconsistencia=9, id_documento=1, campo_afectado="ci", valor_recibido="••••019",
                                     tipo_regla="CI_DUDOSA", severidad="ALTA", estado_resolucion="PENDIENTE"))
    entorno.db.commit()
    assert _con_rol(entorno, ADMIN).get(_url("AVISO-9", "valor")).status_code == 404


@pytest.mark.parametrize("registro,campo", [("AVISO-7", "valor"), ("REG_10_1", "raw"), ("55", "ejemplo")])
def test_bitacora_rota_da_500_y_no_entrega_el_dato(entorno, registro, campo):
    LogAuditoriaNlp.__table__.drop(entorno.engine)
    r = _con_rol(entorno, ADMIN).get(_url(registro, campo))
    assert r.status_code == 500
    assert "4892019" not in r.text and "Ana Maria" not in r.text and "Luis Soto" not in r.text


def test_campo_desconocido_da_422(entorno):
    assert _con_rol(entorno, ADMIN).get(_url("55", "contrasena")).status_code == 422


# ── Ids de la alerta para revelar nombre y código ──────────────────────────────

def test_alertas_traen_id_estudiante_y_no_traen_la_ci(entorno):
    r = _con_rol(entorno, ADMIN).get("/api/v1/alertas")
    assert r.status_code == 200, r.text
    datos = r.json()["data"]
    assert datos
    por_tipo = {a["tipo"]: a for a in datos}
    for tipo in ("ACADEMICO", "DESERCION", "FINANCIERO", "RIESGO_CRUZADO"):
        assert por_tipo[tipo]["id_estudiante"] == 1, tipo
    assert "48920190" not in r.text
    assert all("id_staging" in a for a in datos)


def test_alerta_de_calidad_trae_el_id_del_caso_de_staging(entorno):
    entorno.db.query(StagingEntidadNoResuelta).get(55).resuelto = False
    entorno.db.commit()
    datos = _con_rol(entorno, ADMIN).get("/api/v1/alertas").json()["data"]
    calidad = [a for a in datos if a["tipo"] == "DATAOPS_CALIDAD"]
    assert calidad and calidad[0]["id_staging"] == 55 and calidad[0]["id_estudiante"] is None


def test_id_estudiante_de_la_alerta_sirve_para_revelar_el_codigo(entorno):
    cli = _con_rol(entorno, ADMIN)
    datos = cli.get("/api/v1/alertas").json()["data"]
    id_est = next(a["id_estudiante"] for a in datos if a["tipo"] == "ACADEMICO")
    r = cli.get(f"/api/v1/riesgos/estudiante/{id_est}/revelar", params={"campo": "codigo_estudiante"})
    assert r.status_code == 200 and r.json()["valor"] == "48920190"
