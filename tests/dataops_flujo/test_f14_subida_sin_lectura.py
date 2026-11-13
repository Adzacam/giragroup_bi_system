"""F14-F1: la subida deja el lote «listo para analizar» y no arranca LECTURA_BETO salvo `iniciar_lectura=true`."""
from io import BytesIO

import pytest
from fastapi import BackgroundTasks, FastAPI
from fastapi.testclient import TestClient
from starlette.datastructures import Headers, UploadFile

from models.lote import Lote
from routers import dataops
from routers.dataops import ingesta
from tests.dataops_parches import parchear

CSV = "Nombre Completo,Cédula de Identidad,Ciudad\nAdriano Daza Camargo,CI-4892019,Cochabamba\n".encode("utf-8")


@pytest.fixture
def subida(dw_sqlite, monkeypatch, tmp_path):
    """Base SQLite en memoria; el seguimiento de tareas se aísla de la DW real y registra los tipos creados."""
    parchear(monkeypatch, "LANDING_DIR", str(tmp_path))
    creadas = []
    for metodo in ("avanzar", "terminar", "fallar"):
        monkeypatch.setattr(dataops.tareas_dataops, metodo, lambda *a, **kw: None)
    monkeypatch.setattr(dataops.tareas_dataops, "ultima", lambda *a, **kw: None)
    monkeypatch.setattr(dataops.tareas_dataops, "esta_cancelada", lambda *a, **kw: False)
    monkeypatch.setattr(dataops.tareas_dataops, "crear", lambda tipo, *a, **kw: creadas.append(tipo) or len(creadas))
    evaluadas = []
    monkeypatch.setattr(ingesta, "_evaluar_lote_en_segundo_plano", lambda *a, **kw: evaluadas.append(a))
    return dw_sqlite, creadas, evaluadas


def _archivo(nombre="inscripciones.csv"):
    return UploadFile(file=BytesIO(CSV), filename=nombre, headers=Headers({"content-type": "text/csv"}))


def _subir_directo(db, **extra):
    tareas = BackgroundTasks()
    res = dataops.upload_batch(files=[_archivo()], source_types=["ADMISION"], tipos_fuente=["ADMISION"], tipos_escala=None,
                               archivos_meta=None, institucion="GiraGroup Posgrado", periodo=None, tipo_escala_global=None,
                               background_tasks=tareas, db=db, **extra)
    return res, tareas


def test_subida_sin_parametro_no_crea_lectura_beto(subida):
    db, creadas, evaluadas = subida
    res, tareas = _subir_directo(db)
    assert res.archivos_exitosos == 1
    assert creadas == ["INGESTA"] and "LECTURA_BETO" not in creadas
    assert tareas.tasks == [] and evaluadas == []
    assert db.query(Lote).filter_by(id_lote=res.id_lote).one().estado == "PROCESADO"


def test_subida_con_iniciar_lectura_crea_una_lectura_beto(subida):
    db, creadas, _ = subida
    res, tareas = _subir_directo(db, iniciar_lectura=True)
    assert res.archivos_exitosos == 1
    assert creadas.count("LECTURA_BETO") == 1
    assert [t.func for t in tareas.tasks] == [ingesta._evaluar_lote_en_segundo_plano]


def test_subida_con_iniciar_lectura_false_explicito_no_la_crea(subida):
    db, creadas, _ = subida
    _subir_directo(db, iniciar_lectura=False)
    assert "LECTURA_BETO" not in creadas


@pytest.mark.parametrize("enviar, esperadas", [
    ({}, 0),
    ({"params": {"iniciar_lectura": "false"}}, 0),
    ({"params": {"iniciar_lectura": "true"}}, 1),
    ({"data": {"iniciar_lectura": "true"}}, 1),
    ({"data": {"iniciar_lectura": "false"}}, 0),
])
def test_http_query_y_form_de_iniciar_lectura(subida, enviar, esperadas):
    """Sobre HTTP real (router sin autenticación): sin parámetro 0 tareas; con query o form `true`, 1."""
    from core.database import get_db
    db, creadas, _ = subida
    app = FastAPI()
    app.include_router(ingesta.router)
    app.dependency_overrides[get_db] = lambda: db
    cliente = TestClient(app)
    datos = {"tipos_fuente": ["ADMISION"], "institucion": "GiraGroup Posgrado", **enviar.get("data", {})}
    r = cliente.post("/upload-batch", files=[("files", ("inscripciones.csv", CSV, "text/csv"))],
                     data=datos, params=enviar.get("params"))
    assert r.status_code == 200, r.text
    assert r.json()["archivos_exitosos"] == 1
    assert creadas.count("LECTURA_BETO") == esperadas


def test_el_inicio_manual_existe_y_crea_la_lectura(subida, monkeypatch):
    """El botón del Paso 2 usa POST /lote/{id}/iniciar-lectura: tras una subida sin lectura crea 1 tarea LECTURA_BETO."""
    from routers.dataops import lectura
    db, creadas, _ = subida
    res, _ = _subir_directo(db)
    assert "LECTURA_BETO" not in creadas

    monkeypatch.setattr(lectura, "_asegurar_lote_editable", lambda *a, **kw: None)
    monkeypatch.setattr(lectura, "_evaluacion_lectura", lambda *a, **kw: None)
    monkeypatch.setattr(lectura.tareas_dataops, "ultima_en_sesion", lambda *a, **kw: None)
    monkeypatch.setattr(lectura.tareas_dataops, "crear_en_sesion", lambda _db, tipo, *a, **kw: creadas.append(tipo) or 99)
    monkeypatch.setattr(lectura.tareas_dataops, "obtener", lambda tid: {"id": tid, "estado": "EN_CURSO"})
    tareas = BackgroundTasks()
    out = lectura.iniciar_lectura_lote(res.id_lote, tareas, db)
    assert out["status"] == "processing"
    assert creadas.count("LECTURA_BETO") == 1
    assert [t.func for t in tareas.tasks] == [lectura._evaluar_lote_en_segundo_plano]
