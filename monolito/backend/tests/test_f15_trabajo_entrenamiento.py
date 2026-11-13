"""F15-3: trabajo de entrenamiento en segundo plano. Sin entrenar BERT real: modelo diminuto o funciones falsas.

Cubre C3.1 (mismo training_info sin ganchos), C3.3 (409 por entrenamiento en curso), C3.4 (cancelar), C3.5 (recuperar
interrumpidas, incluso matando un proceso real) y C3.6 (ningun texto de ejemplos en disco ni en logs). Todo con SQLite en
memoria y nombres inventados: no toca la base viva. La corrida real (C3.2) va en F15-9.
"""
import json
import math
import os
import shutil
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.pool import StaticPool

RAIZ = Path(__file__).resolve().parents[2]
for _p in (RAIZ, RAIZ / "backend"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

import torch  # noqa: E402
from transformers import BertConfig, BertForTokenClassification, BertTokenizerFast  # noqa: E402

from scripts import entrenar_beto_robusto as E  # noqa: E402
from pipeline.semantic.reentrenamiento import trabajo as T  # noqa: E402

NOMBRE = "Zoraida Quintanilla Bermudo"          # nombres inventados (centinelas de fuga)
LINEA = f"ESTUDIANTE: {NOMBRE} | PROGRAMA: Diplomado Inventado en Cosas | MODULO: Modulo 3"
ENTS = [{"label": "ESTUDIANTE", "token": NOMBRE, "fuente_resolucion": "BETO"},
        {"label": "PROGRAMA", "token": "Diplomado Inventado en Cosas", "fuente_resolucion": "ENCABEZADO"},
        {"label": "MODULO", "token": "Modulo 3", "fuente_resolucion": "FUZZY"}]
CENTINELAS = ("Zoraida", "Quintanilla", "Bermudo", "Diplomado Inventado")


# ── Modelo diminuto ─────────────────────────────────────────────────────────────
def _vocab(dest: Path) -> Path:
    base = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]"]
    letras = list("abcdefghijklmnopqrstuvwxyz0123456789") + list(":|.,-_/()")
    dest.write_text("\n".join(base + letras + ["##" + c for c in letras]), encoding="utf-8")
    return dest


@pytest.fixture
def modelo_diminuto(tmp_path, monkeypatch):
    tok = BertTokenizerFast(vocab_file=str(_vocab(tmp_path / "vocab.txt")), do_lower_case=True)
    cfg = BertConfig(vocab_size=tok.vocab_size, hidden_size=16, num_hidden_layers=1, num_attention_heads=2,
                     intermediate_size=32, max_position_embeddings=128, num_labels=len(E.LABEL_LIST),
                     id2label=E.ID2LABEL, label2id=E.LABEL2ID)

    class _Tok:
        @staticmethod
        def from_pretrained(nombre, **kw):
            return tok

    class _Mod:
        @staticmethod
        def from_pretrained(nombre, **kw):
            if os.path.isdir(str(nombre)):
                return BertForTokenClassification.from_pretrained(str(nombre))
            return BertForTokenClassification(cfg)

    monkeypatch.setattr(E, "AutoTokenizer", _Tok)
    monkeypatch.setattr(E, "AutoModelForTokenClassification", _Mod)
    return tok


def _linea_corpus(i: int, nombre: str) -> dict:
    texto = f"ESTUDIANTE: {nombre} | MODULO: Modulo {i}"
    a = texto.index(nombre)
    m = texto.index(f"Modulo {i}")
    return {"texto": texto, "spans": [{"tipo": "PER_ESTUDIANTE", "start": a, "end": a + len(nombre)},
                                       {"tipo": "MODULO", "start": m, "end": m + len(f"Modulo {i}")}]}


@pytest.fixture
def datos(tmp_path):
    d = tmp_path / "datos"
    d.mkdir()
    for archivo, n in (("train_robusto.jsonl", 40), ("dev_robusto.jsonl", 8), ("test_gold_real.jsonl", 8)):
        filas = [_linea_corpus(i, f"Persona{i} Apellido{i}") for i in range(n)]
        (d / archivo).write_text("\n".join(json.dumps(f) for f in filas), encoding="utf-8")
    return d


