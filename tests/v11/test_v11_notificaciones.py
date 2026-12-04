"""B8.1: los tres eventos de negocio llegan al canal con esquema completo y ruta valida del front.

Corre sobre la COPIA (TEST_DATABASE_URL); el canal se simula con un publicador en memoria
(el que alimenta el WebSocket del notifications-service).
"""
import os
import re
from pathlib import Path

import pytest

from services import eventos_negocio as ev
from tests.v11._cmi_cliente import copia_disponible

CLAVES = {"tipo", "titulo", "mensaje", "ruta", "filtros", "nivel", "creado_en"}
# FRONT_APP_JSX permite apuntar al router del front cuando el contenedor no monta frontend/
APP = Path(os.environ.get("FRONT_APP_JSX") or Path(__file__).resolve().parents[2] / "frontend" / "src" / "App.jsx")


def _rutas_front():
    if not APP.exists():
        pytest.skip("frontend/src/App.jsx no esta montado en el contenedor")
    paths = re.findall(r'<Route path="([^"]+)"', APP.read_text(encoding="utf-8"))
    return [re.compile("^/" + re.sub(r":\w+", r"[^/]+", p.strip("/")) + "$") for p in paths if p not in ("*", "/")]


def _valida(msg):
    assert set(msg) == CLAVES
    assert msg["tipo"] in ev.TIPOS and msg["nivel"] in ev.NIVELES
    assert isinstance(msg["filtros"], dict) and msg["titulo"] and msg["mensaje"] and msg["creado_en"]
    assert msg["ruta"].startswith("/")
    base = msg["ruta"].split("?")[0]
    assert any(r.match(base) for r in _rutas_front()), f"ruta inexistente en el front: {base}"


def _sem(**kv):
    return {c: {"nombre": n, "perspectiva": p, "semaforo": s, "gestion": 2026} for c, (n, p, s) in kv.items()}


def _emitir(antes, despues, **kw):
    canal = []
    args = dict(id_lote=7, solo_revision=False, registros=120, casos_revision=0)
    args.update(kw)
    ev.tras_consolidar(antes, leer=lambda: despues, enviar=canal.append, persistir=None, **args)
    return canal


def test_kpi_cambia_de_semaforo_un_evento_por_kpi():
    antes = _sem(**{"KPI-05": ("Recaudo mensual", "FINANCIERA", "AMBAR"),
                    "KPI-06": ("Captación", "CLIENTE", "VERDE"),
                    "KPI-07": ("Cartera", "FINANCIERA", "ROJO")})
    despues = _sem(**{"KPI-05": ("Recaudo mensual", "FINANCIERA", "ROJO"),
                      "KPI-06": ("Captación", "CLIENTE", "VERDE"),
                      "KPI-07": ("Cartera", "FINANCIERA", "VERDE")})
    kpis = [m for m in _emitir(antes, despues) if m["tipo"] == "kpi_semaforo"]
    assert len(kpis) == 2
    for m in kpis:
        _valida(m)
        assert "KPI-" not in m["mensaje"] and "KPI-" not in m["titulo"]
    k5 = next(m for m in kpis if m["filtros"]["kpi"] == "KPI-05")
    assert k5["ruta"] == "/cmi?perspectiva=FINANCIERA&kpi=KPI-05"
    assert "Recaudo mensual" in k5["mensaje"] and k5["nivel"] == "critico"
    assert k5["filtros"]["semaforo_anterior"] == "AMBAR" and k5["filtros"]["semaforo_nuevo"] == "ROJO"


def test_lote_listo_para_revision():
    msgs = [m for m in _emitir({}, {}, casos_revision=5) if m["tipo"] == "lote_revision"]
    assert len(msgs) == 1
    _valida(msgs[0])
    assert msgs[0]["ruta"] == "/dataops/lote/7/revision" and msgs[0]["filtros"] == {"id_lote": 7, "casos": 5}


def test_carga_consolidada():
    msgs = [m for m in _emitir({}, {}) if m["tipo"] == "carga_consolidada"]
    assert len(msgs) == 1
    _valida(msgs[0])
    assert msgs[0]["filtros"]["registros"] == 120


def test_fase_a_solo_emite_lote_revision():
    canal = _emitir({}, {}, solo_revision=True, casos_revision=3)
    assert [m["tipo"] for m in canal] == ["lote_revision"]


def test_si_el_envio_falla_no_se_propaga():
    def roto(_):
        raise ConnectionError("notifications-service caido")
    out = ev.tras_consolidar({}, id_lote=1, solo_revision=False, registros=1, casos_revision=1,
                             leer=lambda: {}, enviar=roto, persistir=None)
    assert {m["tipo"] for m in out} == {"carga_consolidada", "lote_revision"}
    assert ev.publicar(out[0], enviar=roto, persistir=None) is False


def test_construir_evento_rechaza_ruta_invalida():
    with pytest.raises(ValueError):
        ev.construir_evento("kpi_semaforo", "t", "m", "cmi", {}, "info")


@pytest.mark.skipif(not copia_disponible(), reason="sin copia v11_copia")
def test_lectura_real_de_semaforos_en_la_copia():
    lectura = ev.leer_semaforos()
    assert lectura, "bi.vw_cmi_scorecard sin filas en la gestion vigente"
    codigo, fila = next(iter(lectura.items()))
    assert codigo.startswith("KPI-") and {"nombre", "perspectiva", "semaforo", "gestion"} <= set(fila)
    despues = {c: dict(f) for c, f in lectura.items()}
    despues[codigo]["semaforo"] = "ROJO" if fila["semaforo"] != "ROJO" else "VERDE"
    kpis = [m for m in _emitir(lectura, despues) if m["tipo"] == "kpi_semaforo"]
    assert len(kpis) == 1
    _valida(kpis[0])
