"""F15-6: lógica del reentrenamiento de BETO desde la API (estado, entrenar, cancelar, activar).

Nada de lo que sale de aquí lleva texto de ejemplos, nombres ni `ids_staging`: solo conteos, versiones y métricas.
Las llamadas a `pipeline` (red interna de docker, cabecera X-Token-Interno) pasan por `_post_pipeline` y `_get_pipeline`
para poder simularlas en las pruebas.
"""
from __future__ import annotations

import logging
import os
import re
import threading
import time
from decimal import Decimal
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from models.log_auditoria_nlp import LogAuditoriaNlp
from services import tareas_dataops

logger = logging.getLogger("beto_modelo")

VERSION_TESIS = "beto-v2"
EPOCAS = 3
TTL_EJEMPLOS_SEG = 60.0
ESPERA_ACTIVAR_SEG = 15.0
CONFIRMACIONES = 3  # /health consecutivos con la versión nueva (cubre los 2 workers de pipeline)
PREFIJO_BITACORA = "MODELO_BETO_"  # services.auditoria_hitl lo excluye de las correcciones humanas
_LLAVES_PROHIBIDAS = {"ids_staging", "texto", "texto_original", "ejemplos", "nombres", "tokens", "tags"}


class ErrorModelo(Exception):
    """Error de negocio con código HTTP."""

    def __init__(self, codigo: int, detalle: str, **extra: Any):
        super().__init__(detalle)
        self.codigo, self.detalle, self.extra = codigo, detalle, extra


# ── Utilidades ─────────────────────────────────────────────────────────────────
def _limpio(v: Any) -> Any:
    """Decimal -> float, fecha -> ISO y sin llaves que puedan llevar texto o ids de la bandeja."""
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, dict):
        return {k: _limpio(x) for k, x in v.items() if k not in _LLAVES_PROHIBIDAS}
    if isinstance(v, (list, tuple)):
        return [_limpio(x) for x in v]
    if hasattr(v, "isoformat"):
        return v.isoformat()
    return v


def _fila(r) -> Optional[Dict[str, Any]]:
    return None if r is None else _limpio(dict(r._mapping))


_COLS_VERSION = ("version, estado, activo, es_version_tesis, version_padre, id_tarea, n_train_base, n_ejemplos_hitl, "
                 "best_epoch, best_dev_f1, f1_gold_estricto, f1_referencia, puerta, fuente_metricas, modelo_base, "
                 "creado_por, creado_en, promovido_por, promovido_en, retirado_en")


def url_pipeline() -> str:
    return os.getenv("BETO_PIPELINE_URL", "http://pipeline:8006").rstrip("/")


def _cabeceras() -> Dict[str, str]:
    token = os.getenv("PIPELINE_TOKEN_INTERNO", "")
    if not token:
        raise ErrorModelo(503, "PIPELINE_TOKEN_INTERNO sin configurar en la API.")
    return {"X-Token-Interno": token}


def _post_pipeline(ruta: str, cuerpo: Optional[Dict[str, Any]] = None, timeout: float = 10.0) -> requests.Response:
    return requests.post(url_pipeline() + ruta, json=cuerpo, headers=_cabeceras(), timeout=timeout)


def _get_pipeline(ruta: str, timeout: float = 3.0) -> requests.Response:
    return requests.get(url_pipeline() + ruta, timeout=timeout)


# ── Lectura de versiones ───────────────────────────────────────────────────────
def version_activa(db) -> Optional[Dict[str, Any]]:
    return _fila(db.execute(text(f"SELECT {_COLS_VERSION} FROM app.beto_modelo_version WHERE activo")).first())


def listar_versiones(db) -> List[Dict[str, Any]]:
    filas = db.execute(text(f"SELECT {_COLS_VERSION} FROM app.beto_modelo_version ORDER BY id DESC")).fetchall()
    return [_fila(r) for r in filas]


