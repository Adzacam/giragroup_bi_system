"""F15-6: API del modelo BETO (C6.1 a C6.6). Corre SOLO contra la copia tmpfs (postgresql :55432); la llamada a pipeline va simulada.
Cada prueba deja la copia como estaba (beto-v2 activa, sin versiones ni tareas de prueba). Escribe docs/mediciones/f15_api.json."""
import json
import os
import statistics
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
RAIZ = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
os.environ.setdefault("DATABASE_URL", "sqlite://")

URL = os.environ["DATABASE_URL"]
es_copia = URL.startswith("postgresql") and "55432" in URL
pytestmark = pytest.mark.skipif(not es_copia, reason="requiere la copia tmpfs (postgresql :55432)")

if es_copia:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from sqlalchemy import text

    from core.database import SessionLocal
    from core.security import get_current_user
    from routers.dataops import router as dataops_router
    from services import beto_modelo_servicio as S

USUARIOS = {
    "ADMIN": SimpleNamespace(id=1, username="admin_general", role="ADMIN"),
    "AUDITOR": SimpleNamespace(id=2, username="auditor_dataops", role="AUDITOR_CALIDAD"),
    "OTRO": SimpleNamespace(id=4, username="analista_fin", role="ANALISTA_FINANCIERO"),
}
RESULTADOS = {}
BASE = "/api/v1/dataops/beto/modelo"


class FakeResp:
    def __init__(self, codigo=202, cuerpo=None):
        self.status_code, self._c = codigo, cuerpo or {}

    def json(self):
        return self._c


def _limpiar():
    with SessionLocal() as db:
        db.execute(text("DELETE FROM log_auditoria_nlp WHERE correccion_humana LIKE 'MODELO_BETO_%'"))
        db.execute(text("DELETE FROM app.beto_modelo_version WHERE version <> 'beto-v2'"))
        db.execute(text("DELETE FROM public.dataops_tarea WHERE tipo = 'ENTRENAMIENTO_BETO'"))
        db.execute(text("UPDATE app.beto_modelo_version SET activo = true, estado = 'PROMOVIDA', retirado_en = NULL "
                        "WHERE version = 'beto-v2'"))
        db.commit()


@pytest.fixture
def ctx(monkeypatch):
    _limpiar()
    S.vaciar_cache()
    actual = {"u": "ADMIN"}
    llamadas = []
    app = FastAPI()
    app.include_router(dataops_router)
    app.dependency_overrides[get_current_user] = lambda: USUARIOS[actual["u"]]
    health = {"version": "beto-v2"}

    def fake_get(ruta, timeout=3.0):
        return FakeResp(200, {"modelo_ner": {"version": health["version"]}})

    def fake_post(ruta, cuerpo=None, timeout=10.0):
        llamadas.append((ruta, cuerpo))
        if ruta == "/modelo/recargar":  # el worker lee la fila activa: simula que adopta la versión destino
            health["version"] = health.get("destino", health["version"])
        return FakeResp(202)

    ejemplos = {"n": 60}

    def fake_calc(db):
        return {"ids_por_ejemplo": [[1000 + i] for i in range(ejemplos["n"])],
                "por_etiqueta": {"PER_ESTUDIANTE": 40, "PER_DOCENTE": 5, "PROGRAMA": 10, "MODULO": 5},
                "descartados_por_motivo": {"duplicado": 3}, "sha256": f"{ejemplos['n']:064x}"}

    monkeypatch.setattr(S, "_post_pipeline", fake_post)
    monkeypatch.setattr(S, "_get_pipeline", fake_get)
    monkeypatch.setattr(S, "_calcular_ejemplos", fake_calc)
    monkeypatch.setenv("PIPELINE_TOKEN_INTERNO", "token-de-prueba")
    monkeypatch.setattr(S, "ESPERA_ACTIVAR_SEG", 1.5)
    yield SimpleNamespace(c=TestClient(app), como=lambda u: actual.__setitem__("u", u), llamadas=llamadas,
                          health=health, ejemplos=ejemplos, monkeypatch=monkeypatch)
    _limpiar()
    S.vaciar_cache()


