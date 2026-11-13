"""
backend/services/tareas_dataops.py
----------------------------------
Progreso de tareas largas de DataOps (migración 008). Cada escritura usa su propia sesión y confirma al
instante, independiente de la transacción de la tarea: así la consolidación (una sola transacción al final)
puede reportar avance mientras corre, y cualquier worker de la API puede leerlo.
"""

import functools
import json
import logging
import os
import threading
import time
from collections import deque
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import text

from core.database import SessionLocal

INTERVALO_SEG = 1.0      # como mucho una escritura de avance por segundo y tarea
# F14-L1: eventos legibles de la lectura para la consola en vivo. DATAOPS_EVENTOS_LECTURA=0 los apaga (regresión de tiempo L3).
EVENTOS_LECTURA_ACTIVO = os.getenv("DATAOPS_EVENTOS_LECTURA", "1").strip().lower() not in ("0", "false", "no", "off", "")
TOPE_EVENTOS = 200       # anillo: solo los últimos 200 eventos viven en la base
INTERVALO_EVENTOS_SEG = 1.0  # como mucho un volcado de eventos por segundo y tarea
SIN_LATIDO_SEG = 300     # EN_CURSO sin avance en 5 min: la API se reinició y la tarea no terminará
MENSAJE_ERROR_PUBLICO = "El proceso se interrumpió. Revisa el lote antes de reintentarlo."

_ultima_escritura: Dict[int, float] = {}
_ultima_verificacion_cancel: Dict[int, tuple] = {}
logger = logging.getLogger("tareas_dataops")


