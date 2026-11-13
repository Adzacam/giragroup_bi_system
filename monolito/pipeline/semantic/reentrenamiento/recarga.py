"""
pipeline/semantic/reentrenamiento/recarga.py
--------------------------------------------
F15-5: recarga en caliente del modelo NER de `pipeline` sin reiniciar el servicio.

Cada worker de uvicorn tiene un hilo que cada 10 s lee la versión activa de `app.beto_modelo_version`.
Si cambió: comprueba el sha256 del `model.safetensors`, construye el motor nuevo SIN tocar el que
atiende peticiones y, al terminar, cambia la referencia con un `threading.Lock`. Las peticiones en
curso terminan con el motor viejo. Si la ruta o el sha no cuadran, el worker sigue con el anterior y
lo informa en `/health` (`modelo_ner.error_recarga`).

D1: `/embed` e `/indice` NO pasan por aquí: siguen siempre con `beto_local` (beto-v2).
"""
import hashlib
import hmac
import logging
import os
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Optional, Tuple

logger = logging.getLogger("beto_recarga")

VERSION_INDICE = "beto-v2"
INTERVALO_SEG = 10.0

# (version, ruta_modelo, sha256_modelo) de la fila activa, o None si no hay
FilaActiva = Optional[Tuple[str, Optional[str], Optional[str]]]