def _sql(sql, **p):
    with SessionLocal() as db:
        r = db.execute(text(sql), p)
        out = r.fetchall() if r.returns_rows else None
        db.commit()
        return out


def _crear_version(version, estado, **extra):
    cols = {"version": version, "estado": estado, "activo": False, "es_version_tesis": False,
            "modelo_base": "dccuchile/bert-base-spanish-wwm-cased", **extra}
    marcas = ", ".join(f"CAST(:{k} AS jsonb)" if k in ("metricas", "puerta") else f":{k}" for k in cols)
    _sql(f"INSERT INTO app.beto_modelo_version ({', '.join(cols)}) VALUES ({marcas})", **cols)


def _bitacora(accion):
    return _sql("SELECT correccion_humana, usuario_auditor, prediccion_beto FROM log_auditoria_nlp "
                "WHERE correccion_humana LIKE :p ORDER BY id_log", p=f"MODELO_BETO_{accion}%")


# ── C6.1 ───────────────────────────────────────────────────────────────────────
def test_c61_admin_2xx_y_otros_roles_403(ctx):
    ctx.como("ADMIN")
    r = ctx.c.post(f"{BASE}/entrenar")
    assert r.status_code == 202 and r.json()["version"] == "beto-r1"
    tid = r.json()["id_tarea"]
    assert ctx.c.post(f"{BASE}/entrenamiento/{tid}/cancelar").status_code == 200
    _crear_version("beto-r5", "PROMOVIDA")
    ctx.health["destino"] = "beto-r5"
    assert ctx.c.post(f"{BASE}/activar", json={"version": "beto-r5"}).status_code == 200
    for u in ("AUDITOR", "OTRO"):
        ctx.como(u)
        assert ctx.c.post(f"{BASE}/entrenar").status_code == 403
        assert ctx.c.post(f"{BASE}/entrenamiento/1/cancelar").status_code == 403
        assert ctx.c.post(f"{BASE}/activar", json={"version": "beto-v2"}).status_code == 403
    ctx.como("AUDITOR")  # el auditor sí ve
    for ruta in ("estado", "versiones", "metricas"):
        assert ctx.c.get(f"{BASE}/{ruta}").status_code == 200
    ctx.como("OTRO")
    assert ctx.c.get(f"{BASE}/estado").status_code == 403
    RESULTADOS["c6_1"] = {"admin_entrenar": 202, "admin_cancelar": 200, "admin_activar": 200, "auditor_post": 403,
                          "otro_rol_post": 403, "auditor_get": 200, "otro_rol_get": 403, "cumple": True}


def test_activar_confirmado_cambia_la_fila(ctx):
    _crear_version("beto-r5", "PROMOVIDA")
    ctx.health["destino"] = "beto-r5"
    r = ctx.c.post(f"{BASE}/activar", json={"version": "beto-r5"})
    assert r.status_code == 200, r.text
    assert _sql("SELECT version, estado FROM app.beto_modelo_version WHERE activo") == [("beto-r5", "PROMOVIDA")]
    assert _sql("SELECT estado FROM app.beto_modelo_version WHERE version='beto-v2'") == [("PROMOVIDA",)]  # la tesis sigue PROMOVIDA
    assert ("/modelo/recargar", None) in ctx.llamadas


def test_activar_pipeline_no_confirma_revierte_y_503(ctx):
    _crear_version("beto-r5", "PROMOVIDA")  # health sigue informando beto-v2: nunca confirma
    r = ctx.c.post(f"{BASE}/activar", json={"version": "beto-r5"})
    assert r.status_code == 503
    assert _sql("SELECT version FROM app.beto_modelo_version WHERE activo") == [("beto-v2",)]
    assert _sql("SELECT estado, activo FROM app.beto_modelo_version WHERE version='beto-r5'") == [("PROMOVIDA", False)]
    assert "RECHAZADO_503" in _bitacora("ACTIVAR")[0][0]
    RESULTADOS["activar_503_revierte_fila"] = True


