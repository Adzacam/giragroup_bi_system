"""F14B-S1: texto plano y bandeja de revisión sin datos personales en claro.

HTTP completo sobre SQLite en memoria (nunca la base viva). Datos de prueba inventados: una CI de 7 a 9 dígitos,
un correo y un celular repartidos por rótulos distintos. Ninguna respuesta puede contener el valor completo;
el valor completo solo se obtiene por la revelación auditada (que sigue funcionando y deja una fila de bitácora).
"""
import csv
import io
import re
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from core.database import get_db  # noqa: E402
from core.security import get_current_user  # noqa: E402
from models.dim_estudiante import DimEstudiante  # noqa: E402
from models.dim_modulo import DimModulo  # noqa: E402
from models.dim_origen import DimOrigenDocumental  # noqa: E402
from models.dim_tiempo import DimTiempo  # noqa: E402
from models.fact_rendimiento import FactRendimientoAcademico  # noqa: E402
from models.log_auditoria_nlp import LogAuditoriaNlp  # noqa: E402
from models.log_inconsistencia import LogInconsistencia  # noqa: E402
from models.staging_entidad import StagingEntidadNoResuelta  # noqa: E402
from models.staging_registro import StagingRegistroCrudo  # noqa: E402
from routers import dataops as d  # noqa: E402
from services.dataops_privacy import texto_sin_personales  # noqa: E402

CI = "4892019"
CI_B = "7712345"
CI_C = "8912345"
CORREO = "ana.perez@unifranz.edu.bo"
CELULAR = "71234567"
NOMBRE = "Ana Maria Perez"
LINEA_1 = (f"NOMBRE COMPLETO: {NOMBRE} | CÉDULA DE IDENTIDAD: {CI} LP | CELULAR: {CELULAR} | "
           f"CORREO: {CORREO} | MODULO: Finanzas 1 | NOTA: 85")
LINEA_2 = f"POS-CI: {CI_B} | CI: {CI_B} LP | Estudiante {CI_C} | MODULO: Costos | NOTA: 70"
ADMIN = SimpleNamespace(id=1, username="admin_qa", role="ADMIN", is_active=True)
AUDITOR = SimpleNamespace(id=2, username="auditor_qa", role="AUDITOR_CALIDAD", is_active=True)
DIRECTOR = SimpleNamespace(id=3, username="director_qa", role="DIRECTOR_ACADEMICO", is_active=True)

ENDPOINTS = [
    "/api/v1/dataops/plain-text-records?doc_ids=1",
    "/api/v1/dataops/review-tray?doc_id=1&page_size=50",
    "/api/v1/dataops/review-tray?doc_id=1&page_size=50&vista=RESUELTOS",
    "/api/v1/dataops/review-tray/export?id_lote=77",
    "/api/v1/dataops/review-tray/avisos?id_lote=77&estado=TODOS",
    "/api/v1/dataops/review-tray/grupos?id_lote=77",
]
COMPLETOS = [CI, CI_B, CI_C, CORREO, CELULAR, "ana.perez@"]