def metricas_version(db, version: Optional[str]) -> Dict[str, Any]:
    cond, par = ("activo", {}) if not version else ("version = :v", {"v": version})
    r = db.execute(text(
        "SELECT version, estado, activo, es_version_tesis, modelo_base, best_epoch, best_dev_f1, f1_gold_estricto, "
        f"f1_referencia, metricas, puerta, fuente_metricas FROM app.beto_modelo_version WHERE {cond}"), par).first()
    if r is None:
        raise ErrorModelo(404, "Versión no encontrada.")
    d = _fila(r)
    m = d.pop("metricas") or {}
    d["metricas"] = m
    d["f1_relajado"] = m.get("f1_relajado_por_tipo") or (m.get("gold_510") or {}).get("relajado")
    d["informativos"] = {k: m[k] for k in ("layouts_5", "test_conll") if k in m}
    return d


# ── Ejemplos nuevos (cache 60 s, sin texto) ────────────────────────────────────
_cache: Dict[str, Any] = {"t": 0.0, "datos": None}
_lock_cache = threading.Lock()


def _calcular_ejemplos(db) -> Dict[str, Any]:
    """Convierte las correcciones humanas con el conversor de F15-1. Devuelve solo ids por ejemplo (sin texto)."""
    from services import beto_ejemplos_hitl as H
    raiz = Path(os.getenv("BETO_RAIZ", str(H._RAIZ)))
    datos = Path(os.getenv("BETO_DATOS_DIR", str(raiz / "data")))
    from scripts.f15_inventario_ejemplos import _cargar_referencias, _contador
    personas, t_gold, t_dev = _cargar_referencias(datos / "test_gold_real.jsonl", datos / "dev_robusto.jsonl")
    modelo = next((p for p in (raiz / "pipeline" / "semantic" / "beto_local", raiz / "monolito" / "pipeline" / "semantic" / "beto_local", Path("/app/pipeline/semantic/beto_local"))
                   if p.exists()), None)
    if modelo is None:
        raise FileNotFoundError("beto_local")
    filas, _ = H.leer_filas_resueltas(db)
    res = H.convertir_filas(filas, _contador(modelo), personas, t_gold, t_dev)
    del filas
    from collections import Counter
    etq = Counter(s["tipo"] for e in res["ejemplos"] for s in e["spans"])
    mot = Counter(res["descartes"].values())
    return {
        "ids_por_ejemplo": [list(e["ids_staging"]) for e in res["ejemplos"]],
        "por_etiqueta": {k: etq.get(k, 0) for k in H.ETIQUETAS_NER},
        "descartados_por_motivo": {m: mot.get(m, 0) for m in H.MOTIVOS},
        "sha256": H.sha256_conjunto(res["ejemplos"]),
    }


def ejemplos_nuevos(db, ids_entrenados: List[int]) -> Dict[str, Any]:
    from services import beto_ejemplos_hitl as H
    minimo = H.minimo_para_entrenar()
    with _lock_cache:
        vigente = _cache["datos"] is not None and time.monotonic() - _cache["t"] < TTL_EJEMPLOS_SEG
        if not vigente:
            try:
                _cache["datos"] = _calcular_ejemplos(db)
                _cache["t"] = time.monotonic()
            except Exception as e:  # noqa: BLE001  la ficha del modelo no debe caerse por el conteo
                logger.warning("Conteo de ejemplos nuevos no disponible: %s", type(e).__name__)
                _cache["datos"], _cache["t"] = None, 0.0
                return {"n": None, "minimo": minimo, "disponible": False, "por_etiqueta": {},
                        "descartados_por_motivo": {}, "_sha256": None}
        d = _cache["datos"]
    ya = set(ids_entrenados or [])
    n = sum(1 for ids in d["ids_por_ejemplo"] if not (set(ids) & ya))
    return {"n": n, "minimo": minimo, "disponible": True, "por_etiqueta": d["por_etiqueta"],
            "descartados_por_motivo": d["descartados_por_motivo"], "_sha256": d["sha256"]}


def vaciar_cache() -> None:
    with _lock_cache:
        _cache["datos"], _cache["t"] = None, 0.0


# ── Entrenamiento en curso y razón de puede_entrenar ───────────────────────────
def tarea_en_curso(db) -> Optional[Dict[str, Any]]:
    return _fila(db.execute(text(
        "SELECT t.id, v.version, v.estado AS estado_version, t.procesados, t.total FROM public.dataops_tarea t "
        "LEFT JOIN app.beto_modelo_version v ON v.id_tarea = t.id "
        "WHERE t.tipo = 'ENTRENAMIENTO_BETO' AND t.estado = 'EN_CURSO' ORDER BY t.id DESC LIMIT 1")).first())