def _info_estable(ruta: Path) -> dict:
    info = json.loads((ruta / "training_info.json").read_text(encoding="utf-8"))
    for k in ("timestamp", "train_duration_sec", "output_dir", "command"):
        info.pop(k, None)
    for h in info["epoch_history"]:
        h.pop("time_sec", None)
    return info


CLAVES_TRAINING_INFO = {
    "status", "timestamp", "model_base", "output_dir", "epochs", "best_epoch", "learning_rate", "weight_decay",
    "batch_size", "max_length", "seed", "train_size", "dev_size", "test_gold_size", "classes", "best_dev_f1",
    "train_duration_sec", "device", "determinism", "selection", "saved_epoch", "training_dtype", "command", "versions",
    "sha256", "epoch_history"}


# ── C3.1 · sin ganchos, el mismo comportamiento ─────────────────────────────────
def test_c3_1_sin_ganchos_mismo_training_info(tmp_path, datos, modelo_diminuto):
    E.entrenar_beto(datos_dir=str(datos), salida=str(tmp_path / "a"), epochs=1)
    E.entrenar_beto(datos_dir=str(datos), salida=str(tmp_path / "b"), epochs=1,
                    ejemplos_extra=None, al_progreso=None, debe_cancelar=None, hilos=None)
    ia = json.loads((tmp_path / "a" / "training_info.json").read_text(encoding="utf-8"))
    assert set(ia) == CLAVES_TRAINING_INFO                      # ni claves nuevas ni faltantes
    assert ia["determinism"]["cpu_threads"] == 1 and ia["train_size"] == 40 and ia["dev_size"] == 8
    assert _info_estable(tmp_path / "a") == _info_estable(tmp_path / "b")  # incluye el sha256 del modelo (semilla fija)
    assert (tmp_path / "a" / "metricas_ner_robusto.json").exists()


def test_c3_1_ganchos_inocuos_no_cambian_el_resultado(tmp_path, datos, modelo_diminuto):
    E.entrenar_beto(datos_dir=str(datos), salida=str(tmp_path / "a"), epochs=1)
    eventos = []
    E.entrenar_beto(datos_dir=str(datos), salida=str(tmp_path / "b"), epochs=1, hilos=1,
                    al_progreso=lambda *a: eventos.append(a), debe_cancelar=lambda: False)
    assert _info_estable(tmp_path / "a") == _info_estable(tmp_path / "b")
    fases = [e[0] for e in eventos]
    assert fases.count("entrenando") == math.ceil(40 / 16) and fases.count("epoca_cerrada") == 1
    assert "evaluacion_final" in fases and fases[-1] == "evaluando_final"
    cerrada = next(e for e in eventos if e[0] == "epoca_cerrada")
    assert set(cerrada[4]) == {"epochs", "train_loss", "dev_loss", "dev_f1", "time_sec"}


def test_ejemplos_extra_se_suman_a_train_y_no_tocan_el_disco(tmp_path, datos, modelo_diminuto):
    extra = [{"texto": LINEA, "spans": [{"tipo": "PER_ESTUDIANTE", "start": LINEA.index(NOMBRE),
                                         "end": LINEA.index(NOMBRE) + len(NOMBRE)}]}] * 3
    E.entrenar_beto(datos_dir=str(datos), salida=str(tmp_path / "v"), epochs=1, ejemplos_extra=extra)
    info = json.loads((tmp_path / "v" / "training_info.json").read_text(encoding="utf-8"))
    assert info["train_size"] == 43 and info["ejemplos_extra"]["n"] == 3
    # C3.6: ningun archivo de la corrida (ni del directorio temporal) contiene el texto de los ejemplos
    for f in tmp_path.rglob("*"):
        if f.is_file() and f.name != "vocab.txt":
            contenido = f.read_bytes()
            assert not any(c.encode() in contenido for c in CENTINELAS), f.name


def test_c3_4_cancelar_lanza_excepcion_y_no_guarda_nada(tmp_path, datos, modelo_diminuto):
    llamadas = {"n": 0}

    def cancelar():
        llamadas["n"] += 1
        return llamadas["n"] > 2  # tras 2 pasos

    with pytest.raises(E.EntrenamientoCancelado):
        E.entrenar_beto(datos_dir=str(datos), salida=str(tmp_path / "c"), epochs=2, debe_cancelar=cancelar)
    assert not (tmp_path / "c").exists()