@pytest.fixture()
def entorno(dw_sqlite):
    db = dw_sqlite
    db.add(DimOrigenDocumental(id_documento=1, id_lote=77, tipo_fuente="ACTA", nombre_archivo="acta.xlsx"))
    db.add(DimEstudiante(id_estudiante=1, nombre_completo=NOMBRE, ci=CI, codigo_estudiante=CI))
    db.add(DimEstudiante(id_estudiante=2, nombre_completo=f"Estudiante {CI_C}", ci=CI_C, codigo_estudiante=CI_C))
    db.add(DimModulo(id_modulo=1, nombre_modulo="Finanzas 1"))
    db.add(DimTiempo(id_tiempo=20241201, gestion=2024, fecha=date(2024, 12, 1)))
    db.add(StagingRegistroCrudo(id=10, id_documento=1, hoja="H1", texto_plano=f"{LINEA_1}\n{LINEA_2}"))
    # Caso guardado (entidad no resuelta): línea con CI, correo y celular; el resuelto sirve para la vista RESUELTOS.
    db.add(StagingEntidadNoResuelta(
        id_staging=55, id_documento=1, tipo_entidad="ESTUDIANTE", texto_original=LINEA_1,
        ci_temporal=CI, motivo="HOMONIMIA", mejor_candidato=NOMBRE,
        payload_json={
            "raw_line": LINEA_1, "estudiante": NOMBRE, "celular": CELULAR,
            "entities": [
                {"label": "ESTUDIANTE", "token": NOMBRE, "matchedCanonical": NOMBRE, "ci": CI, "canonicalId": f"EST-{CI}"},
                {"label": "DOCUMENTO / CI", "token": f"{CI} LP", "matchedCanonical": f"{CI} LP (Válido)", "canonicalId": CI},
                {"label": "CORREO", "token": CORREO},
                {"label": "CELULAR", "token": CELULAR},
            ],
            "beto_ents": [
                {"tipo": "CI", "texto": f"{CI} LP"},
                {"tipo": "CORREO", "texto": CORREO},
                {"tipo": "CELULAR", "texto": CELULAR},
                {"tipo": "ESTUDIANTE", "texto": NOMBRE},
            ],
        },
    ))
    db.add(StagingEntidadNoResuelta(
        id_staging=56, id_documento=1, tipo_entidad="ESTUDIANTE", texto_original=LINEA_2,
        ci_temporal=CI_B, motivo="CI_DUDOSA", resuelto=True, estado_resolucion="RESUELTO_HUMANO",
        payload_json={"raw_line": LINEA_2},
    ))
    # Hecho en revisión cuyo estudiante se llama «Estudiante <CI>».
    db.add(FactRendimientoAcademico(id_hecho_aca=1, id_estudiante=2, id_modulo=1, id_documento=1, id_tiempo=20241201,
                                    nota_final=90, nivel_confianza_ia=0.81, requiere_revision=True))
    db.add(LogInconsistencia(id_inconsistencia=1, id_documento=1, fila_origen=1, campo_afectado="correo",
                             valor_recibido=CORREO, tipo_regla="FORMATO", estado_resolucion="PENDIENTE"))
    db.add(LogInconsistencia(id_inconsistencia=2, id_documento=1, fila_origen=2, campo_afectado="observacion",
                             valor_recibido=f"escribio CI: {CI_B} y {CORREO}", tipo_regla="FORMATO", estado_resolucion="PENDIENTE"))
    db.add(LogInconsistencia(id_inconsistencia=3, id_documento=1, fila_origen=3, campo_afectado="ci",
                             valor_recibido=f"{CI} LP", tipo_regla="FORMATO", estado_resolucion="PENDIENTE"))
    db.commit()
    app = FastAPI()
    app.include_router(d.router)
    app.dependency_overrides[get_db] = lambda: db
    return SimpleNamespace(app=app, db=db)


def _con_rol(entorno, usuario):
    entorno.app.dependency_overrides[get_current_user] = lambda: usuario
    return TestClient(entorno.app)


def _bitacora(entorno):
    entorno.db.expire_all()
    return entorno.db.query(LogAuditoriaNlp).order_by(LogAuditoriaNlp.id_log).all()


def _sin_datos_completos(texto):
    for valor in COMPLETOS:
        assert valor not in texto, f"valor completo en la respuesta: {valor[:3]}***"
    # Número suelto de 7 a 9 dígitos; no cuenta dentro de un hash o un código alfanumérico (\w alrededor).
    assert not re.search(r"(?<![\w•])\d{7,9}(?!\w)", texto), "quedó una cédula o celular completo"
    assert not re.search(r"[\w.+-]+@[\w-]+\.[A-Za-z]{2,}", texto), "quedó un correo completo"
    assert NOMBRE not in texto


