"""B8 (v1.1): eventos de negocio con enlace profundo hacia el servicio de notificaciones.

Esquema comun: {tipo, titulo, mensaje, ruta, filtros, nivel, creado_en}.
Tipos: kpi_semaforo | lote_revision | carga_consolidada.
Nada aqui puede romper una carga: todo fallo se registra y se descarta.
"""
import hashlib
import hmac
import json
import logging
import os
import urllib.request
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urlencode

from sqlalchemy import text

logger = logging.getLogger("eventos_negocio")

TIPOS = ("kpi_semaforo", "lote_revision", "carga_consolidada")
NIVELES = ("info", "exito", "alerta", "critico")
_ETIQUETA = {"VERDE": "verde", "AMBAR": "ámbar", "ROJO": "rojo"}
_NIVEL_SEMAFORO = {"VERDE": "exito", "AMBAR": "alerta", "ROJO": "critico"}
_SEVERIDAD = {"info": "INFO", "exito": "SUCCESS", "alerta": "WARNING", "critico": "ERROR"}
_ROLES = ("ADMIN", "AUDITOR_CALIDAD")
RUTA_ENVIO = "/api/v1/notifications/eventos"


def token_servicio() -> str:
    """Token entre servicios derivado de SECRET_KEY (nunca viaja la clave)."""
    clave = os.getenv("SECRET_KEY", "dev_secret_key_change_me_in_prod")
    return hmac.new(clave.encode(), b"eventos-negocio", hashlib.sha256).hexdigest()


def construir_evento(tipo: str, titulo: str, mensaje: str, ruta: str,
                     filtros: Optional[Dict[str, Any]] = None, nivel: str = "info") -> Dict[str, Any]:
    if tipo not in TIPOS:
        raise ValueError(f"tipo de evento invalido: {tipo}")
    if nivel not in NIVELES:
        raise ValueError(f"nivel invalido: {nivel}")
    if not ruta.startswith("/"):
        raise ValueError("la ruta debe empezar con '/'")
    return {"tipo": tipo, "titulo": titulo, "mensaje": mensaje, "ruta": ruta,
            "filtros": dict(filtros or {}), "nivel": nivel,
            "creado_en": datetime.now(timezone.utc).isoformat()}


def _ruta(base: str, **q: Any) -> str:
    q = {k: v for k, v in q.items() if v is not None}
    return f"{base}?{urlencode(q)}" if q else base


# ── Lectura de semaforos ────────────────────────────────────────────────
def leer_semaforos(db=None) -> Dict[str, Dict[str, Any]]:
    """{codigo: {nombre, perspectiva, semaforo, gestion}} de la gestion vigente. {} si falla."""
    from core.database import SessionLocal
    propia = db is None
    db = db or SessionLocal()
    try:
        gestion = db.execute(text("SELECT max(gestion) FROM bi.vw_cmi_gestiones")).scalar()
        if gestion is None:
            return {}
        filas = db.execute(text(
            "SELECT codigo, nombre, perspectiva, semaforo FROM bi.vw_cmi_scorecard WHERE gestion = :g"),
            {"g": gestion}).all()
        return {r[0]: {"nombre": r[1], "perspectiva": r[2], "semaforo": r[3], "gestion": int(gestion)} for r in filas}
    except Exception:
        logger.warning("No se pudieron leer los semaforos del CMI", exc_info=True)
        return {}
    finally:
        if propia:
            db.close()


