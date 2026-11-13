"""F15-3: trabajo de entrenamiento de BETO en segundo plano.

    python -m pipeline.semantic.reentrenamiento.trabajo --tarea N --version beto-rK

Lo lanza `rutas.py` (POST /entrenamiento/iniciar) con subprocess.Popen(start_new_session=True), fuera de los
workers de uvicorn, con nice +10 y BETO_ENTRENAR_HILOS hilos (D5, por defecto 1). Pasos:

  1. toma el candado `output/beto_versiones/.entrenando.lock` (uno a la vez);
  2. lee de la base las correcciones humanas y las convierte en ejemplos IOB2 EN MEMORIA
     (backend/services/beto_ejemplos_hitl.py, F15-1). Ningun texto de ejemplo toca el disco ni los logs;
  3. entrena con scripts/entrenar_beto_robusto.entrenar_beto (misma receta que beto-v2) en
     output/beto_versiones/<version>/ con HF_HUB_OFFLINE=1, publicando progreso, latido y 1 evento por epoca;
  4. evalua con la puerta de F15-4 (Modo C fp32 en gold_510) y la aplica: PROMOVIDA (activa) o NO_PROMOVIDA;
  5. aplica la retencion (D4: como mucho 3 versiones no activas ademas de beto-v2).

Si la tarea se cancela (la API la deja en ERROR con {"cancelada": true}) el trabajo lo ve entre pasos, borra el
directorio del candidato y deja la version en CANCELADA. Si el proceso muere, `recuperar_interrumpidas()` pasa la
tarea a ERROR «interrumpido» (latido vencido > 5 min) y borra el directorio: la llama `iniciar_vigilante()` al
arrancar `pipeline` y cada 60 s (lo monta F15-5 en inference_server.py).

El progreso se escribe con SQL propio sobre public.dataops_tarea (mismas columnas que
backend/services/tareas_dataops.py) para no arrastrar core.database ni models.notification al proceso del trabajo.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
import shutil
import signal
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

CODIGO = Path(__file__).resolve().parents[3]  # en el equipo el código vive en monolito/; en Docker, en /app
RAIZ = CODIGO.parent if CODIGO.name == "monolito" else CODIGO
for _p in (RAIZ, CODIGO, CODIGO / "backend"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from sqlalchemy import create_engine, text  # noqa: E402

log = logging.getLogger("reentrenamiento.trabajo")

TIPO_TAREA = "ENTRENAMIENTO_BETO"
MODELO_BASE = "dccuchile/bert-base-spanish-wwm-cased"
PATRON_VERSION = re.compile(r"^beto-r[0-9]+$")
EPOCAS = 3
RETENCION_NO_ACTIVAS = 3          # D4
SIN_LATIDO_SEG = 300              # plan: latido vencido > 5 min
INTERVALO_AVANCE_SEG = 5.0        # `procesados` avanza como mucho 1 vez cada 5 s
INTERVALO_LATIDO_SEG = 30.0
INTERVALO_CANCELACION_SEG = 1.0   # esta_cancelada cacheado 1 s
TOPE_EVENTOS = 200
FUENTE_METRICAS = "F15-4 puerta.evaluar_candidato: Modo C fp32 sobre gold_510 (data/test_gold_real.jsonl)"

COD_OK, COD_ERROR, COD_CANCELADO, COD_OCUPADO = 0, 1, 2, 3


class ErrorTrabajo(Exception):
    """Falla controlada: el mensaje no debe llevar texto de ejemplos."""


def dir_versiones() -> Path:
    return Path(os.getenv("BETO_VERSIONES_DIR") or RAIZ / "output" / "beto_versiones")


def dir_datos() -> Path:
    return Path(os.getenv("BETO_DATOS_DIR") or RAIZ / "data")


def ruta_candado() -> Path:
    return dir_versiones() / ".entrenando.lock"


# ── Candado: un entrenamiento a la vez ──────────────────────────────────────────
class Candado:
    """flock (POSIX) o msvcrt.locking (Windows) sobre un archivo. En POSIX el descriptor se hereda con
    pass_fds: quien lanza toma el candado y el trabajo lo conserva (sin hueco entre el 202 y el arranque)."""

    def __init__(self, ruta: Path):
        self.ruta = Path(ruta)
        self.fd: Optional[int] = None

    def tomar(self) -> bool:
        self.ruta.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(str(self.ruta), os.O_RDWR | os.O_CREAT, 0o644)
        try:
            if os.name == "nt":
                import msvcrt
                os.lseek(fd, 0, os.SEEK_SET)
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            os.close(fd)
            return False
        self.fd = fd
        return True

    def adoptar(self, fd: int) -> None:
        """El lanzador ya lo tomo y nos paso el descriptor (POSIX)."""
        self.fd = fd

    def soltar(self) -> None:
        if self.fd is None:
            return
        try:
            if os.name == "nt":
                import msvcrt
                os.lseek(self.fd, 0, os.SEEK_SET)
                msvcrt.locking(self.fd, msvcrt.LK_UNLCK, 1)
        except OSError:
            pass
        try:
            os.close(self.fd)
        finally:
            self.fd = None

    def ocupado(self) -> bool:
        """True si otro proceso lo tiene (lo prueba y lo suelta)."""
        c = Candado(self.ruta)
        if c.tomar():
            c.soltar()
            return False
        return True


# ── Acceso a la base (SQL portable PostgreSQL / SQLite) ─────────────────────────
def crear_engine():
    url = os.environ["DATABASE_URL"]
    if url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
    return create_engine(url, pool_pre_ping=True, pool_size=2, max_overflow=2) if not url.startswith("sqlite") \
        else create_engine(url, connect_args={"check_same_thread": False})


def _pg(eng) -> bool:
    return eng.dialect.name == "postgresql"


def _json_sql(eng, nombre: str) -> str:
    return f"CAST(:{nombre} AS jsonb)" if _pg(eng) else f":{nombre}"


def _dump(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, default=str)


def tarea_leer(eng, tid: int) -> Optional[Dict[str, Any]]:
    with eng.connect() as c:
        r = c.execute(text("SELECT id, tipo, estado FROM public.dataops_tarea WHERE id = :i"), {"i": tid}).first()
    return dict(r._mapping) if r else None


def tarea_avanzar(eng, tid: int, procesados: int, total: Optional[int] = None) -> None:
    with eng.begin() as c:
        c.execute(text("UPDATE public.dataops_tarea SET procesados = :p, total = COALESCE(:n, total), "
                       "actualizado_en = CURRENT_TIMESTAMP WHERE id = :i AND estado = 'EN_CURSO'"),
                  {"p": int(procesados), "n": total, "i": tid})


def tarea_latir(eng, tid: int) -> None:
    with eng.begin() as c:
        c.execute(text("UPDATE public.dataops_tarea SET actualizado_en = CURRENT_TIMESTAMP "
                       "WHERE id = :i AND estado = 'EN_CURSO'"), {"i": tid})


def tarea_eventos(eng, tid: int, eventos: List[Dict[str, Any]]) -> None:
    with eng.begin() as c:
        c.execute(text(f"UPDATE public.dataops_tarea SET eventos = {_json_sql(eng, 'e')}, "
                       "actualizado_en = CURRENT_TIMESTAMP WHERE id = :i"),
                  {"e": _dump(eventos[-TOPE_EVENTOS:]), "i": tid})


def tarea_estado(eng, tid: int) -> Optional[str]:
    with eng.connect() as c:
        return c.execute(text("SELECT estado FROM public.dataops_tarea WHERE id = :i"), {"i": tid}).scalar()


def tarea_cerrar(eng, tid: int, estado: str, resultado: Dict[str, Any], error: Optional[str] = None) -> bool:
    """Cierra una sola vez (solo si sigue EN_CURSO: una cancelacion de la API ya la dejo en ERROR)."""
    with eng.begin() as c:
        n = c.execute(text(
            f"UPDATE public.dataops_tarea SET estado = :s, "
            "procesados = CASE WHEN :s = 'COMPLETADA' AND procesados < total THEN total ELSE procesados END, "
            f"resultado = {_json_sql(eng, 'r')}, error = :e, actualizado_en = CURRENT_TIMESTAMP, "
            "terminado_en = CURRENT_TIMESTAMP WHERE id = :i AND estado = 'EN_CURSO'"),
            {"s": estado, "r": _dump(resultado), "e": error, "i": tid}).rowcount
    return bool(n)


def version_asegurar(eng, version: str, tid: int) -> None:
    """La API (F15-6) crea la fila en ENTRENANDO; si se lanza a mano, la crea el trabajo."""
    with eng.begin() as c:
        existe = c.execute(text("SELECT 1 FROM app.beto_modelo_version WHERE version = :v"), {"v": version}).first()
        if existe:
            c.execute(text("UPDATE app.beto_modelo_version SET id_tarea = :t WHERE version = :v AND id_tarea IS NULL"),
                      {"t": tid, "v": version})
            return
        padre = c.execute(text("SELECT version FROM app.beto_modelo_version WHERE activo")).scalar()
        c.execute(text("INSERT INTO app.beto_modelo_version (version, estado, activo, es_version_tesis, modelo_base, "
                       "version_padre, id_tarea, creado_por) VALUES (:v, 'ENTRENANDO', :f, :f, :b, :p, :t, 'trabajo')"),
                  {"v": version, "f": False, "b": MODELO_BASE, "p": padre, "t": tid})


def version_actualizar(eng, version: str, **campos: Any) -> None:
    """UPDATE de columnas de app.beto_modelo_version. Los valores dict/list van como JSON (hiperparametros,
    epoch_history, metricas, puerta); `ids_staging` va como arreglo entero."""
    sets, params = [], {"v": version}
    for k, v in campos.items():
        if k in ("hiperparametros", "epoch_history", "metricas", "puerta"):
            sets.append(f"{k} = {_json_sql(eng, k)}")
            params[k] = _dump(v)
        elif k == "ids_staging":
            sets.append("ids_staging = CAST(:ids_staging AS integer[])" if _pg(eng) else "ids_staging = :ids_staging")
            params[k] = [int(x) for x in v] if _pg(eng) else _dump(v)
        else:
            sets.append(f"{k} = :{k}")
            params[k] = v
    with eng.begin() as c:
        c.execute(text(f"UPDATE app.beto_modelo_version SET {', '.join(sets)} WHERE version = :v"), params)


def f1_activa(eng) -> Optional[float]:
    with eng.connect() as c:
        v = c.execute(text("SELECT f1_gold_estricto FROM app.beto_modelo_version WHERE activo")).scalar()
    return None if v is None else float(v)


def promover(eng, version: str, f1: float, f1_ref: float, puerta: Dict[str, Any], metricas: Dict[str, Any]) -> None:
    """Una transaccion: la anterior activa deja de serlo (RETIRADA, salvo beto-v2 que sigue PROMOVIDA) y la candidata
    queda PROMOVIDA y activa. El orden respeta el indice unico parcial `WHERE activo`."""
    with eng.begin() as c:
        c.execute(text("UPDATE app.beto_modelo_version SET activo = :f, "
                       "estado = CASE WHEN es_version_tesis THEN estado ELSE 'RETIRADA' END, "
                       "retirado_en = CASE WHEN es_version_tesis THEN retirado_en ELSE CURRENT_TIMESTAMP END "
                       "WHERE activo AND version <> :v"), {"f": False, "v": version})
        c.execute(text(f"UPDATE app.beto_modelo_version SET estado = 'PROMOVIDA', activo = :t, "
                       f"f1_gold_estricto = :f1, f1_referencia = :ref, metricas = {_json_sql(eng, 'm')}, "
                       f"puerta = {_json_sql(eng, 'p')}, fuente_metricas = :fm, "
                       "promovido_por = COALESCE(creado_por, 'entrenamiento'), promovido_en = CURRENT_TIMESTAMP "
                       "WHERE version = :v"),
                  {"t": True, "f1": f1, "ref": f1_ref, "m": _dump(metricas), "p": _dump(puerta),
                   "fm": FUENTE_METRICAS, "v": version})


# ── Retencion (D4) y borrado seguro de directorios ──────────────────────────────
def _borrar_dir_version(version: str, base: Optional[Path] = None) -> bool:
    """Borra output/beto_versiones/<version>. Nunca fuera de ese directorio ni la version de la tesis."""
    base = (base or dir_versiones()).resolve()
    if not PATRON_VERSION.match(version or ""):
        return False
    destino = (base / version).resolve()
    if destino.parent != base or not destino.exists():
        return False
    shutil.rmtree(destino, ignore_errors=True)
    return True


def aplicar_retencion(eng, base: Optional[Path] = None, maximo: int = RETENCION_NO_ACTIVAS) -> List[str]:
    """Deja en disco como mucho `maximo` versiones no activas (las mas recientes); las demas pierden el directorio
    y su fila queda con ruta_modelo = NULL (no se borra nunca la fila). beto-v2 no se toca."""
    with eng.connect() as c:
        filas = c.execute(text(
            "SELECT version FROM app.beto_modelo_version WHERE NOT activo AND NOT es_version_tesis "
            "AND ruta_modelo IS NOT NULL AND estado IN ('PROMOVIDA', 'NO_PROMOVIDA', 'RETIRADA') "
            "ORDER BY id DESC")).fetchall()
    borradas = []
    for (v,) in filas[maximo:]:
        _borrar_dir_version(v, base)
        with eng.begin() as c:
            c.execute(text("UPDATE app.beto_modelo_version SET ruta_modelo = NULL WHERE version = :v"), {"v": v})
        borradas.append(v)
    return borradas


# ── Recuperacion de tareas interrumpidas ────────────────────────────────────────
def _segundos_sin_latido_sql(eng) -> str:
    if _pg(eng):
        return "EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - actualizado_en))"
    return "((julianday('now') - julianday(actualizado_en)) * 86400.0)"


def recuperar_interrumpidas(eng=None, *, sin_latido_s: float = SIN_LATIDO_SEG, al_arrancar: bool = False,
                            base: Optional[Path] = None) -> List[int]:
    """Tareas ENTRENAMIENTO_BETO EN_CURSO con el latido vencido (> 5 min) pasan a ERROR «interrumpido»; su version
    pasa a ERROR (ruta_modelo NULL) y se borra su directorio. Devuelve los ids de tarea recuperados.

    Con al_arrancar=True (arranque de `pipeline`) tambien se recupera la tarea cuyo latido tiene mas de 30 s si
    nadie tiene el candado (el proceso murio con el contenedor), sin esperar los 5 min. Es idempotente: pueden
    llamarla los 2 workers a la vez. F15-5 la monta al arrancar y cada 60 s con `iniciar_vigilante()`."""
    eng = eng or crear_engine()
    expr = _segundos_sin_latido_sql(eng)
    with eng.connect() as c:
        filas = c.execute(text(f"SELECT id, {expr} AS s FROM public.dataops_tarea "
                               "WHERE tipo = :t AND estado = 'EN_CURSO'"), {"t": TIPO_TAREA}).fetchall()
    libre = not Candado(ruta_candado() if base is None else Path(base) / ".entrenando.lock").ocupado()
    recuperadas = []
    for tid, seg in filas:
        seg = float(seg or 0)
        vencida = seg > sin_latido_s
        huerfana = al_arrancar and libre and seg > 30
        if not (vencida or huerfana):
            continue
        if not tarea_cerrar(eng, tid, "ERROR", {"interrumpido": True}, "Entrenamiento interrumpido"):
            continue
        with eng.begin() as c:
            vs = c.execute(text("SELECT version FROM app.beto_modelo_version WHERE id_tarea = :t "
                                "AND estado IN ('ENTRENANDO', 'EVALUANDO')"), {"t": tid}).fetchall()
            c.execute(text("UPDATE app.beto_modelo_version SET estado = 'ERROR', ruta_modelo = NULL "
                           "WHERE id_tarea = :t AND estado IN ('ENTRENANDO', 'EVALUANDO')"), {"t": tid})
        for (v,) in vs:
            _borrar_dir_version(v, base)
        recuperadas.append(tid)
        log.warning("Tarea de entrenamiento %s recuperada como interrumpida", tid)
    return recuperadas


def iniciar_vigilante(intervalo_s: float = 60.0, eng_factory: Callable[[], Any] = crear_engine) -> threading.Thread:
    """Hilo daemon: recupera al arrancar (al_arrancar=True) y luego cada `intervalo_s`. Nunca propaga errores."""
    def _bucle():
        primera = True
        eng = None
        while True:
            try:
                eng = eng or eng_factory()
                recuperar_interrumpidas(eng, al_arrancar=primera)
                primera = False
            except Exception as e:  # noqa: BLE001  la base puede no estar lista al arrancar
                log.warning("Vigilante de entrenamiento: %s", type(e).__name__)
            time.sleep(intervalo_s)
    h = threading.Thread(target=_bucle, name="vigilante-entrenamiento", daemon=True)
    h.start()
    return h


# ── Progreso, cancelacion y latido ──────────────────────────────────────────────
class Cancelacion:
    """debe_cancelar(): la tarea dejo de estar EN_CURSO (cancelar de la API) o llego SIGTERM. Consulta cacheada 1 s."""

    def __init__(self, eng, tid: int, intervalo: float = INTERVALO_CANCELACION_SEG):
        self.eng, self.tid, self.intervalo = eng, tid, intervalo
        self.senal = False
        self._t = float("-inf")
        self._v = False

    def __call__(self) -> bool:
        if self.senal:
            return True
        ahora = time.monotonic()
        if ahora - self._t >= self.intervalo:
            self._t = ahora
            try:
                estado = tarea_estado(self.eng, self.tid)
                self._v = estado is not None and estado != "EN_CURSO"
            except Exception:  # noqa: BLE001  una falla de la base no cancela el entrenamiento
                pass
        return self._v


class Progreso:
    """al_progreso(fase, epoch, paso, total_pasos, metricas) -> dataops_tarea.procesados / eventos.

    total = epocas x (pasos de train + lotes de dev) + unidades de la evaluacion final (lotes de gold y frases de
    test.conll del entrenador + lineas que mide la puerta). `procesados` avanza solo con trabajo real (un paso, un
    lote de dev, un lote/frase/linea evaluada), como mucho cada 5 s; cada epoca cerrada deja 1 evento
    {n, t, tipo, epoch, epochs, train_loss, dev_loss, dev_f1, time_sec, eta_s}."""

    def __init__(self, eng, tid: int, epocas: int, pasos_epoca: int, avance_s: float = INTERVALO_AVANCE_SEG,
                 lotes_dev: int = 0, unidades_final: int = 0, unidades_puerta: int = 0):
        self.eng, self.tid, self.epocas, self.pasos = eng, tid, epocas, pasos_epoca
        self.lotes_dev, self.u_final, self.u_puerta = lotes_dev, unidades_final, unidades_puerta
        self.por_epoca = pasos_epoca + lotes_dev
        self.total = max(1, epocas * self.por_epoca + unidades_final + unidades_puerta)
        self.avance_s = avance_s
        self.eventos: List[Dict[str, Any]] = []
        self.fase, self.epoca = "preparando", 0
        self.hecho = 0
        self._t_avance = float("-inf")
        self._t0 = time.monotonic()
        self._lock = threading.Lock()

    def inicio(self) -> None:
        tarea_avanzar(self.eng, self.tid, 0, self.total)

    def __call__(self, fase: str, epoch: int, paso: int, total_pasos: int, m: Dict[str, Any]) -> None:
        with self._lock:
            self.fase, self.epoca = fase, epoch
            base_final = self.epocas * self.por_epoca
            if fase == "entrenando":
                self.hecho = (epoch - 1) * self.por_epoca + paso
                self._avanzar(False)
            elif fase == "evaluando_dev":
                self.hecho = (epoch - 1) * self.por_epoca + self.pasos + paso
                self._avanzar(False)
            elif fase == "evaluando_final":
                if paso > 0:
                    self.hecho = base_final + paso
                    self._avanzar(False)
            elif fase == "evaluando_puerta":
                self.hecho = base_final + self.u_final + paso
                self._avanzar(False)
            elif fase == "epoca_cerrada":
                self.hecho = epoch * self.por_epoca
                restante = (self.epocas - epoch) * float(m.get("time_sec") or 0.0)
                self.eventos.append({
                    "n": len(self.eventos) + 1, "t": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "tipo": "epoca", "epoch": epoch, "epochs": self.epocas,
                    "train_loss": m.get("train_loss"), "dev_loss": m.get("dev_loss"), "dev_f1": m.get("dev_f1"),
                    "time_sec": m.get("time_sec"), "eta_s": round(restante),
                })
                self._avanzar(True)
                tarea_eventos(self.eng, self.tid, self.eventos)

    def _avanzar(self, forzar: bool) -> None:
        ahora = time.monotonic()
        if not forzar and ahora - self._t_avance < self.avance_s:
            return
        self._t_avance = ahora
        tarea_avanzar(self.eng, self.tid, min(self.hecho, self.total - 1))

    def final(self) -> None:
        tarea_avanzar(self.eng, self.tid, self.total, self.total)


class Latido:
    """Hilo que late cada `intervalo` s: cubre las fases largas sin pasos (evaluacion, escritura de checkpoints)."""

    def __init__(self, eng, tid: int, intervalo: float = INTERVALO_LATIDO_SEG):
        self.eng, self.tid, self.intervalo = eng, tid, intervalo
        self._stop = threading.Event()
        self._h = threading.Thread(target=self._bucle, name="latido-entrenamiento", daemon=True)

    def _bucle(self) -> None:
        while not self._stop.wait(self.intervalo):
            try:
                tarea_latir(self.eng, self.tid)
            except Exception:  # noqa: BLE001
                pass

    def __enter__(self):
        self._h.start()
        return self

    def __exit__(self, *a):
        self._stop.set()


# ── Preparacion de ejemplos (en memoria) ────────────────────────────────────────
def preparar_ejemplos(eng, contar_subpalabras: Optional[Callable] = None, referencias=None):
    """(ejemplos, conjunto_sha256, ids_staging). Los textos quedan solo en la lista devuelta."""
    from sqlalchemy.orm import Session
    from services import beto_ejemplos_hitl as H

    if referencias is None:
        from scripts.f15_inventario_ejemplos import _cargar_referencias
        referencias = _cargar_referencias(dir_datos() / "test_gold_real.jsonl", dir_datos() / "dev_robusto.jsonl")
    personas, t_gold, t_dev = referencias
    if contar_subpalabras is None:
        from scripts.f15_inventario_ejemplos import _contador
        contar_subpalabras = _contador(CODIGO / "pipeline" / "semantic" / "beto_local")
    with Session(eng) as db:
        filas, _ = H.leer_filas_resueltas(db)
    res = H.convertir_filas(filas, contar_subpalabras, personas, t_gold, t_dev)
    del filas
    ejemplos = res["ejemplos"]
    ids = sorted({i for e in ejemplos for i in e["ids_staging"]})
    return ejemplos, H.sha256_conjunto(ejemplos), ids


def _contar_lineas(ruta: Path) -> int:
    with open(ruta, encoding="utf-8") as f:
        return sum(1 for linea in f if linea.strip())


def _lotes_de(n: int) -> int:
    return -(-n // 16)


def _unidades_final(datos: Path) -> Tuple[int, int]:
    """(unidades del entrenador en la evaluacion final, lineas que mide la puerta). 0 si no se pueden contar."""
    try:
        from pipeline.semantic.reentrenamiento.puerta import TEST_CONLL, cargar_ejemplos, unidades_evaluacion
        n_conll = len(cargar_ejemplos(TEST_CONLL))
        return _lotes_de(_contar_lineas(datos / "test_gold_real.jsonl")) + n_conll, unidades_evaluacion(True, True)
    except Exception:  # noqa: BLE001  sin conteo el total sigue siendo valido, solo avanza menos fino
        return 0, 0


def _sha_modelo(ruta: Path) -> str:
    from scripts.entrenar_beto_robusto import sha256_archivo
    return sha256_archivo(ruta / "model.safetensors")


# ── Orquestacion ────────────────────────────────────────────────────────────────
def ejecutar(tarea: int, version: str, *, eng=None, entrenar: Optional[Callable] = None,
             evaluar: Optional[Callable] = None, contar_subpalabras: Optional[Callable] = None,
             referencias=None, hilos: Optional[int] = None, epocas: int = EPOCAS,
             avance_s: float = INTERVALO_AVANCE_SEG, latido_s: float = INTERVALO_LATIDO_SEG,
             cancel_s: float = INTERVALO_CANCELACION_SEG, cancelacion: Optional[Cancelacion] = None) -> int:
    """Corre el trabajo completo. Devuelve COD_OK / COD_ERROR / COD_CANCELADO / COD_OCUPADO."""
    if not PATRON_VERSION.match(version or ""):
        log.error("Version invalida")
        return COD_ERROR
    eng = eng or crear_engine()
    t = tarea_leer(eng, tarea)
    if not t or t["tipo"] != TIPO_TAREA or t["estado"] != "EN_CURSO":
        log.error("Tarea %s inexistente o no EN_CURSO de tipo %s", tarea, TIPO_TAREA)
        return COD_ERROR

    candado = Candado(ruta_candado())
    fd_heredado = os.getenv("BETO_LOCK_FD")
    if fd_heredado and fd_heredado.isdigit():
        candado.adoptar(int(fd_heredado))
    elif not candado.tomar():
        tarea_cerrar(eng, tarea, "ERROR", {}, "Ya hay un entrenamiento en curso")
        log.error("Candado ocupado: otro entrenamiento en curso")
        return COD_OCUPADO

    canc = cancelacion or Cancelacion(eng, tarea, cancel_s)
    salida = dir_versiones() / version
    try:
        version_asegurar(eng, version, tarea)
        if entrenar is None:
            from scripts.entrenar_beto_robusto import entrenar_beto as entrenar
        if evaluar is None:
            from pipeline.semantic.reentrenamiento.puerta import evaluar_candidato as evaluar
        from pipeline.semantic.reentrenamiento.puerta import aplicar_puerta

        ejemplos, sha_conj, ids = preparar_ejemplos(eng, contar_subpalabras, referencias)
        if not ejemplos:
            raise ErrorTrabajo("No hay ejemplos convertibles de la bandeja")
        datos = dir_datos()
        n_base = _contar_lineas(datos / "train_robusto.jsonl")
        pasos = -(-(n_base + len(ejemplos)) // 16)  # ceil(n / BATCH_SIZE)
        log.info("Entrenamiento %s: %d ejemplos de la bandeja (ids %d), %d base, %d pasos por epoca",
                 version, len(ejemplos), len(ids), n_base, pasos)
        version_actualizar(eng, version, n_train_base=n_base, n_ejemplos_hitl=len(ejemplos), ids_staging=ids,
                           sha256_ejemplos=sha_conj, hiperparametros={
                               "epochs": epocas, "seed": 42, "batch_size": 16, "learning_rate": 2.5e-5,
                               "weight_decay": 0.01, "max_length": 128, "hilos": hilos or 1,
                               "modelo_base": MODELO_BASE})

        u_final, u_puerta = _unidades_final(datos)
        lotes_dev = _lotes_de(_contar_lineas(datos / "dev_robusto.jsonl"))
        prog = Progreso(eng, tarea, epocas, pasos, avance_s, lotes_dev, u_final, u_puerta)
        prog.inicio()
        with Latido(eng, tarea, latido_s):
            entrenar(datos_dir=str(datos), salida=str(salida), epochs=epocas, solo_dev=False,
                     ejemplos_extra=ejemplos, al_progreso=prog, debe_cancelar=canc, hilos=hilos)
            ejemplos = None  # los textos ya no hacen falta en memoria
            info = json.loads((salida / "training_info.json").read_text(encoding="utf-8"))
            version_actualizar(eng, version, estado="EVALUANDO", ruta_modelo=f"output/beto_versiones/{version}",
                               sha256_modelo=_sha_modelo(salida), epoch_history=info["epoch_history"],
                               best_epoch=info["best_epoch"], best_dev_f1=info["best_dev_f1"])
            if canc():
                raise _cancelado()
            try:
                res, error = evaluar(
                    str(salida), informativos=True, con_int8=True,
                    al_lote=lambda i, n: prog("evaluando_puerta", epocas, i, n, {})), None
            except Exception as e:  # noqa: BLE001
                res, error = {}, f"{type(e).__name__}: {str(e)[:200]}"
            ref = f1_activa(eng)
            f1 = (res.get("gold_510") or {}).get("f1") if res else None
            if ref is None and error is None:
                error = "no hay version activa con F1 de referencia"
            puerta = aplicar_puerta(f1, ref if ref is not None else 0.0, error)
            metricas = {"gold_510": res.get("gold_510"), "layouts_5": res.get("layouts_5"),
                        "test_conll": res.get("test_conll"), "informativo_int8": res.get("informativo_int8"),
                        "precision_puerta": "fp32"} if res else {}
            if canc():
                raise _cancelado()
            prog.final()

        if puerta["pasa"]:
            promover(eng, version, f1, ref, puerta, metricas)
            estado = "PROMOVIDA"
        else:
            version_actualizar(eng, version, estado="NO_PROMOVIDA", f1_gold_estricto=f1, f1_referencia=ref,
                               metricas=metricas, puerta=puerta, fuente_metricas=FUENTE_METRICAS)
            estado = "NO_PROMOVIDA"
        borradas = aplicar_retencion(eng)
        tarea_cerrar(eng, tarea, "COMPLETADA", {
            "version": version, "estado": estado, "f1_gold_estricto": f1, "f1_referencia": ref,
            "pasa": puerta["pasa"], "motivos": puerta["motivos"], "n_ejemplos_hitl": len(ids),
            "retenidas_borradas": borradas})
        log.info("Entrenamiento %s terminado: %s", version, estado)
        return COD_OK
    except Exception as e:  # noqa: BLE001
        return _cerrar_con_falla(eng, tarea, version, e, canc)
    finally:
        candado.soltar()


def _cancelado():
    from scripts.entrenar_beto_robusto import EntrenamientoCancelado
    return EntrenamientoCancelado()


def _cerrar_con_falla(eng, tarea: int, version: str, exc: BaseException, canc: Cancelacion) -> int:
    """Cancelacion -> version CANCELADA; cualquier otra falla -> ERROR. Siempre borra el directorio del candidato."""
    from scripts.entrenar_beto_robusto import EntrenamientoCancelado
    try:
        _borrar_dir_version(version)
        if isinstance(exc, EntrenamientoCancelado):
            if canc.senal:  # SIGTERM: no la cancelo nadie, la mataron
                version_actualizar(eng, version, estado="ERROR", ruta_modelo=None)
                tarea_cerrar(eng, tarea, "ERROR", {"interrumpido": True}, "Entrenamiento interrumpido")
                return COD_ERROR
            version_actualizar(eng, version, estado="CANCELADA", ruta_modelo=None)
            tarea_cerrar(eng, tarea, "ERROR", {"cancelada": True}, "Cancelada por el usuario.")
            log.info("Entrenamiento %s cancelado", version)
            return COD_CANCELADO
        # Solo el tipo de la excepcion y un mensaje corto: nunca texto de ejemplos.
        motivo = f"{type(exc).__name__}: {str(exc)[:200]}" if isinstance(exc, ErrorTrabajo) else type(exc).__name__
        version_actualizar(eng, version, estado="ERROR", ruta_modelo=None)
        tarea_cerrar(eng, tarea, "ERROR", {}, motivo)
        log.error("Entrenamiento %s fallo: %s", version, type(exc).__name__)
    except Exception as e2:  # noqa: BLE001
        log.error("No se pudo registrar la falla: %s", type(e2).__name__)
    return COD_ERROR


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--tarea", type=int, required=True)
    ap.add_argument("--version", required=True)
    a = ap.parse_args(argv)
    os.environ.setdefault("HF_HUB_OFFLINE", "1")          # el modelo base debe estar en la cache (HF_HOME)
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    try:
        hilos = max(1, int(os.getenv("BETO_ENTRENAR_HILOS", "1")))
    except ValueError:
        hilos = 1
    os.environ.setdefault("OMP_NUM_THREADS", str(hilos))
    try:
        os.nice(10)
    except (AttributeError, OSError):
        pass
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    eng = crear_engine()
    canc = Cancelacion(eng, a.tarea)
    signal.signal(signal.SIGTERM, lambda *_: setattr(canc, "senal", True))
    return ejecutar(a.tarea, a.version, eng=eng, hilos=hilos, cancelacion=canc)


if __name__ == "__main__":
    raise SystemExit(main())