def sha256_archivo(ruta: Path, bloque: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for parte in iter(lambda: f.read(bloque), b""):
            h.update(parte)
    return h.hexdigest()


def resolver_ruta(ruta: str, base: Optional[Path] = None) -> Path:
    """Ruta absoluta del modelo; las relativas se leen desde la raíz del repositorio (/app en el contenedor)."""
    p = Path(ruta)
    if p.is_absolute():
        return p
    if base is None:
        from pipeline.config import BASE_DIR
        base = Path(BASE_DIR)
    return base / p


def leer_version_activa() -> FilaActiva:
    """Lee la fila activa de la base (DATABASE_URL). Lanza si la base o la tabla no responden."""
    import psycopg2

    url = os.getenv("DATABASE_URL", "")
    if not url:
        raise RuntimeError("DATABASE_URL no definida")
    url = url.replace("postgresql+psycopg2://", "postgresql://", 1)
    conn = psycopg2.connect(url, connect_timeout=3)
    try:
        conn.set_session(readonly=True, autocommit=True)
        with conn.cursor() as cur:
            cur.execute("SELECT version, ruta_modelo, sha256_modelo FROM app.beto_modelo_version WHERE activo")
            fila = cur.fetchone()
        return (fila[0], fila[1], fila[2]) if fila else None
    finally:
        conn.close()


def verificar_token(valor: Optional[str]) -> bool:
    """Compara el X-Token-Interno con PIPELINE_TOKEN_INTERNO. Sin token configurado se rechaza todo."""
    esperado = os.getenv("PIPELINE_TOKEN_INTERNO", "")
    if not esperado or not valor:
        return False
    return hmac.compare_digest(str(valor).encode("utf-8"), esperado.encode("utf-8"))


def _ahora() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class GestorModeloNER:
    """Guarda el motor NER en uso y lo cambia de forma atómica cuando la versión activa cambia."""

    def __init__(
        self,
        motor_inicial: Any,
        version_inicial: str = VERSION_INDICE,
        ruta_inicial: Optional[Path] = None,
        leer_activa: Callable[[], FilaActiva] = leer_version_activa,
        construir: Optional[Callable[[Path, str], Any]] = None,
        sha256_de: Callable[[Path], str] = sha256_archivo,
        base: Optional[Path] = None,
    ):
        self._lock = threading.Lock()          # protege solo la referencia al motor y el estado
        self._sync = threading.Lock()          # una sincronización a la vez (hilo y /modelo/recargar)
        self._motor = motor_inicial
        self._leer_activa = leer_activa
        self._construir = construir
        self._sha256_de = sha256_de
        self._base = base
        self._ruta = ruta_inicial
        self._estado: Dict[str, Any] = {
            "version": version_inicial, "sha256": None, "cargado_en": _ahora(), "error_recarga": None,
        }
        self._hilo: Optional[threading.Thread] = None
        self._parar = threading.Event()

    # ── lectura ────────────────────────────────────────────────────────────────────────────────────────
    def motor(self) -> Any:
        with self._lock:
            return self._motor

    def estado(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._estado)

    # ── cambio ─────────────────────────────────────────────────────────────────────────────────────────
    def _fallo(self, mensaje: str) -> Dict[str, Any]:
        logger.warning("Recarga NER: %s (se sigue con %s)", mensaje, self._estado["version"])
        with self._lock:
            self._estado["error_recarga"] = mensaje
            return dict(self._estado)

    def sincronizar(self) -> Dict[str, Any]:
        """Una pasada: lee la versión activa y, si cambió, carga el motor nuevo y lo cambia. Nunca lanza."""
        with self._sync:
            try:
                fila = self._leer_activa()
            except Exception as e:
                return self._fallo(f"no se pudo leer la versión activa: {type(e).__name__}: {e}")
            if not fila:
                return self._fallo("no hay versión activa en app.beto_modelo_version")
            version, ruta_txt, sha_esperado = fila

            if version == self._estado["version"] and (self._estado["sha256"] is None or self._estado["sha256"] == sha_esperado):
                if self._estado["sha256"] is None and self._ruta is not None:
                    try:
                        sha_real = self._sha256_de(self._ruta / "model.safetensors")
                        with self._lock:
                            self._estado["sha256"] = sha_real
                    except Exception as e:  # el motor ya está cargado: solo falta informar el sha
                        logger.warning("No se pudo calcular el sha del modelo en uso: %s", e)
                with self._lock:
                    self._estado["error_recarga"] = None
                    return dict(self._estado)

            if not ruta_txt:
                return self._fallo(f"la versión {version} no tiene ruta_modelo")
            ruta = resolver_ruta(ruta_txt, self._base)
            pesos = ruta / "model.safetensors"
            if not (ruta / "config.json").is_file() or not pesos.is_file():
                return self._fallo(f"la ruta de {version} no tiene config.json y model.safetensors: {ruta_txt}")
            try:
                sha_real = self._sha256_de(pesos)
            except Exception as e:
                return self._fallo(f"no se pudo calcular el sha256 de {version}: {e}")
            if not sha_esperado or sha_real != sha_esperado:
                return self._fallo(f"el sha256 de {version} no coincide con el registrado")
            if self._construir is None:
                return self._fallo("no hay constructor de motor")

            t0 = time.time()
            try:
                nuevo = self._construir(ruta, version)  # el motor en uso sigue atendiendo mientras tanto
            except Exception as e:
                return self._fallo(f"no se pudo cargar {version}: {type(e).__name__}: {e}")
            if nuevo is None:
                return self._fallo(f"el motor de {version} no cargó")
            with self._lock:  # cambio atómico de la referencia
                self._motor = nuevo
                self._ruta = ruta
                self._estado.update(version=version, sha256=sha_real, cargado_en=_ahora(), error_recarga=None)
                estado = dict(self._estado)
            logger.info("Modelo NER cambiado a %s en %.1f s", version, time.time() - t0)
            return estado

    # ── hilo ───────────────────────────────────────────────────────────────────────────────────────────
    def iniciar_hilo(self, intervalo: float = INTERVALO_SEG, cada_n_ticks: Optional[Callable[[], None]] = None) -> None:
        if self._hilo is not None and self._hilo.is_alive():
            return

        def _bucle():
            ticks = 0
            while not self._parar.is_set():
                try:
                    self.sincronizar()
                    ticks += 1
                    if cada_n_ticks is not None and ticks % 6 == 1:  # al arrancar y cada ~60 s
                        cada_n_ticks()
                except Exception:  # el hilo no debe morir nunca
                    logger.exception("Error inesperado en el hilo de recarga")
                self._parar.wait(intervalo)

        self._hilo = threading.Thread(target=_bucle, name="beto-recarga", daemon=True)
        self._hilo.start()

    def detener(self) -> None:
        self._parar.set()