def _entrenamiento(db) -> Optional[Dict[str, Any]]:
    t = tarea_en_curso(db)
    if t is None:
        return None
    info = tareas_dataops.obtener(t["id"]) or {}
    total, hecho = int(t["total"] or 0), int(t["procesados"] or 0)
    pasos = max(1, (total - 1) // EPOCAS) if total > 1 else 0
    fase = {"ENTRENANDO": "entrenando", "EVALUANDO": "evaluando"}.get(t["estado_version"] or "", "preparando")
    if fase == "entrenando" and hecho == 0:
        fase = "preparando"
    epoch = min(EPOCAS, hecho // pasos + 1) if (pasos and fase == "entrenando") else (EPOCAS if fase == "evaluando" else 0)
    eventos = tareas_dataops.leer_eventos(t["id"]).get("eventos", [])
    eventos = [_limpio(e) for e in eventos if e.get("tipo") == "epoca"]
    eta = eventos[-1].get("eta_s") if eventos else None
    if eta is None and info.get("restante_seg") is not None:
        eta = info["restante_seg"]
    return {"id_tarea": t["id"], "version": t["version"], "fase": fase, "epoch": epoch, "epochs": EPOCAS,
            "procesados": hecho, "total": total, "eta_s": eta, "eventos": eventos}


def _razon(db, n: Dict[str, Any], en_curso: Optional[Dict[str, Any]]) -> Tuple[bool, str, Optional[Dict[str, Any]]]:
    """(puede, razon, candidato_igual). Devuelve el candidato NO_PROMOVIDA con el mismo conjunto si lo hay."""
    if en_curso is not None:
        return False, "Hay un entrenamiento en curso.", None
    if not n["disponible"]:
        return False, "El conteo de ejemplos nuevos no está disponible.", None
    if n["n"] < n["minimo"]:
        return False, f"{n['n']} de {n['minimo']} ejemplos para poder entrenar.", None
    igual = _fila(db.execute(text(
        "SELECT version FROM app.beto_modelo_version WHERE estado = 'NO_PROMOVIDA' AND sha256_ejemplos = :s "
        "ORDER BY id DESC LIMIT 1"), {"s": n["_sha256"]}).first())
    if igual:
        return False, f"El conjunto de ejemplos ya dio un candidato no promovido ({igual['version']}).", igual
    return True, "Hay ejemplos nuevos suficientes.", None


def estado(db) -> Dict[str, Any]:
    act = version_activa(db) or {}
    ids = db.execute(text("SELECT ids_staging FROM app.beto_modelo_version WHERE activo")).scalar() or []
    n = ejemplos_nuevos(db, list(ids))
    en_curso = _entrenamiento(db)
    puede, razon, _ = _razon(db, n, en_curso)
    ultimo = _fila(db.execute(text(
        "SELECT version, estado, f1_gold_estricto, f1_referencia, puerta, n_ejemplos_hitl, creado_en "
        "FROM app.beto_modelo_version WHERE NOT activo AND estado IN ('NO_PROMOVIDA','ERROR','CANCELADA','PROMOVIDA','RETIRADA') "
        "AND NOT es_version_tesis ORDER BY id DESC LIMIT 1")).first())
    return {
        "activa": {"version": act.get("version"), "promovido_en": act.get("promovido_en"),
                   "f1_gold_estricto": act.get("f1_gold_estricto")},
        "version_tesis": VERSION_TESIS,
        "ejemplos_nuevos": {k: v for k, v in n.items() if not k.startswith("_")},
        "puede_entrenar": puede, "razon": razon,
        "entrenamiento": en_curso, "ultimo_candidato": ultimo,
    }


# ── Bitácora ───────────────────────────────────────────────────────────────────
def bitacora(db, usuario, accion: str, version: Optional[str], resultado: str) -> None:
    """Una fila en log_auditoria_nlp por POST (usuario, acción, versión, resultado). Sin texto de ejemplos."""
    db.add(LogAuditoriaNlp(
        texto_original=f"Modelo BETO: {accion} {version or '-'}"[:500],
        prediccion_beto=(version or "-")[:200],
        confianza_ia=1.0,
        correccion_humana=f"{PREFIJO_BITACORA}{accion}_{resultado} ({usuario.username})"[:200],
        usuario_auditor=usuario.id,
    ))
    db.commit()


# ── Entrenar ───────────────────────────────────────────────────────────────────
def _siguiente_version(db) -> str:
    nums = [int(m.group(1)) for (v,) in db.execute(text("SELECT version FROM app.beto_modelo_version")).fetchall()
            if (m := re.fullmatch(r"beto-r(\d+)", v or ""))]
    return f"beto-r{max(nums, default=0) + 1}"


def entrenar(db, usuario) -> Dict[str, Any]:
    act = version_activa(db) or {}
    ids = db.execute(text("SELECT ids_staging FROM app.beto_modelo_version WHERE activo")).scalar() or []
    n = ejemplos_nuevos(db, list(ids))
    puede, razon, _ = _razon(db, n, tarea_en_curso(db))
    if not puede:
        raise ErrorModelo(409, razon)
    version = _siguiente_version(db)
    try:
        tid = db.execute(text(
            "INSERT INTO public.dataops_tarea (tipo, id_lote, total, iniciado_por) "
            "VALUES ('ENTRENAMIENTO_BETO', NULL, 0, :u) RETURNING id"), {"u": usuario.username}).scalar()
        db.execute(text(
            "INSERT INTO app.beto_modelo_version (version, estado, activo, es_version_tesis, modelo_base, version_padre, "
            "id_tarea, sha256_ejemplos, creado_por) VALUES (:v, 'ENTRENANDO', false, false, "
            "'dccuchile/bert-base-spanish-wwm-cased', :p, :t, :s, :u)"),
            {"v": version, "p": act.get("version"), "t": tid, "s": n["_sha256"], "u": usuario.username})
        db.commit()
    except IntegrityError:
        db.rollback()  # índice único parcial: otro entrenamiento ganó la carrera
        raise ErrorModelo(409, "Hay un entrenamiento en curso.")

    def _fallar(mensaje: str) -> None:
        tareas_dataops.fallar(tid, mensaje)
        db.execute(text("UPDATE app.beto_modelo_version SET estado = 'ERROR' WHERE version = :v"), {"v": version})
        db.commit()

    try:
        r = _post_pipeline("/entrenamiento/iniciar", {"id_tarea": tid, "version": version})
    except ErrorModelo:
        _fallar("PIPELINE_TOKEN_INTERNO sin configurar")
        raise
    except requests.RequestException:
        _fallar("pipeline no respondió")
        raise ErrorModelo(503, "El servicio de inferencia no respondió; no se inició el entrenamiento.")
    if r.status_code == 409:
        _fallar("pipeline rechazó el inicio")
        try:
            motivo = str(r.json().get("detail") or "pipeline rechazó el inicio")
        except ValueError:
            motivo = "pipeline rechazó el inicio"
        raise ErrorModelo(409, motivo)
    if r.status_code != 202:
        _fallar(f"pipeline respondió {r.status_code}")
        raise ErrorModelo(503, "El servicio de inferencia no aceptó el entrenamiento.")
    vaciar_cache()
    return {"id_tarea": tid, "version": version}


# ── Cancelar ───────────────────────────────────────────────────────────────────
def cancelar(db, usuario, id_tarea: int) -> Dict[str, Any]:
    fila = db.execute(text("SELECT tipo, estado FROM public.dataops_tarea WHERE id = :i"), {"i": id_tarea}).first()
    if fila is None or fila[0] != "ENTRENAMIENTO_BETO":
        raise ErrorModelo(404, "Entrenamiento no encontrado.")
    if fila[1] != "EN_CURSO":
        raise ErrorModelo(409, "El entrenamiento no está en curso.")
    tareas_dataops.cancelar(id_tarea, usuario.username)
    version = db.execute(text(
        "UPDATE app.beto_modelo_version SET estado = 'CANCELADA' WHERE id_tarea = :i "
        "AND estado IN ('ENTRENANDO','EVALUANDO') RETURNING version"), {"i": id_tarea}).scalar()
    db.commit()
    if version is None:
        version = db.execute(text("SELECT version FROM app.beto_modelo_version WHERE id_tarea = :i"),
                             {"i": id_tarea}).scalar()
    vaciar_cache()
    return {"id_tarea": id_tarea, "version": version, "estado": "CANCELADA"}


# ── Activar / revertir ─────────────────────────────────────────────────────────
def _cambiar_activa(db, nueva: str, anterior: Optional[str], usuario: str, deshacer: bool = False) -> None:
    """Desactiva la anterior y activa la nueva en una transacción (el índice único parcial exige ese orden)."""
    if anterior:
        db.execute(text(
            "UPDATE app.beto_modelo_version SET activo = false, retirado_en = now(), "
            "estado = CASE WHEN es_version_tesis OR estado <> 'PROMOVIDA' THEN estado ELSE 'RETIRADA' END "
            "WHERE version = :v"), {"v": anterior})
    db.execute(text(
        "UPDATE app.beto_modelo_version SET activo = true, retirado_en = NULL, estado = 'PROMOVIDA', "
        "promovido_por = COALESCE(promovido_por, :u), promovido_en = COALESCE(promovido_en, now()) WHERE version = :v"),
        {"v": nueva, "u": usuario})
    db.commit()


def _confirmar_en_pipeline(version: str, espera: float = ESPERA_ACTIVAR_SEG) -> bool:
    limite = time.monotonic() + espera
    try:
        _post_pipeline("/modelo/recargar", timeout=min(espera, 12.0))
    except (requests.RequestException, ErrorModelo):
        return False
    seguidas = 0
    while time.monotonic() < limite:
        try:
            ner = (_get_pipeline("/health").json() or {}).get("modelo_ner") or {}
            seguidas = seguidas + 1 if ner.get("version") == version else 0
        except (requests.RequestException, ValueError):
            seguidas = 0
        if seguidas >= CONFIRMACIONES:
            return True
        time.sleep(0.25)
    return False


def activar(db, usuario, version: str) -> Dict[str, Any]:
    fila = db.execute(text(
        "SELECT estado, activo, es_version_tesis FROM app.beto_modelo_version WHERE version = :v FOR UPDATE"),
        {"v": version}).first()
    if fila is None:
        db.rollback()
        raise ErrorModelo(404, "Versión no encontrada.")
    estado_v, ya_activa, tesis = fila
    if not (tesis or version == VERSION_TESIS or estado_v in ("PROMOVIDA", "RETIRADA")):
        db.rollback()
        raise ErrorModelo(409, f"Solo se pueden activar versiones PROMOVIDA o RETIRADA (esta es {estado_v}).")
    if ya_activa:
        db.rollback()
        return {"version": version, "activa": True, "sin_cambio": True}
    anterior = db.execute(text("SELECT version FROM app.beto_modelo_version WHERE activo FOR UPDATE")).scalar()
    previo = _fila(db.execute(text(
        "SELECT estado, retirado_en, promovido_en, promovido_por FROM app.beto_modelo_version WHERE version = :v"),
        {"v": version}).first())
    _cambiar_activa(db, version, anterior, usuario.username)
    if _confirmar_en_pipeline(version):
        vaciar_cache()
        return {"version": version, "anterior": anterior, "activa": True}
    # pipeline no confirmó: la fila vuelve a la anterior
    db.execute(text("UPDATE app.beto_modelo_version SET activo = false, estado = :e, retirado_en = :r, "
                    "promovido_en = :p, promovido_por = :u WHERE version = :v"),
               {"e": previo["estado"], "r": previo["retirado_en"], "p": previo["promovido_en"],
                "u": previo["promovido_por"], "v": version})
    if anterior:
        db.execute(text("UPDATE app.beto_modelo_version SET activo = true, retirado_en = NULL, "
                        "estado = CASE WHEN es_version_tesis THEN estado ELSE 'PROMOVIDA' END WHERE version = :v"),
                   {"v": anterior})
    db.commit()
    try:
        _post_pipeline("/modelo/recargar", timeout=5.0)  # mejor esfuerzo para que vuelva a la anterior de inmediato
    except (requests.RequestException, ErrorModelo):
        pass
    raise ErrorModelo(503, "El servicio de inferencia no confirmó la versión en 15 s; se mantiene la anterior.",
                      anterior=anterior)