# ── Base SQLite con los esquemas `public` y `app` ───────────────────────────────
@pytest.fixture
def eng():
    e = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})

    @event.listens_for(e, "connect")
    def _adjuntar(conn, _):
        conn.execute("ATTACH DATABASE ':memory:' AS app")
        conn.execute("ATTACH DATABASE ':memory:' AS public")

    with e.begin() as c:
        c.execute(text("""CREATE TABLE public.dataops_tarea (id INTEGER PRIMARY KEY AUTOINCREMENT, tipo TEXT NOT NULL,
            id_lote INTEGER, estado TEXT NOT NULL DEFAULT 'EN_CURSO', total INTEGER NOT NULL DEFAULT 0,
            procesados INTEGER NOT NULL DEFAULT 0, resultado TEXT, error TEXT, iniciado_por TEXT,
            iniciado_en TEXT DEFAULT CURRENT_TIMESTAMP, actualizado_en TEXT DEFAULT CURRENT_TIMESTAMP,
            terminado_en TEXT, eventos TEXT)"""))
        c.execute(text("""CREATE TABLE app.beto_modelo_version (id INTEGER PRIMARY KEY AUTOINCREMENT,
            version TEXT UNIQUE NOT NULL, estado TEXT NOT NULL, activo BOOLEAN NOT NULL DEFAULT 0,
            es_version_tesis BOOLEAN NOT NULL DEFAULT 0, ruta_modelo TEXT, sha256_modelo TEXT,
            modelo_base TEXT DEFAULT 'dccuchile/bert-base-spanish-wwm-cased', version_padre TEXT, id_tarea INTEGER,
            n_train_base INTEGER, n_ejemplos_hitl INTEGER, ids_staging TEXT, sha256_ejemplos TEXT, hiperparametros TEXT,
            epoch_history TEXT, best_epoch INTEGER, best_dev_f1 REAL, f1_gold_estricto REAL, f1_referencia REAL,
            metricas TEXT, puerta TEXT, fuente_metricas TEXT, creado_por TEXT, creado_en TEXT DEFAULT CURRENT_TIMESTAMP,
            promovido_por TEXT, promovido_en TEXT, retirado_en TEXT)"""))
        c.execute(text("INSERT INTO app.beto_modelo_version (version, estado, activo, es_version_tesis, ruta_modelo, "
                       "f1_gold_estricto) VALUES ('beto-v2', 'PROMOVIDA', 1, 1, 'pipeline/semantic/beto_local', 0.979552)"))
        c.execute(text("CREATE TABLE staging_registros_crudos (id INTEGER PRIMARY KEY, texto_plano TEXT, n_filas INTEGER)"))
        c.execute(text("CREATE TABLE stg_entidad_no_resuelta (id_staging INTEGER PRIMARY KEY, tipo_entidad TEXT, "
                       "estado_resolucion TEXT, texto_original TEXT, mejor_candidato TEXT, payload_json TEXT, "
                       "registro_origen_id INTEGER, resuelto BOOLEAN)"))
        c.execute(text("INSERT INTO staging_registros_crudos VALUES (1, NULL, 1)"))
        p = json.dumps({"raw_line": LINEA, "entities": ENTS, "accion_aplicada": "VINCULAR_PERSONA"})
        c.execute(text("INSERT INTO stg_entidad_no_resuelta VALUES (10,'ESTUDIANTE','RESUELTO_HUMANO',:t,NULL,:p,1,1)"),
                  {"t": LINEA, "p": p})
    return e


def _nueva_tarea(eng, minutos_atras: int = 0) -> int:
    with eng.begin() as c:
        tid = c.execute(text("INSERT INTO public.dataops_tarea (tipo, actualizado_en) VALUES ('ENTRENAMIENTO_BETO', "
                             "datetime('now', :d))"), {"d": f"-{minutos_atras} minutes"}).lastrowid
    return tid


def _fila(eng, version):
    with eng.connect() as c:
        r = c.execute(text("SELECT * FROM app.beto_modelo_version WHERE version = :v"), {"v": version}).first()
    return dict(r._mapping) if r else None


def _tarea(eng, tid):
    with eng.connect() as c:
        return dict(c.execute(text("SELECT * FROM public.dataops_tarea WHERE id = :i"), {"i": tid}).first()._mapping)


