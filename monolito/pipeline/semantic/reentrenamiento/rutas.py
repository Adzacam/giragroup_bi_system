"""F15-3: endpoint interno de `pipeline` para lanzar el entrenamiento (red de docker, sin `ports`).

    POST /entrenamiento/iniciar   {"id_tarea": N, "version": "beto-rK"}   header X-Token-Interno

Este modulo solo exporta `router` (y `iniciar_vigilante`). NO se monta aqui: F15-5 hace en inference_server.py

    from pipeline.semantic.reentrenamiento.rutas import router, iniciar_vigilante
    app.include_router(router)
    iniciar_vigilante()          # recupera tareas interrumpidas al arrancar y cada 60 s

El trabajo corre en un subproceso aparte (Popen start_new_session, nice +10 dentro del trabajo), no en un worker
de uvicorn. Respuestas: 202 aceptado · 401 token incorrecto · 409 ya hay un entrenamiento o poca memoria libre ·
422 cuerpo invalido · 500 no se pudo lanzar · 503 PIPELINE_TOKEN_INTERNO sin configurar.
"""
from __future__ import annotations

import hmac
import logging
import os
import subprocess
import sys
import threading
from typing import Any, Dict, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from pipeline.semantic.reentrenamiento.trabajo import (  # noqa: F401  (iniciar_vigilante se re-exporta para F15-5)
    RAIZ, Candado, dir_versiones, iniciar_vigilante, ruta_candado,
)

log = logging.getLogger("reentrenamiento.rutas")
router = APIRouter()

MEMORIA_MINIMA_GIB = 6.0  # riesgo 4 del plan: no arrancar con menos de 6 GiB libres


class IniciarEntrenamiento(BaseModel):
    id_tarea: int = Field(gt=0)
    version: str = Field(pattern=r"^beto-r[0-9]+$")


def memoria_disponible_gib() -> Optional[float]:
    """MemAvailable de /proc/meminfo (None si no existe, p. ej. fuera de Linux)."""
    try:
        with open("/proc/meminfo", encoding="ascii") as f:
            for linea in f:
                if linea.startswith("MemAvailable:"):
                    return int(linea.split()[1]) / (1024 * 1024)
    except (OSError, ValueError, IndexError):
        pass
    return None


def _memoria_minima() -> float:
    try:
        return float(os.getenv("BETO_ENTRENAR_MEMORIA_MIN_GIB", MEMORIA_MINIMA_GIB))
    except ValueError:
        return MEMORIA_MINIMA_GIB


def _lanzar(cmd, env: Dict[str, str], fds: tuple, log_path) -> subprocess.Popen:
    """Subproceso desacoplado de uvicorn. stdout/stderr van a un log con progreso (sin texto de ejemplos)."""
    salida = open(log_path, "ab")
    kw: Dict[str, Any] = {"cwd": str(RAIZ), "env": env, "stdin": subprocess.DEVNULL, "stdout": salida,
                          "stderr": subprocess.STDOUT}
    if os.name == "nt":
        kw["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kw["start_new_session"] = True
        if fds:
            kw["pass_fds"] = fds
    try:
        return subprocess.Popen(cmd, **kw)
    finally:
        salida.close()


def _reaper(p: subprocess.Popen) -> None:
    threading.Thread(target=p.wait, name="reaper-entrenamiento", daemon=True).start()


@router.post("/entrenamiento/iniciar", status_code=202)
def iniciar(cuerpo: IniciarEntrenamiento, x_token_interno: Optional[str] = Header(default=None)):
    token = os.getenv("PIPELINE_TOKEN_INTERNO", "")
    if not token:
        raise HTTPException(503, "PIPELINE_TOKEN_INTERNO sin configurar")
    if not x_token_interno or not hmac.compare_digest(x_token_interno.encode(), token.encode()):
        raise HTTPException(401, "Token interno invalido")

    libre = memoria_disponible_gib()
    if libre is not None and libre < _memoria_minima():
        raise HTTPException(409, f"Memoria libre insuficiente: {libre:.1f} GiB (minimo {_memoria_minima():.0f} GiB)")

    candado = Candado(ruta_candado())
    if not candado.tomar():
        raise HTTPException(409, "Ya hay un entrenamiento en curso")
    try:
        env = dict(os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", PYTHONUNBUFFERED="1",
                   PYTHONPATH=os.pathsep.join(filter(None, [str(RAIZ), os.environ.get("PYTHONPATH", "")])))
        fds: tuple = ()
        if os.name != "nt":  # el trabajo hereda el candado: no hay hueco entre el 202 y su arranque
            env["BETO_LOCK_FD"] = str(candado.fd)
            fds = (candado.fd,)
        cmd = [sys.executable, "-m", "pipeline.semantic.reentrenamiento.trabajo",
               "--tarea", str(cuerpo.id_tarea), "--version", cuerpo.version]
        try:
            p = _lanzar(cmd, env, fds, dir_versiones() / f"trabajo_{cuerpo.id_tarea}.log")
        except OSError as e:
            log.error("No se pudo lanzar el entrenamiento: %s", type(e).__name__)
            raise HTTPException(500, "No se pudo lanzar el entrenamiento")
        _reaper(p)
    finally:
        candado.soltar()  # el hijo conserva su copia del descriptor (POSIX) y con ella el candado
    log.info("Entrenamiento %s lanzado (tarea %s, pid %s)", cuerpo.version, cuerpo.id_tarea, p.pid)
    return {"aceptado": True, "id_tarea": cuerpo.id_tarea, "version": cuerpo.version, "pid": p.pid}