@pytest.mark.parametrize("usuario", [ADMIN, AUDITOR])
@pytest.mark.parametrize("url", ENDPOINTS)
def test_ninguna_respuesta_lleva_ci_correo_ni_celular_completos(entorno, usuario, url):
    r = _con_rol(entorno, usuario).get(url)
    assert r.status_code == 200, r.text[:300]
    _sin_datos_completos(r.text)


def test_plain_text_records_trae_las_mascaras(entorno):
    cuerpo = _con_rol(entorno, ADMIN).get(ENDPOINTS[0]).json()
    assert cuerpo["total"] == 2
    primero, segundo = cuerpo["data"]
    assert "CÉDULA DE IDENTIDAD: ••••019" in primero["rawText"]
    assert "CELULAR: ••••567" in primero["rawText"]
    assert "CORREO: ••••@••••" in primero["rawText"] or "CORREO: ••••" in primero["rawText"]
    assert "NOMBRE COMPLETO: ••••" in primero["rawText"]
    assert "MODULO: Finanzas 1" in primero["rawText"] and "NOTA: 85" in primero["rawText"]  # lo no personal no se toca
    assert "POS-CI: ••••345" in segundo["rawText"] and "CI: ••••345" in segundo["rawText"]
    assert "Estudiante ••••345" in segundo["rawText"]
    assert "••••019" in primero["texto_plano"] and "••••345" in primero["texto_plano"]
    assert primero["texto_plano"] == segundo["texto_plano"]
    for item in cuerpo["data"]:
        for e in item["entities"]:
            for k in ("token", "matchedCanonical", "ci", "canonicalId"):
                if e.get(k):
                    assert not re.search(r"(?<![\d•])\d{6,}", str(e[k])), (e.get("label"), k)
    est = next(e for e in primero["entities"] if e["label"] == "ESTUDIANTE")
    assert est["token"] == "••••" and est["matchedCanonical"] == "••••" and est["ci"] == "••••019"
    assert primero["relacion_semantica"]["estudiante"]["nombre"] == "••••"
    assert primero["relacion_semantica"]["estudiante"]["ci"].startswith("••••")
    assert primero["entities"] and primero["score_confianza"] is not None  # la forma de la respuesta no cambia


def test_review_tray_enmascara_que_vio_contexto_y_sugerencia(entorno):
    cuerpo = _con_rol(entorno, ADMIN).get(ENDPOINTS[1]).json()
    items = {i["id"]: i for i in cuerpo["items"]}
    caso = items[55]
    for campo in ("que_vio", "contexto_raw"):
        assert "CÉDULA DE IDENTIDAD: ••••019" in caso[campo]
        assert "CELULAR: ••••567" in caso[campo]
        assert "CORREO: ••••" in caso[campo]
    assert caso["sugerencia"] == "••••" and caso["estudiante"] == "••••"
    assert caso["ci_enmascarado"] == "••••019"
    textos_beto = {b["tipo"]: b["texto"] for b in caso["beto_ents"]}
    assert textos_beto["CI"].startswith("••••") and textos_beto["CORREO"] == "••••@••••"
    assert textos_beto["CELULAR"].startswith("••••") and textos_beto["ESTUDIANTE"] == "••••"
    hecho = items["HECHO-ACA-1"]
    assert hecho["estudiante"] == "••••" and hecho["sugerencia"] == "••••" and hecho["sugerencia_catalogo"] == "••••"
    assert hecho["que_vio"].startswith("•••• · Finanzas 1")
    assert hecho["un_clic"] is True and hecho["modulo_detectado"] == "Finanzas 1"  # la lógica no cambia


def test_exportacion_csv_enmascarada(entorno):
    r = _con_rol(entorno, AUDITOR).get(ENDPOINTS[3])
    assert r.status_code == 200
    filas = list(csv.reader(io.StringIO(r.text.lstrip("﻿")), delimiter=";"))
    assert len(filas) >= 3 and filas[0][:5] == ["Caso", "Área", "Motivo", "Estudiante", "Cédula protegida"]
    texto = "\n".join(";".join(f) for f in filas[1:])
    assert "••••" in texto
    assert "Estudiante ••••345" not in texto or CI_C not in texto


