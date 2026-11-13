"""F15-5: recarga en caliente del NER (motor falso, sin modelos reales ni base)."""
import hashlib
import threading
import time

import pytest

from pipeline.semantic.reentrenamiento.recarga import GestorModeloNER, verificar_token


def _modelo(dir_, contenido=b"pesos"):
    dir_.mkdir(parents=True, exist_ok=True)
    (dir_ / "config.json").write_text("{}")
    (dir_ / "model.safetensors").write_bytes(contenido)
    return hashlib.sha256(contenido).hexdigest()


class Activa:
    def __init__(self, fila):
        self.fila = fila

    def __call__(self):
        if isinstance(self.fila, Exception):
            raise self.fila
        return self.fila


def _gestor(tmp_path, activa, construir=None):
    sha_v2 = _modelo(tmp_path / "beto_local", b"v2")
    viejo = object()
    g = GestorModeloNER(
        viejo, "beto-v2", ruta_inicial=tmp_path / "beto_local", leer_activa=activa,
        construir=construir or (lambda ruta, version: ("motor", version)), base=tmp_path,
    )
    return g, viejo, sha_v2


def test_sin_cambio_calcula_sha_y_no_reconstruye(tmp_path):
    llamadas = []
    g, viejo, sha_v2 = _gestor(tmp_path, Activa(("beto-v2", "beto_local", None)), lambda r, v: llamadas.append(v))
    est = g.sincronizar()
    assert est["version"] == "beto-v2" and est["sha256"] == sha_v2 and g.motor() is viejo and not llamadas


def test_cambio_de_version_con_sha_correcto_cambia_el_motor(tmp_path):
    sha = _modelo(tmp_path / "v" / "beto-r1", b"r1")
    g, viejo, _ = _gestor(tmp_path, Activa(("beto-r1", "v/beto-r1", sha)))
    est = g.sincronizar()
    assert est["version"] == "beto-r1" and est["sha256"] == sha and est["error_recarga"] is None
    assert g.motor() == ("motor", "beto-r1")


def test_c5_4_sha_distinto_sigue_con_el_anterior_e_informa(tmp_path):
    _modelo(tmp_path / "v" / "beto-r1", b"r1")
    g, viejo, _ = _gestor(tmp_path, Activa(("beto-r1", "v/beto-r1", "0" * 64)))
    est = g.sincronizar()
    assert g.motor() is viejo and est["version"] == "beto-v2"
    assert "sha256" in est["error_recarga"] and "beto-r1" in est["error_recarga"]


def test_c5_5_ruta_inexistente_sigue_con_el_anterior_e_informa(tmp_path):
    g, viejo, _ = _gestor(tmp_path, Activa(("beto-r1", "v/no_existe", "a" * 64)))
    est = g.sincronizar()
    assert g.motor() is viejo and est["version"] == "beto-v2" and est["error_recarga"]


def test_ruta_nula_o_sin_fila_o_base_caida_no_cambian_nada(tmp_path):
    for fila in (("beto-r1", None, "a" * 64), None, RuntimeError("base caida")):
        g, viejo, _ = _gestor(tmp_path, Activa(fila))
        est = g.sincronizar()
        assert g.motor() is viejo and est["version"] == "beto-v2" and est["error_recarga"]


def test_si_el_motor_falla_al_cargar_sigue_el_anterior(tmp_path):
    sha = _modelo(tmp_path / "v" / "beto-r1", b"r1")

    def explota(ruta, version):
        raise RuntimeError("sin memoria")

    g, viejo, _ = _gestor(tmp_path, Activa(("beto-r1", "v/beto-r1", sha)), explota)
    est = g.sincronizar()
    assert g.motor() is viejo and "sin memoria" in est["error_recarga"]


def test_el_error_se_limpia_cuando_la_siguiente_lectura_cuadra(tmp_path):
    activa = Activa(None)
    g, viejo, _ = _gestor(tmp_path, activa)
    assert g.sincronizar()["error_recarga"]
    activa.fila = ("beto-v2", "beto_local", None)
    assert g.sincronizar()["error_recarga"] is None


def test_cambio_atomico_las_peticiones_en_curso_usan_el_motor_viejo(tmp_path):
    sha = _modelo(tmp_path / "v" / "beto-r1", b"r1")
    en_construccion, liberar = threading.Event(), threading.Event()

    def lento(ruta, version):
        en_construccion.set()
        assert liberar.wait(5)
        return ("motor", version)

    g, viejo, _ = _gestor(tmp_path, Activa(("beto-r1", "v/beto-r1", sha)), lento)
    hilo = threading.Thread(target=g.sincronizar)
    hilo.start()
    assert en_construccion.wait(5)
    t0 = time.perf_counter()
    assert g.motor() is viejo and g.estado()["version"] == "beto-v2"   # construyendo: nadie espera ni ve el nuevo
    assert time.perf_counter() - t0 < 0.5
    liberar.set()
    hilo.join(5)
    assert g.motor() == ("motor", "beto-r1") and g.estado()["version"] == "beto-r1"


def test_reversion_a_la_version_anterior(tmp_path):
    sha = _modelo(tmp_path / "v" / "beto-r1", b"r1")
    activa = Activa(("beto-r1", "v/beto-r1", sha))
    g, viejo, sha_v2 = _gestor(tmp_path, activa)
    g.sincronizar()
    activa.fila = ("beto-v2", "beto_local", sha_v2)
    est = g.sincronizar()
    assert est["version"] == "beto-v2" and est["sha256"] == sha_v2 and g.motor() == ("motor", "beto-v2")


def test_token_interno(monkeypatch):
    monkeypatch.delenv("PIPELINE_TOKEN_INTERNO", raising=False)
    assert verificar_token("x") is False                 # sin token configurado se rechaza todo
    monkeypatch.setenv("PIPELINE_TOKEN_INTERNO", "secreto")
    assert verificar_token("secreto") and not verificar_token("otro") and not verificar_token(None)


def test_configuracion_modelo_sigue_la_version_activa_con_cache_de_10_s(monkeypatch):
    from services import beto_integracion as bi

    monkeypatch.setattr(bi, "_cache_version_ner", {"valor": None, "hasta": 0.0})
    monkeypatch.setattr("services.confianza_service.MODELO", "beto-v2-f6")
    conf_v2 = bi.configuracion_modelo()                  # sin base de pruebas: cae a BETO_MODELO_VERSION
    assert conf_v2.startswith("beto-v2-f6|ner|")
    monkeypatch.setitem(bi._cache_version_ner, "valor", "beto-r1")
    monkeypatch.setitem(bi._cache_version_ner, "hasta", time.monotonic() + 10)
    assert bi.configuracion_modelo().startswith("beto-r1|ner|") and bi.configuracion_modelo() != conf_v2
    from services import confianza_service
    assert confianza_service.MODELO_INDICE == confianza_service.MODELO   # D1: el índice no sigue al NER