def eventos_cambio_semaforo(antes: Dict[str, Dict[str, Any]], despues: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Un evento por KPI cuyo semaforo cambio (solo codigos presentes en ambas lecturas)."""
    eventos = []
    for codigo in sorted(set(antes) & set(despues)):
        a, d = antes[codigo], despues[codigo]
        if a["semaforo"] == d["semaforo"]:
            continue
        de = _ETIQUETA.get(a["semaforo"], "sin evaluar")
        a_ = _ETIQUETA.get(d["semaforo"], "sin evaluar")
        eventos.append(construir_evento(
            "kpi_semaforo", "Indicador cambió de semáforo",
            f"«{d['nombre']}» pasó de {de} a {a_} en la gestión {d['gestion']}.",
            _ruta("/cmi", perspectiva=d["perspectiva"], kpi=codigo),
            {"perspectiva": d["perspectiva"], "kpi": codigo, "gestion": d["gestion"],
             "semaforo_anterior": a["semaforo"], "semaforo_nuevo": d["semaforo"]},
            _NIVEL_SEMAFORO.get(d["semaforo"], "info")))
    return eventos


# ── Emision ─────────────────────────────────────────────────────────────
def _enviar_http(evento: Dict[str, Any]) -> None:
    base = os.getenv("NOTIFICATIONS_SERVICE_URL", "http://notifications-service:8002").rstrip("/")
    req = urllib.request.Request(
        base + RUTA_ENVIO, data=json.dumps(evento).encode(), method="POST",
        headers={"Content-Type": "application/json", "X-Servicio-Token": token_servicio()})
    with urllib.request.urlopen(req, timeout=3) as r:
        r.read()


def _persistir(evento: Dict[str, Any]) -> None:
    from core.database import SessionLocal
    from services.notification_service import NotificationService
    db = SessionLocal()
    try:
        for rol in _ROLES:
            NotificationService.create_notification(
                db=db, title=evento["titulo"][:200], message=evento["mensaje"],
                category="CMI" if evento["tipo"] == "kpi_semaforo" else "DataOps",
                severity=_SEVERIDAD[evento["nivel"]], role_target=rol, link=evento["ruta"][:255])
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def publicar(evento: Dict[str, Any], enviar: Optional[Callable[[Dict[str, Any]], None]] = None,
             persistir: Optional[Callable[[Dict[str, Any]], None]] = _persistir) -> bool:
    """Persiste (tabla notifications existente) y empuja al WebSocket. Nunca lanza."""
    ok = True
    for paso, fn in (("persistencia", persistir), ("envio", enviar or _enviar_http)):
        if fn is None:
            continue
        try:
            fn(evento)
        except Exception as e:
            ok = False
            logger.warning("Evento %s: fallo de %s (%s); la carga continua", evento.get("tipo"), paso, e)
    return ok


# ── Enganche con la consolidacion ───────────────────────────────────────
def antes_de_consolidar() -> Dict[str, Dict[str, Any]]:
    try:
        return leer_semaforos()
    except Exception:
        return {}


def tras_consolidar(antes: Dict[str, Dict[str, Any]], id_lote: Optional[int], solo_revision: bool,
                    registros: int, casos_revision: int,
                    leer: Callable[[], Dict[str, Dict[str, Any]]] = leer_semaforos,
                    enviar: Optional[Callable[[Dict[str, Any]], None]] = None,
                    persistir: Optional[Callable[[Dict[str, Any]], None]] = _persistir) -> List[Dict[str, Any]]:
    """Construye y publica los eventos de una carga. Devuelve los eventos emitidos."""
    emitidos: List[Dict[str, Any]] = []
    try:
        lote = {"id_lote": id_lote} if id_lote else {}
        if not solo_revision:
            emitidos.append(construir_evento(
                "carga_consolidada", "Carga consolidada",
                f"Se consolidaron {registros} registros en el almacén de datos."
                + (f" Lote {id_lote}." if id_lote else ""),
                _ruta("/dataops/ingesta"), {**lote, "registros": registros}, "exito"))
            emitidos.extend(eventos_cambio_semaforo(antes or {}, leer()))
        if casos_revision > 0:
            ruta = f"/dataops/lote/{id_lote}/revision" if id_lote else "/dataops/revision"
            emitidos.append(construir_evento(
                "lote_revision", "Lote listo para revisión",
                f"{casos_revision} casos esperan revisión humana"
                + (f" en el lote {id_lote}." if id_lote else "."),
                ruta, {**lote, "casos": casos_revision}, "alerta"))
        for ev in emitidos:
            publicar(ev, enviar=enviar, persistir=persistir)
    except Exception:
        logger.warning("No se pudieron emitir los eventos de negocio de la carga", exc_info=True)
    return emitidos