def test_activar_retirada_y_beto_v2_siempre(ctx):
    _crear_version("beto-r5", "PROMOVIDA")
    ctx.health["destino"] = "beto-r5"
    assert ctx.c.post(f"{BASE}/activar", json={"version": "beto-r5"}).status_code == 200
    ctx.health["destino"] = "beto-v2"
    assert ctx.c.post(f"{BASE}/activar", json={"version": "beto-v2"}).status_code == 200
    assert _sql("SELECT estado FROM app.beto_modelo_version WHERE version='beto-r5'") == [("RETIRADA",)]
    ctx.health["destino"] = "beto-r5"
    assert ctx.c.post(f"{BASE}/activar", json={"version": "beto-r5"}).status_code == 200  # una RETIRADA vuelve
    assert ctx.c.post(f"{BASE}/activar", json={"version": "beto-r5"}).json()["sin_cambio"] is True
    assert ctx.c.post(f"{BASE}/activar", json={"version": "beto-r77"}).status_code == 404


# ── C6.3 ───────────────────────────────────────────────────────────────────────
def test_c63_entrenar_con_n_menor_al_minimo_409(ctx):
    ctx.ejemplos["n"] = 49
    r = ctx.c.post(f"{BASE}/entrenar")
    assert r.status_code == 409 and "49 de 50" in r.json()["detail"]
    assert _sql("SELECT count(*) FROM public.dataops_tarea WHERE tipo='ENTRENAMIENTO_BETO'") == [(0,)]
    e = ctx.c.get(f"{BASE}/estado").json()
    assert e["puede_entrenar"] is False and "49 de 50" in e["razon"]
    ctx.ejemplos["n"] = 50
    S.vaciar_cache()
    assert ctx.c.post(f"{BASE}/entrenar").status_code == 202
    RESULTADOS["c6_3"] = {"n_49": 409, "n_50": 202, "motivo": "49 de 50 ejemplos para poder entrenar.", "cumple": True}


def test_entrenar_409_en_curso_y_conjunto_igual_no_promovida(ctx):
    assert ctx.c.post(f"{BASE}/entrenar").status_code == 202
    r = ctx.c.post(f"{BASE}/entrenar")
    assert r.status_code == 409 and "en curso" in r.json()["detail"]
    est = ctx.c.get(f"{BASE}/estado").json()
    assert est["entrenamiento"]["version"] == "beto-r1" and est["entrenamiento"]["epochs"] == 3
    tid = est["entrenamiento"]["id_tarea"]
    _sql("UPDATE public.dataops_tarea SET estado='COMPLETADA' WHERE id=:i", i=tid)
    _sql("UPDATE app.beto_modelo_version SET estado='NO_PROMOVIDA' WHERE version='beto-r1'")
    r = ctx.c.post(f"{BASE}/entrenar")  # mismo conjunto (sha) que el no promovido
    assert r.status_code == 409 and "beto-r1" in r.json()["detail"]
    ctx.ejemplos["n"] = 61  # conjunto distinto
    S.vaciar_cache()
    assert ctx.c.post(f"{BASE}/entrenar").status_code == 202
    assert _sql("SELECT version FROM app.beto_modelo_version ORDER BY id DESC LIMIT 1") == [("beto-r2",)]


def test_entrenar_pipeline_rechaza_o_cae(ctx):
    import requests as rq

    def rechaza(ruta, cuerpo=None, timeout=10.0):
        return FakeResp(409, {"detail": "Memoria libre insuficiente: 3.0 GiB (minimo 6 GiB)"})

    ctx.monkeypatch.setattr(S, "_post_pipeline", rechaza)
    r = ctx.c.post(f"{BASE}/entrenar")
    assert r.status_code == 409 and "Memoria" in r.json()["detail"]
    assert _sql("SELECT estado FROM app.beto_modelo_version WHERE version='beto-r1'") == [("ERROR",)]
    assert _sql("SELECT count(*) FROM public.dataops_tarea WHERE tipo='ENTRENAMIENTO_BETO' AND estado='EN_CURSO'") == [(0,)]

    def cae(ruta, cuerpo=None, timeout=10.0):
        raise rq.ConnectionError("x")

    ctx.monkeypatch.setattr(S, "_post_pipeline", cae)
    assert ctx.c.post(f"{BASE}/entrenar").status_code == 503