def test_avisos_valor_recibido_enmascarado(entorno):
    items = {i["id"]: i for i in _con_rol(entorno, ADMIN).get(ENDPOINTS[4]).json()["items"]}
    assert items[1]["valor_recibido"] == "••••@••••"
    assert "••••345" in items[2]["valor_recibido"] and "@" not in items[2]["valor_recibido"].replace("••••@••••", "")
    assert items[3]["valor_recibido"] == "••••019"
    assert items[1]["campo_afectado"] == "correo" and items[1]["acciones"]  # el aviso sigue accionable


@pytest.mark.parametrize("url", ENDPOINTS)
def test_rol_sin_permiso_da_403_y_sin_token_401(entorno, url):
    r = _con_rol(entorno, DIRECTOR).get(url)
    assert r.status_code == 403
    assert CI not in r.text and CORREO not in r.text
    entorno.app.dependency_overrides.pop(get_current_user, None)
    assert TestClient(entorno.app).get(url).status_code == 401


def test_la_revelacion_auditada_sigue_entregando_el_valor(entorno):
    cli = _con_rol(entorno, ADMIN)
    base = "/api/v1/dataops/registro/{}/revelar-ci?campo={}"
    esperado = [("REG_10_1", "ci", None), ("REG_10_1", "correo", CORREO), ("REG_10_1", "celular", CELULAR),
                ("REG_10_1", "nombre", NOMBRE), ("55", "sugerencia", NOMBRE), ("55", "raw", LINEA_1)]
    for registro, campo, valor in esperado:
        r = cli.get(base.format(registro, campo))
        assert r.status_code == 200, (registro, campo, r.text)
        cuerpo = r.json()
        assert cuerpo["auditado"] is True and cuerpo["valor"]
        if valor:
            assert cuerpo["valor"] == valor
    assert len(_bitacora(entorno)) == len(esperado)
    # El valor completo no queda en la bitácora.
    for fila in _bitacora(entorno):
        assert CORREO not in fila.texto_original and CELULAR not in (fila.prediccion_beto or "")


def test_revelar_nombre_y_ci_de_un_caso_de_hecho(entorno):
    """El nombre enmascarado de un hecho en revisión se obtiene por la misma revelación auditada."""
    cli = _con_rol(entorno, AUDITOR)
    r = cli.get("/api/v1/dataops/registro/HECHO-ACA-1/revelar-ci?campo=nombre")
    assert r.status_code == 200 and r.json()["valor"] == f"Estudiante {CI_C}"
    r = cli.get("/api/v1/dataops/registro/HECHO-ACA-1/revelar-ci?campo=ci")
    assert r.status_code == 200 and r.json()["valor"] == CI_C and r.json()["id_lote"] == 77
    assert len(_bitacora(entorno)) == 2
    assert cli.get("/api/v1/dataops/registro/HECHO-ACA-99/revelar-ci?campo=nombre").status_code == 404
    assert _con_rol(entorno, DIRECTOR).get("/api/v1/dataops/registro/HECHO-ACA-1/revelar-ci?campo=nombre").status_code == 403


@pytest.mark.parametrize("texto,visible", [
    ("Sin CI: perfil TEMP (estado B)", "Sin CI: perfil TEMP (estado B)"),
    ("Misma persona: registrar variante", "Misma persona: registrar variante"),
    ("FECHA: 20240115 | MONTO: 1.171.260 | Nombre del programa: Maestria", "20240115"),
])
def test_los_textos_de_la_interfaz_no_se_destruyen(texto, visible):
    assert visible in texto_sin_personales(texto, sueltos=True)


def test_texto_sin_personales_es_idempotente():
    una = texto_sin_personales(LINEA_1 + " | " + LINEA_2, sueltos=True)
    assert texto_sin_personales(una, sueltos=True) == una