@pytest.fixture
def entorno(tmp_path, datos, monkeypatch):
    base = tmp_path / "versiones"
    monkeypatch.setenv("BETO_VERSIONES_DIR", str(base))
    monkeypatch.setenv("BETO_DATOS_DIR", str(datos))
    monkeypatch.delenv("BETO_LOCK_FD", raising=False)
    return base


def entrenar_falso(pasos_por_epoca=None, epocas_ok=True, alto=None):
    """Imita a entrenar_beto: respeta los ganchos, escribe el modelo y training_info.json; `alto(epoch, paso)` permite
    simular acciones externas (p. ej. que la API cancele) a mitad del entrenamiento."""
    def _f(*, datos_dir, salida, epochs, solo_dev, ejemplos_extra, al_progreso, debe_cancelar, hilos):
        assert ejemplos_extra and "texto" in ejemplos_extra[0]
        n = 40 + len(ejemplos_extra)
        pasos = -(-n // 16)
        Path(salida).mkdir(parents=True)
        hist = []
        for ep in range(1, epochs + 1):
            for p in range(1, pasos + 1):
                if debe_cancelar():
                    shutil.rmtree(salida, ignore_errors=True)
                    raise E.EntrenamientoCancelado()
                al_progreso("entrenando", ep, p, pasos, {"loss": 0.5})
                if alto:
                    alto(ep, p)
            hist.append({"epoch": ep, "train_loss": 0.4 / ep, "dev_loss": 0.3 / ep, "dev_f1": 0.8 + 0.05 * ep, "time_sec": 2.0})
            al_progreso("epoca_cerrada", ep, pasos, pasos, {"epochs": epochs, **{k: hist[-1][k] for k in
                        ("train_loss", "dev_loss", "dev_f1", "time_sec")}})
        (Path(salida) / "model.safetensors").write_bytes(b"pesos-falsos")
        (Path(salida) / "training_info.json").write_text(json.dumps(
            {"epoch_history": hist, "best_epoch": epochs, "best_dev_f1": hist[-1]["dev_f1"]}), encoding="utf-8")
    return _f


def evaluar_falso(f1):
    def _f(ruta, informativos=True, con_int8=True, al_lote=None):
        return {"gold_510": {"f1": f1, "tp": 1, "fp": 0, "fn": 0}, "layouts_5": None, "test_conll": {"f1": 0.7},
                "informativo_int8": {"gold_510": {"f1": 0.9}}}
    return _f


REFS = (set(), set(), set())


def _correr(eng, tid, version="beto-r1", **kw):
    kw.setdefault("entrenar", entrenar_falso())
    kw.setdefault("evaluar", evaluar_falso(0.99))
    return T.ejecutar(tid, version, eng=eng, contar_subpalabras=lambda t: len(t) + 2, referencias=REFS,
                      avance_s=0, latido_s=0.05, cancel_s=0, **kw)


# ── Flujo completo y puerta ─────────────────────────────────────────────────────
def test_flujo_promovida_progreso_y_eventos_por_epoca(eng, entorno):
    tid = _nueva_tarea(eng)
    assert _correr(eng, tid) == T.COD_OK
    t = _tarea(eng, tid)
    assert t["estado"] == "COMPLETADA" and t["procesados"] == t["total"] == 3 * (3 + 1) + sum(T._unidades_final(entorno.parent / "datos"))
    ev = json.loads(t["eventos"])
    assert [e["epoch"] for e in ev] == [1, 2, 3]
    assert all({"epoch", "train_loss", "dev_f1", "dev_loss", "time_sec", "eta_s", "n", "t"} <= set(e) for e in ev)
    v, ant = _fila(eng, "beto-r1"), _fila(eng, "beto-v2")
    assert (v["estado"], v["activo"], v["f1_gold_estricto"], v["f1_referencia"]) == ("PROMOVIDA", 1, 0.99, 0.979552)
    assert v["n_ejemplos_hitl"] == 1 and v["n_train_base"] == 40 and json.loads(v["ids_staging"]) == [10]
    assert v["ruta_modelo"] == "output/beto_versiones/beto-r1" and len(v["sha256_modelo"]) == 64
    assert ant["activo"] == 0 and ant["estado"] == "PROMOVIDA" and ant["es_version_tesis"] == 1  # beto-v2 no se retira
    assert (entorno / "beto-r1" / "model.safetensors").exists()


def test_flujo_no_promovida_si_baja_un_millonesimo_y_si_falla_la_evaluacion(eng, entorno):
    tid = _nueva_tarea(eng)
    assert _correr(eng, tid, evaluar=evaluar_falso(0.979551)) == T.COD_OK
    v = _fila(eng, "beto-r1")
    assert v["estado"] == "NO_PROMOVIDA" and v["activo"] == 0 and _fila(eng, "beto-v2")["activo"] == 1
    assert json.loads(v["puerta"])["pasa"] is False and "f1_cand" in json.loads(v["puerta"])["motivos"][0]
    assert (entorno / "beto-r1").exists()  # el candidato queda visible

    def rota(*a, **k):
        raise RuntimeError("boom")
    tid2 = _nueva_tarea(eng)
    # el conjunto es el mismo, pero el trabajo no lo impide (eso lo decide la API en F15-6)
    assert _correr(eng, tid2, "beto-r2", evaluar=rota) == T.COD_OK
    v2 = _fila(eng, "beto-r2")
    assert v2["estado"] == "NO_PROMOVIDA" and "error de evaluación" in json.loads(v2["puerta"])["motivos"][0]


def test_version_invalida_y_tarea_inexistente(eng, entorno):
    assert T.ejecutar(1, "../beto-v2", eng=eng) == T.COD_ERROR
    assert T.ejecutar(999, "beto-r1", eng=eng) == T.COD_ERROR
    assert _fila(eng, "beto-r1") is None


# ── C3.3 · uno a la vez ─────────────────────────────────────────────────────────
def test_c3_3_candado_ocupado_el_trabajo_no_arranca(eng, entorno):
    ocupado = T.Candado(T.ruta_candado())
    assert ocupado.tomar()
    try:
        tid = _nueva_tarea(eng)
        assert _correr(eng, tid) == T.COD_OCUPADO
        t = _tarea(eng, tid)
        assert t["estado"] == "ERROR" and "en curso" in t["error"]
    finally:
        ocupado.soltar()
    assert not T.Candado(T.ruta_candado()).ocupado()


def _cliente(monkeypatch, lanzados):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from pipeline.semantic.reentrenamiento import rutas

    class _P:
        pid = 4242

        def wait(self):
            return 0

    monkeypatch.setattr(rutas, "_lanzar", lambda cmd, env, fds, log: lanzados.append((cmd, env)) or _P())
    monkeypatch.setattr(rutas, "memoria_disponible_gib", lambda: 20.0)
    app = FastAPI()
    app.include_router(rutas.router)
    return TestClient(app), rutas


def test_c3_3_endpoint_202_409_401_503_422(entorno, monkeypatch):
    lanzados = []
    cli, rutas = _cliente(monkeypatch, lanzados)
    cuerpo = {"id_tarea": 7, "version": "beto-r3"}
    monkeypatch.delenv("PIPELINE_TOKEN_INTERNO", raising=False)
    assert cli.post("/entrenamiento/iniciar", json=cuerpo, headers={"X-Token-Interno": "x"}).status_code == 503
    monkeypatch.setenv("PIPELINE_TOKEN_INTERNO", "token-de-prueba")
    assert cli.post("/entrenamiento/iniciar", json=cuerpo).status_code == 401
    assert cli.post("/entrenamiento/iniciar", json=cuerpo, headers={"X-Token-Interno": "otro"}).status_code == 401
    h = {"X-Token-Interno": "token-de-prueba"}
    for malo in ({"id_tarea": 7, "version": "beto-v2"}, {"id_tarea": 7, "version": "../x"}, {"id_tarea": 0, "version": "beto-r1"}):
        assert cli.post("/entrenamiento/iniciar", json=malo, headers=h).status_code == 422
    assert not lanzados
    r = cli.post("/entrenamiento/iniciar", json=cuerpo, headers=h)
    assert r.status_code == 202 and r.json()["aceptado"] and len(lanzados) == 1
    cmd = lanzados[0][0]
    assert cmd[-4:] == ["--tarea", "7", "--version", "beto-r3"] and "pipeline.semantic.reentrenamiento.trabajo" in cmd
    assert lanzados[0][1]["HF_HUB_OFFLINE"] == "1"
    # segundo «Entrenar» mientras hay uno en curso (el trabajo tiene el candado): 409
    en_curso = T.Candado(T.ruta_candado())
    assert en_curso.tomar()
    try:
        r2 = cli.post("/entrenamiento/iniciar", json={"id_tarea": 8, "version": "beto-r4"}, headers=h)
        assert r2.status_code == 409 and "en curso" in r2.json()["detail"] and len(lanzados) == 1
    finally:
        en_curso.soltar()
    monkeypatch.setattr(rutas, "memoria_disponible_gib", lambda: 2.5)
    r3 = cli.post("/entrenamiento/iniciar", json={"id_tarea": 9, "version": "beto-r5"}, headers=h)
    assert r3.status_code == 409 and "Memoria" in r3.json()["detail"] and len(lanzados) == 1


def test_endpoint_libera_el_candado_si_no_se_pudo_lanzar(entorno, monkeypatch):
    cli, rutas = _cliente(monkeypatch, [])
    monkeypatch.setenv("PIPELINE_TOKEN_INTERNO", "t")

    def falla(*a):
        raise OSError("sin fork")
    monkeypatch.setattr(rutas, "_lanzar", falla)
    r = cli.post("/entrenamiento/iniciar", json={"id_tarea": 1, "version": "beto-r1"}, headers={"X-Token-Interno": "t"})
    assert r.status_code == 500 and not T.Candado(T.ruta_candado()).ocupado()


# ── C3.4 · cancelar ─────────────────────────────────────────────────────────────
def test_c3_4_cancelar_borra_directorio_y_deja_version_cancelada(eng, entorno):
    tid = _nueva_tarea(eng)

    def api_cancela(ep, paso):  # lo que hace tareas_dataops.cancelar() desde la API
        if (ep, paso) == (1, 2):
            with eng.begin() as c:
                c.execute(text("UPDATE public.dataops_tarea SET estado='ERROR', resultado='{\"cancelada\": true}', "
                               "error='Cancelada por el usuario (admin).' WHERE id=:i AND estado='EN_CURSO'"), {"i": tid})

    t0 = time.monotonic()
    assert _correr(eng, tid, entrenar=entrenar_falso(alto=api_cancela)) == T.COD_CANCELADO
    assert time.monotonic() - t0 < 60
    t = _tarea(eng, tid)
    assert t["estado"] == "ERROR" and json.loads(t["resultado"])["cancelada"] is True
    v = _fila(eng, "beto-r1")
    assert v["estado"] == "CANCELADA" and v["ruta_modelo"] is None and not (entorno / "beto-r1").exists()
    assert _fila(eng, "beto-v2")["activo"] == 1 and not T.Candado(T.ruta_candado()).ocupado()


def test_sigterm_deja_la_tarea_interrumpida(eng, entorno):
    tid = _nueva_tarea(eng)
    canc = T.Cancelacion(eng, tid, 0)

    def senal(ep, paso):
        if (ep, paso) == (1, 1):
            canc.senal = True
    assert _correr(eng, tid, entrenar=entrenar_falso(alto=senal), cancelacion=canc) == T.COD_ERROR
    assert _tarea(eng, tid)["error"] == "Entrenamiento interrumpido" and _fila(eng, "beto-r1")["estado"] == "ERROR"


def test_falla_del_entrenamiento_deja_error_sin_directorio_ni_texto(eng, entorno):
    tid = _nueva_tarea(eng)

    def revienta(*, salida, **kw):
        Path(salida).mkdir(parents=True)
        (Path(salida) / "parcial.bin").write_bytes(b"x")
        raise ValueError(f"fallo con {NOMBRE}")  # una excepcion con texto no debe llegar a la base
    assert _correr(eng, tid, entrenar=revienta) == T.COD_ERROR
    t = _tarea(eng, tid)
    assert t["estado"] == "ERROR" and t["error"] == "ValueError" and NOMBRE not in json.dumps(t, default=str)
    assert _fila(eng, "beto-r1")["estado"] == "ERROR" and not (entorno / "beto-r1").exists()


# ── C3.5 · interrumpidas ────────────────────────────────────────────────────────
def test_c3_5_recuperar_latido_vencido(eng, entorno):
    vieja, fresca = _nueva_tarea(eng, 10), _nueva_tarea(eng, 1)
    with eng.begin() as c:
        c.execute(text("INSERT INTO app.beto_modelo_version (version, estado, id_tarea, ruta_modelo) VALUES "
                       "('beto-r1','ENTRENANDO',:t,'x'), ('beto-r2','ENTRENANDO',:u,'y')"), {"t": vieja, "u": fresca})
    (entorno / "beto-r1").mkdir(parents=True)
    (entorno / "beto-r1" / "model.safetensors").write_bytes(b"x")
    (entorno / "beto-r2").mkdir()
    assert T.recuperar_interrumpidas(eng) == [vieja]
    t = _tarea(eng, vieja)
    assert t["estado"] == "ERROR" and t["error"] == "Entrenamiento interrumpido" and json.loads(t["resultado"])["interrumpido"]
    assert _fila(eng, "beto-r1")["estado"] == "ERROR" and _fila(eng, "beto-r1")["ruta_modelo"] is None
    assert not (entorno / "beto-r1").exists() and (entorno / "beto-r2").exists()
    assert _tarea(eng, fresca)["estado"] == "EN_CURSO" and _fila(eng, "beto-r2")["estado"] == "ENTRENANDO"
    assert T.recuperar_interrumpidas(eng) == []  # idempotente


def test_c3_5_matar_el_proceso_y_recuperar_al_arrancar(eng, entorno):
    """Un proceso real toma el candado (como el trabajo); se mata y al arrancar `pipeline` la tarea pasa a ERROR."""
    tid = _nueva_tarea(eng, 2)  # latido de hace 2 min: aun no vence por tiempo
    with eng.begin() as c:
        c.execute(text("INSERT INTO app.beto_modelo_version (version, estado, id_tarea) VALUES ('beto-r1','ENTRENANDO',:t)"), {"t": tid})
    codigo = textwrap.dedent(f"""
        import sys, time
        sys.path.insert(0, {str(RAIZ)!r}); sys.path.insert(0, {str(RAIZ / 'backend')!r})
        from pipeline.semantic.reentrenamiento.trabajo import Candado
        from pathlib import Path
        c = Candado(Path({str(T.ruta_candado())!r}))
        assert c.tomar()
        print("listo", flush=True)
        time.sleep(600)
    """)
    p = subprocess.Popen([sys.executable, "-c", codigo], stdout=subprocess.PIPE, text=True)
    try:
        assert p.stdout.readline().strip() == "listo"
        assert T.Candado(T.ruta_candado()).ocupado()
        assert T.recuperar_interrumpidas(eng, al_arrancar=True) == []   # el proceso vive: no se toca
        p.kill()
        p.wait(10)
    finally:
        if p.poll() is None:
            p.kill()
    for _ in range(50):  # el sistema libera el candado al terminar el proceso (puede tardar unos ms)
        if not T.Candado(T.ruta_candado()).ocupado():
            break
        time.sleep(0.1)
    assert not T.Candado(T.ruta_candado()).ocupado()
    assert T.recuperar_interrumpidas(eng, al_arrancar=True) == [tid]
    assert _tarea(eng, tid)["estado"] == "ERROR" and _fila(eng, "beto-r1")["estado"] == "ERROR"


# ── Retencion (D4) ──────────────────────────────────────────────────────────────
def test_retencion_deja_3_no_activas_y_nunca_toca_beto_v2(eng, entorno):
    with eng.begin() as c:
        for i in range(1, 6):
            c.execute(text("INSERT INTO app.beto_modelo_version (version, estado, ruta_modelo) VALUES (:v,'NO_PROMOVIDA',:r)"),
                      {"v": f"beto-r{i}", "r": f"output/beto_versiones/beto-r{i}"})
            (entorno / f"beto-r{i}").mkdir(parents=True)
    assert T.aplicar_retencion(eng) == ["beto-r2", "beto-r1"]
    assert [(entorno / f"beto-r{i}").exists() for i in range(1, 6)] == [False, False, True, True, True]
    assert _fila(eng, "beto-r1")["estado"] == "NO_PROMOVIDA" and _fila(eng, "beto-r1")["ruta_modelo"] is None  # la fila queda
    assert _fila(eng, "beto-v2")["ruta_modelo"] == "pipeline/semantic/beto_local"
    assert not T._borrar_dir_version("beto-v2") and not T._borrar_dir_version("../versiones")


# ── C3.6 · ningun texto de ejemplos en disco ni en logs ─────────────────────────
def test_c3_6_sin_texto_de_ejemplos_en_disco_ni_logs(eng, entorno, caplog, tmp_path):
    import logging
    caplog.set_level(logging.DEBUG)
    tid = _nueva_tarea(eng)
    assert _correr(eng, tid) == T.COD_OK
    assert "ids" in caplog.text or "ejemplos" in caplog.text  # si hay logs de progreso
    assert not any(c in caplog.text for c in CENTINELAS)
    for f in list(entorno.rglob("*")) + [T.ruta_candado()]:
        if f.is_file():
            assert not any(c.encode() in f.read_bytes() for c in CENTINELAS), f
    base = json.dumps({"t": _tarea(eng, tid), "v": _fila(eng, "beto-r1")}, default=str)
    assert not any(c in base for c in CENTINELAS)  # tampoco en la tarea ni en la fila de la version


# ── C3.2 corregido: `procesados` avanza con cada lote real de las fases de evaluacion ──
def test_c3_2_ganchos_de_evaluacion_se_llaman_por_lote(tmp_path, datos, modelo_diminuto):
    eventos = []
    E.entrenar_beto(datos_dir=str(datos), salida=str(tmp_path / "v"), epochs=2,
                    al_progreso=lambda *a: eventos.append(a))
    dev = [e for e in eventos if e[0] == "evaluando_dev"]
    assert [(e[1], e[2], e[3]) for e in dev] == [(1, 1, 1), (2, 1, 1)]          # 8 lineas dev = 1 lote por epoca
    fin = [e for e in eventos if e[0] == "evaluando_final"]
    assert [e[2] for e in fin] == list(range(1, fin[0][3] + 1))  # acumulado 1..total


def test_evaluar_modelo_sin_gancho_igual_con_gancho(modelo_diminuto, datos):
    from torch.utils.data import DataLoader
    ds = E.NerDataset(str(datos / "dev_robusto.jsonl"), modelo_diminuto, max_len=128)
    modelo = BertForTokenClassification(BertConfig(
        vocab_size=modelo_diminuto.vocab_size, hidden_size=16, num_hidden_layers=1, num_attention_heads=2,
        intermediate_size=32, max_position_embeddings=128, num_labels=len(E.LABEL_LIST)))
    dl = DataLoader(ds, batch_size=3, shuffle=False)
    llamadas = []
    a = E.evaluar_modelo(modelo, dl, torch.device("cpu"))
    b = E.evaluar_modelo(modelo, dl, torch.device("cpu"), None, lambda i, n: llamadas.append((i, n)))
    assert llamadas == [(1, 3), (2, 3), (3, 3)] and a == b


def test_c3_2_progreso_avanza_en_cada_lote_sin_huecos(eng, entorno):
    """Progreso sintetico: cada llamada real mueve `hecho` en 1 y nunca pasa de total-1 antes del final."""
    tid = _nueva_tarea(eng)
    pr = T.Progreso(eng, tid, epocas=2, pasos_epoca=3, avance_s=0, lotes_dev=2, unidades_final=4, unidades_puerta=5)
    assert pr.total == 2 * (3 + 2) + 4 + 5
    hechos = []
    for ep in (1, 2):
        for p in range(1, 4):
            pr("entrenando", ep, p, 3, {}); hechos.append(pr.hecho)
        for i in (1, 2):
            pr("evaluando_dev", ep, i, 2, {}); hechos.append(pr.hecho)
        pr("epoca_cerrada", ep, 3, 3, {"time_sec": 1.0}); hechos.append(pr.hecho)
    pr("evaluacion_final", 2, 0, 0, {}); hechos.append(pr.hecho)
    for i in range(1, 5):
        pr("evaluando_final", 2, i, 4, {}); hechos.append(pr.hecho)
    for i in range(1, 6):
        pr("evaluando_puerta", 2, i, 5, {}); hechos.append(pr.hecho)
    sin_cierres = [h for k, h in enumerate(hechos) if h != 0]
    assert max(b - a for a, b in zip(sin_cierres, sin_cierres[1:])) == 1       # ningun hueco: +1 por lote real
    assert hechos[-1] == pr.total and _tarea(eng, tid)["procesados"] == pr.total - 1  # el final lo marca final()