def test_cancelar_409_si_no_esta_en_curso(ctx):
    tid = ctx.c.post(f"{BASE}/entrenar").json()["id_tarea"]
    assert ctx.c.post(f"{BASE}/entrenamiento/{tid}/cancelar").status_code == 200
    assert _sql("SELECT estado FROM app.beto_modelo_version WHERE id_tarea=:i", i=tid) == [("CANCELADA",)]
    assert ctx.c.post(f"{BASE}/entrenamiento/{tid}/cancelar").status_code == 409
    assert ctx.c.post(f"{BASE}/entrenamiento/99999999/cancelar").status_code == 404


# ── C6.4 ───────────────────────────────────────────────────────────────────────
def test_c64_activar_no_promovida_cancelada_error_409(ctx):
    estados = ("NO_PROMOVIDA", "CANCELADA", "ERROR", "ENTRENANDO", "EVALUANDO")
    codigos = set()
    for i, est in enumerate(estados, start=11):
        _crear_version(f"beto-r{i}", est)
        codigos.add(ctx.c.post(f"{BASE}/activar", json={"version": f"beto-r{i}"}).status_code)
    assert codigos == {409}
    assert _sql("SELECT version FROM app.beto_modelo_version WHERE activo") == [("beto-v2",)]
    RESULTADOS["c6_4"] = {"estados_con_409": list(estados), "cumple": True}


# ── C6.5 ───────────────────────────────────────────────────────────────────────
def test_c65_cada_post_deja_una_fila_en_la_bitacora(ctx):
    n0 = _sql("SELECT count(*) FROM log_auditoria_nlp")[0][0]
    tid = ctx.c.post(f"{BASE}/entrenar").json()["id_tarea"]
    ctx.c.post(f"{BASE}/entrenar")  # 409
    ctx.c.post(f"{BASE}/entrenamiento/{tid}/cancelar")
    _crear_version("beto-r9", "NO_PROMOVIDA")
    ctx.c.post(f"{BASE}/activar", json={"version": "beto-r9"})  # 409
    ctx.como("AUDITOR")
    ctx.c.post(f"{BASE}/entrenar")  # 403: no llega a la acción, no escribe
    assert _sql("SELECT count(*) FROM log_auditoria_nlp")[0][0] - n0 == 4
    ent = _bitacora("ENTRENAR")
    assert len(ent) == 2 and ent[0][0] == "MODELO_BETO_ENTRENAR_OK (admin_general)" and ent[0][1] == 1 and ent[0][2] == "beto-r1"
    assert "RECHAZADO_409" in ent[1][0]
    can = _bitacora("CANCELAR")
    assert can[0][0] == "MODELO_BETO_CANCELAR_OK (admin_general)" and can[0][2] == "beto-r1"
    act = _bitacora("ACTIVAR")
    assert len(act) == 1 and "RECHAZADO_409" in act[0][0] and act[0][2] == "beto-r9"
    RESULTADOS["c6_5"] = {"posts_admin": 4, "filas_nuevas_en_bitacora": 4, "post_403_filas_nuevas": 0,
                          "campos": "usuario_auditor, accion, version (prediccion_beto), resultado", "cumple": True}


def test_la_bitacora_no_cuenta_como_correccion_humana():
    from services.auditoria_hitl import accion_de_auditoria, es_correccion_humana
    v = "MODELO_BETO_ENTRENAR_OK (admin_general)"
    assert es_correccion_humana(v) is False and accion_de_auditoria(v) == "Gestión del modelo BETO"
    assert es_correccion_humana("Descartado") is True