def _sin_romper(fn):
    """El seguimiento es auxiliar: si la base no responde, la ingesta o la consolidación siguen sin él."""
    @functools.wraps(fn)
    def envoltura(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except Exception as e:
            logger.warning("Seguimiento de tarea no disponible (%s): %s", fn.__name__, e)
            return [] if fn.__name__ == "activas" else None
    return envoltura


def _ejecutar(sql: str, params: Dict[str, Any]):
    db = SessionLocal()
    try:
        r = db.execute(text(sql), params)
        db.commit()
        return r
    finally:
        db.close()


@_sin_romper
def crear(tipo: str, id_lote: Optional[int], total: int = 0, usuario: Optional[str] = None) -> int:
    db = SessionLocal()
    try:
        tid = db.execute(text("""
            INSERT INTO public.dataops_tarea (tipo, id_lote, total, iniciado_por)
            VALUES (:t, :l, :n, :u) RETURNING id"""), {"t": tipo, "l": id_lote, "n": total, "u": usuario}).scalar()
        db.commit()
        return tid
    finally:
        db.close()


def crear_en_sesion(db, tipo, id_lote):
    """Reserva bajo el bloqueo del lote; el llamador confirma la misma transacción."""
    return db.execute(text("""
        INSERT INTO public.dataops_tarea (tipo, id_lote, total)
        VALUES (:t, :l, 0) RETURNING id
    """), {'t': tipo, 'l': id_lote}).scalar()


@_sin_romper
def avanzar(tid: Optional[int], procesados: int, total: Optional[int] = None, forzar: bool = False) -> None:
    if not tid:
        return
    ahora = time.monotonic()
    if not forzar and ahora - _ultima_escritura.get(tid, 0.0) < INTERVALO_SEG:
        return
    _ultima_escritura[tid] = ahora
    _ejecutar("""
        UPDATE public.dataops_tarea SET procesados = :p, total = COALESCE(:n, total),
               actualizado_en = CURRENT_TIMESTAMP WHERE id = :id""", {"p": procesados, "n": total, "id": tid})


@_sin_romper
def latir(tid: Optional[int]) -> None:
    """Señal de vida sin cambiar el avance, para escrituras en bloque largas (sin ella la regla de SIN_LATIDO_SEG
    da por interrumpida una tarea que sigue trabajando). Como mucho una escritura por INTERVALO_SEG, como avanzar()."""
    if not tid:
        return
    ahora = time.monotonic()
    if ahora - _ultima_escritura.get(tid, 0.0) < INTERVALO_SEG:
        return
    _ultima_escritura[tid] = ahora
    _ejecutar("UPDATE public.dataops_tarea SET actualizado_en = CURRENT_TIMESTAMP WHERE id = :id", {"id": tid})


class _AnilloEventos:
    """Estado en memoria de UNA tarea en el proceso que la ejecuta (las demás workers solo leen la columna `eventos`)."""
    __slots__ = ("n", "crudos", "eventos", "ultimo_vuelco", "sucio", "timer", "lock_vuelco")

    def __init__(self):
        self.n = 0                                     # último índice asignado (monotónico)
        self.crudos = deque(maxlen=TOPE_EVENTOS)       # referencias a lo ya calculado, sin armar todavía
        self.eventos: List[Dict[str, Any]] = []        # eventos ya armados y enmascarados (anillo de la columna)
        self.ultimo_vuelco = float("-inf")             # reloj monotónico del último volcado
        self.sucio = False                             # hay eventos que la base aún no tiene
        self.timer: Optional[threading.Timer] = None
        self.lock_vuelco = threading.Lock()            # un solo volcado a la vez (hilo de la lectura y temporizador)


_anillos: Dict[int, _AnilloEventos] = {}
_lock_anillos = threading.Lock()


def _iso_utc(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def registrar_evento(tid: Optional[int], crudo: Dict[str, Any]) -> None:
    """
    Anota el resultado que la cascada ya calculó para una fila. Costo mínimo: asigna el índice, guarda la referencia
    y, si pasó 1 s desde el último volcado, vuelca por lote. El texto se enmascara al armar el evento (construir_evento).
    """
    if not tid or not EVENTOS_LECTURA_ACTIVO:
        return
    with _lock_anillos:
        a = _anillos.get(tid)
        if a is None:
            a = _anillos[tid] = _AnilloEventos()
        a.n += 1
        a.crudos.append((a.n, time.time(), crudo))
        a.sucio = True
        toca = time.monotonic() - a.ultimo_vuelco >= INTERVALO_EVENTOS_SEG
    if toca:
        _volcar_eventos(tid)


def cerrar_bloque_eventos(tid: Optional[int]) -> None:
    """
    Fin de un bloque de filas: la inferencia del siguiente puede tardar minutos sin eventos nuevos. Si ya pasó 1 s se vuelca
    ahora; si no, un temporizador volcará lo pendiente cuando se cumpla (nunca más de una escritura por segundo).
    """
    if not tid or not EVENTOS_LECTURA_ACTIVO:
        return
    with _lock_anillos:
        a = _anillos.get(tid)
        if a is None or not a.sucio:
            return
        resto = INTERVALO_EVENTOS_SEG - (time.monotonic() - a.ultimo_vuelco)
        if resto > 0:
            if a.timer is None:
                a.timer = threading.Timer(resto + 0.05, _volcar_eventos, args=(tid,))
                a.timer.daemon = True
                a.timer.start()
            return
    _volcar_eventos(tid)


def _escribir_eventos(tid: int, eventos: List[Dict[str, Any]]) -> None:
    _ejecutar("UPDATE public.dataops_tarea SET eventos = CAST(:e AS jsonb) WHERE id = :id",
              {"e": json.dumps(eventos, ensure_ascii=False, default=str), "id": tid})


def _volcar_eventos(tid: int, final: bool = False) -> None:
    """Arma (enmascarado) lo pendiente y escribe el anillo completo (≤ 200 eventos). `final` ignora la espera de 1 s."""
    from services.eventos_lectura import construir_evento

    with _lock_anillos:
        a = _anillos.get(tid)
    if a is None:
        return
    with a.lock_vuelco:
        with _lock_anillos:
            if a.timer is not None:
                a.timer.cancel()  # inocuo si es el propio temporizador el que ejecuta este volcado
                a.timer = None
            if not final and time.monotonic() - a.ultimo_vuelco < INTERVALO_EVENTOS_SEG:
                return
            crudos = list(a.crudos)
            a.crudos.clear()
            sucio = a.sucio
            a.sucio = False
            a.ultimo_vuelco = time.monotonic()
            if final:
                _anillos.pop(tid, None)
        if not sucio and not crudos:
            return
        for n, epoch, crudo in crudos:
            a.eventos.append(construir_evento(n, _iso_utc(epoch), crudo))
        del a.eventos[:-TOPE_EVENTOS]
        try:
            _escribir_eventos(tid, a.eventos)
        except Exception as e:  # auxiliar: la lectura sigue; el próximo volcado reintenta con el anillo completo
            logger.warning("No se pudieron guardar los eventos de la tarea %s: %s", tid, e)
            if not final:
                with _lock_anillos:
                    a.sucio = True


def volcar_eventos_final(tid: Optional[int]) -> None:
    """Volcado final (al terminar, fallar o cancelar): deja lo pendiente en la base y libera la memoria de la tarea."""
    if not tid:
        return
    try:
        _volcar_eventos(tid, final=True)
    except Exception as e:
        logger.warning("No se pudo cerrar el anillo de eventos de la tarea %s: %s", tid, e)
        with _lock_anillos:
            _anillos.pop(tid, None)


@_sin_romper
def leer_eventos(tid: int, desde: int = 0) -> Dict[str, Any]:
    """Eventos con n > desde, en orden. `siguiente` es el cursor para la próxima consulta; `omitidos` cuenta los que el anillo ya soltó."""
    db = SessionLocal()
    try:
        crudo = db.execute(text("SELECT eventos FROM public.dataops_tarea WHERE id = :id"), {"id": tid}).scalar()
    finally:
        db.close()
    if isinstance(crudo, str):
        crudo = json.loads(crudo)
    todos = [e for e in (crudo or []) if isinstance(e, dict) and isinstance(e.get("n"), int)]
    nuevos = sorted((e for e in todos if e["n"] > desde), key=lambda e: e["n"])
    siguiente = max(desde, nuevos[-1]["n"]) if nuevos else desde
    omitidos = max(0, nuevos[0]["n"] - desde - 1) if nuevos else 0
    return {"eventos": nuevos, "siguiente": siguiente, "omitidos": omitidos}


@_sin_romper
def terminar(tid: Optional[int], resultado: Optional[Dict[str, Any]] = None) -> None:
    if not tid:
        return
    volcar_eventos_final(tid)  # antes del cambio de estado: quien ve COMPLETADA ya encuentra todos los eventos
    _ultima_escritura.pop(tid, None)
    _finalizar(tid, "COMPLETADA", resultado or {})


@_sin_romper
def fallar(tid: Optional[int], error: str) -> None:
    if not tid:
        return
    volcar_eventos_final(tid)
    _ultima_escritura.pop(tid, None)
    _ultima_verificacion_cancel.pop(tid, None)
    _finalizar(tid, "ERROR", {}, str(error)[:2000])


@_sin_romper
def cancelar(tid: Optional[int], usuario: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Cancela una tarea EN_CURSO marcándola como ERROR con motivo explícito de cancelación."""
    if not tid:
        return None
    volcar_eventos_final(tid)  # solo hace algo si esta worker es la que ejecuta la lectura
    _ultima_escritura.pop(tid, None)
    _ultima_verificacion_cancel[tid] = (time.monotonic(), True)
    motivo = f"Cancelada por el usuario ({usuario})." if usuario else "Cancelada por el usuario."
    _finalizar(tid, "ERROR", {"cancelada": True}, motivo)
    return obtener(tid)


@_sin_romper
def cancelar_por_lote(id_lote: int, motivo: str = "Cancelada por reinicio de lote.") -> int:
    """Marca como ERROR todas las tareas EN_CURSO asociadas a un lote."""
    db = SessionLocal()
    try:
        filas = db.execute(text("""
            UPDATE public.dataops_tarea
               SET estado = 'ERROR',
                   error = :motivo,
                   actualizado_en = CURRENT_TIMESTAMP,
                   terminado_en = CURRENT_TIMESTAMP
             WHERE id_lote = :l AND estado = 'EN_CURSO'
         RETURNING id
        """), {"l": id_lote, "motivo": motivo[:2000]}).all()
        db.commit()
        for f in filas:
            _ultima_escritura.pop(f.id, None)
            _ultima_verificacion_cancel[f.id] = (time.monotonic(), True)
        return len(filas)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


@_sin_romper
def esta_cancelada(tid: Optional[int]) -> bool:
    """Devuelve True si la tarea dejó de estar EN_CURSO (ej. cancelada por el usuario). Cacheado 1s."""
    if not tid:
        return False
    ahora = time.monotonic()
    prev = _ultima_verificacion_cancel.get(tid)
    if prev and (ahora - prev[0] < INTERVALO_SEG):
        return prev[1]
    db = SessionLocal()
    try:
        estado = db.execute(
            text("SELECT estado FROM public.dataops_tarea WHERE id = :id"),
            {"id": tid},
        ).scalar()
        cancelada = estado is not None and estado != "EN_CURSO"
        _ultima_verificacion_cancel[tid] = (ahora, cancelada)
        return cancelada
    finally:
        db.close()


def _finalizar(tid: int, estado: str, resultado: dict, error: Optional[str] = None):
    """Termina una sola vez y persiste el aviso para los dos roles de DataOps."""
    import json
    from models.notification import Notification

    db = SessionLocal()
    try:
        fila = db.execute(text("""
            UPDATE public.dataops_tarea SET estado = :estado,
                procesados = CASE WHEN :estado = 'COMPLETADA' THEN GREATEST(procesados, total) ELSE procesados END,
                resultado = CAST(:resultado AS jsonb), error = :error,
                actualizado_en = CURRENT_TIMESTAMP, terminado_en = CURRENT_TIMESTAMP
            WHERE id = :id AND estado = 'EN_CURSO' RETURNING tipo, id_lote
        """), {"id": tid, "estado": estado, "resultado": json.dumps(resultado, default=str), "error": error}).first()
        if fila:
            nombre, paso = {
                "INGESTA": ("Carga de archivos", "texto"),
                "LECTURA_BETO": ("Lectura de BETO", "beto"),
                "PREPARACION_REVISION": ("Preparación de revisión", "revision"),
                "CONSOLIDACION": ("Consolidación de registros", "revision"),
            }.get(fila.tipo, ("Procesamiento", "revision"))
            ok = estado == "COMPLETADA"
            mensaje = "El proceso terminó. Abre el lote para revisar los resultados." if ok else "El proceso se interrumpió. Revisa el lote antes de reintentarlo."
            if ok and fila.tipo == "INGESTA":
                from core.plural import plural
                _ok = int(resultado.get('exitosos', 0) or 0)
                _ko = int(resultado.get('fallidos', 0) or 0)
                mensaje = (
                    f"{_ok} {plural(_ok, 'archivo procesado', 'archivos procesados')} "
                    f"y {_ko} {plural(_ko, 'archivo sin procesar', 'archivos sin procesar')}."
                )
            for rol in ("ADMIN", "AUDITOR_CALIDAD"):
                db.add(Notification(
                    title=f"{nombre} {'terminada' if ok else 'interrumpida'} · Lote #{fila.id_lote}",
                    message=mensaje, category="DataOps", severity="SUCCESS" if ok else "ERROR",
                    role_target=rol, link=f"/dataops/lote/{fila.id_lote}/{paso}" if ok else "/dataops/ingesta",
                ))
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


_COLS = """id, tipo, id_lote, estado, total, procesados, resultado, error, iniciado_por,
           EXTRACT(EPOCH FROM (COALESCE(terminado_en, CURRENT_TIMESTAMP) - iniciado_en)) AS transcurrido,
           EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - actualizado_en)) AS sin_latido"""


def ultima_en_sesion(db, id_lote, tipo):
    """Consulta obligatoria para reservar trabajo; un fallo no debe permitir otro análisis."""
    fila = db.execute(text(f"""SELECT {_COLS} FROM public.dataops_tarea
        WHERE id_lote = :l AND tipo = :t ORDER BY id DESC LIMIT 1"""), {'l': id_lote, 't': tipo}).first()
    return _serializar(fila)


def _serializar(r) -> Optional[Dict[str, Any]]:
    if r is None:
        return None
    d = dict(r._mapping)
    estado = d["estado"]
    if estado == "EN_CURSO" and float(d.pop("sin_latido") or 0) > SIN_LATIDO_SEG:
        estado, d["error"] = "ERROR", MENSAJE_ERROR_PUBLICO
        fallar(d["id"], d["error"])
    d.pop("sin_latido", None)
    if estado == "ERROR":
        # El detalle técnico queda en el servidor; puede contener filas o parámetros de SQL.
        d["error"] = MENSAJE_ERROR_PUBLICO
    transcurrido = float(d["transcurrido"] or 0)
    total, hechos = d["total"] or 0, d["procesados"] or 0
    restante = None
    if estado == "EN_CURSO" and total and 0 < hechos < total:
        restante = round(transcurrido / hechos * (total - hechos))
    d.update({
        "estado": estado,
        "transcurrido_seg": round(transcurrido),
        "restante_seg": restante,
        "porcentaje": round(hechos * 100 / total, 1) if total else 0.0,
    })
    del d["transcurrido"]
    return d


@_sin_romper
def obtener(tid: int) -> Optional[Dict[str, Any]]:
    db = SessionLocal()
    try:
        return _serializar(db.execute(text(f"SELECT {_COLS} FROM public.dataops_tarea WHERE id = :id"),
                                      {"id": tid}).first())
    finally:
        db.close()


@_sin_romper
def activas(horas: int = 24) -> list:
    """Tareas EN_CURSO recientes (para el panel global de la SPA), más las terminadas hace menos de 2 min."""
    db = SessionLocal()
    try:
        filas = db.execute(text(f"""
            SELECT {_COLS} FROM public.dataops_tarea
             WHERE iniciado_en > CURRENT_TIMESTAMP - make_interval(hours => :h)
               AND (estado = 'EN_CURSO' OR terminado_en > CURRENT_TIMESTAMP - INTERVAL '2 minutes')
             ORDER BY id DESC LIMIT 20"""), {"h": horas}).all()
        return [t for t in (_serializar(f) for f in filas) if t]
    finally:
        db.close()


@_sin_romper
def ultima(id_lote: int, tipo: str) -> Optional[Dict[str, Any]]:
    """Tarea más reciente de ese tipo para el lote (en curso o la última terminada)."""
    db = SessionLocal()
    try:
        return _serializar(db.execute(text(f"""
            SELECT {_COLS} FROM public.dataops_tarea WHERE id_lote = :l AND tipo = :t
            ORDER BY id DESC LIMIT 1"""), {"l": id_lote, "t": tipo}).first())
    finally:
        db.close()