# ── C6.6 ───────────────────────────────────────────────────────────────────────
def test_c66_sin_texto_ni_nombres_ni_ids_staging(ctx):
    nombres = ["Zacarias Quispe Mamani", "Wilhelmina Catari Ugarte", "Oswaldo Choque Tarqui"]
    _crear_version("beto-r8", "NO_PROMOVIDA", ids_staging=[777001, 777002, 777003], f1_gold_estricto=0.97,
                   metricas=json.dumps({"gold_510": {"f1": 0.97}, "texto": nombres[0], "ejemplos": nombres,
                                        "layouts_5": {"f1": 0.9, "ids_staging": [777001]}}),
                   puerta=json.dumps({"pasa": False, "motivos": ["f1 menor"]}))
    # nombres reales de la bandeja de la copia: no deben salir jamás
    reales = [r[0] for r in _sql("SELECT DISTINCT texto_original FROM stg_entidad_no_resuelta WHERE texto_original IS NOT NULL "
                                 "AND length(texto_original) >= 8 LIMIT 300")]
    tid = ctx.c.post(f"{BASE}/entrenar").json()
    cuerpos = [ctx.c.get(f"{BASE}/{x}").text for x in ("estado", "versiones", "metricas", "metricas?version=beto-r8")]
    cuerpos.append(json.dumps(tid))
    cuerpos.append(ctx.c.post(f"{BASE}/entrenamiento/{tid['id_tarea']}/cancelar").text)
    cuerpos.append(ctx.c.post(f"{BASE}/activar", json={"version": "beto-r8"}).text)
    todo = "\n".join(cuerpos)
    assert all(n not in todo for n in nombres)
    assert "ids_staging" not in todo and "777001" not in todo
    assert not [t for t in reales if t in todo]
    est = json.loads(cuerpos[0])
    assert set(est["ejemplos_nuevos"]) == {"n", "minimo", "disponible", "por_etiqueta", "descartados_por_motivo"}
    RESULTADOS["c6_6"] = {"nombres_inventados": len(nombres), "textos_reales_de_la_copia_revisados": len(reales),
                          "apariciones": 0, "ids_staging_en_respuestas": 0, "respuestas_revisadas": len(cuerpos), "cumple": True}


# ── C6.2 (medición contra la copia) ────────────────────────────────────────────
def _p95(ms):
    return sorted(ms)[max(0, int(round(0.95 * len(ms))) - 1)]


def test_c62_estado_y_metricas_p95_menor_300ms(ctx):
    ctx.monkeypatch.undo()  # sin simulaciones: conteo real con el conversor sobre la copia si el entorno lo permite
    S.vaciar_cache()
    modo = "real"
    try:
        with SessionLocal() as db:
            S._calcular_ejemplos(db)
    except Exception as e:  # noqa: BLE001
        modo = f"simulado ({type(e).__name__})"
        ctx.monkeypatch.setattr(S, "_calcular_ejemplos", lambda db: {
            "ids_por_ejemplo": [[i] for i in range(60)], "por_etiqueta": {}, "descartados_por_motivo": {}, "sha256": "0" * 64})
    app = FastAPI()
    app.include_router(dataops_router)
    app.dependency_overrides[get_current_user] = lambda: USUARIOS["ADMIN"]
    c = TestClient(app)
    out = {}
    for ruta in ("estado", "metricas"):
        c.get(f"{BASE}/{ruta}")  # primera llamada: llena la cache
        ms = []
        for _ in range(100):
            t = time.perf_counter()
            r = c.get(f"{BASE}/{ruta}")
            ms.append((time.perf_counter() - t) * 1000)
            assert r.status_code == 200
        out[ruta] = {"llamadas": 100, "p50_ms": round(statistics.median(ms), 1), "p95_ms": round(_p95(ms), 1),
                     "max_ms": round(max(ms), 1)}
        assert out[ruta]["p95_ms"] < 300
    S.vaciar_cache()
    t = time.perf_counter()
    c.get(f"{BASE}/estado")
    out["estado_en_frio_ms"] = round((time.perf_counter() - t) * 1000, 1)
    RESULTADOS["c6_2"] = {**out, "conteo_ejemplos": modo, "cumple": True}


def test_zz_escribe_f15_api_json():
    esperados = {"c6_1", "c6_2", "c6_3", "c6_4", "c6_5", "c6_6"}
    if not esperados <= set(RESULTADOS):
        pytest.skip("la medicion completa necesita correr el archivo entero")
    salida = {"fase": "F15-6", "tipo": "api_beto_modelo",
              "fecha_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
              "base": {"copia": "beto_pg_tmpfs 127.0.0.1:55432 f14_copia", "pipeline": "simulado"},
              "criterios": {k: RESULTADOS[k] for k in sorted(esperados)},
              "extra": {k: v for k, v in RESULTADOS.items() if k not in esperados}}
    (RAIZ / "docs" / "mediciones" / "f15_api.json").write_text(json.dumps(salida, indent=2, ensure_ascii=False),
                                                              encoding="utf-8")
