"""
backend/services/revision_hechos.py
-----------------------------------
Hechos cargados con requiere_revision = True (índice 0,60–0,85, nota o fecha faltante) en la bandeja HITL
(HU-06 / RF-06). Cada hecho es un caso: se acepta tal cual, o se corrige y aprueba, por separado.
Al aprobar: requiere_revision = False y registro en la bitácora (log_auditoria_nlp + log_pipeline_ingesta).
Al rechazar: se elimina el hecho y queda el registro en la bitácora.

Identificadores de caso: HECHO-ACA-<id_hecho_aca>, HECHO-FIN-<id_hecho_fin> y HECHO-EVA-<id_documento>-<id_modulo>
(evaluación docente: un caso por documento y módulo con respuestas sin docente vinculado o sin fecha).
"""

from datetime import date
from typing import Any, Dict, List, Optional, Sequence, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session
from fastapi import HTTPException

from services.auditoria_hitl import APROBACION_BLOQUE
from models.dim_estudiante import DimEstudiante
from models.dim_modulo import DimModulo
from models.dim_origen import DimOrigenDocumental
from models.dim_tiempo import DimTiempo
from models.fact_evaluacion import FactEvaluacionDocente
from models.fact_financiero import FactSituacionFinanciera
from models.dim_docente import DimDocente
from models.fact_rendimiento import FactRendimientoAcademico
from models.log_auditoria_nlp import LogAuditoriaNlp
from models.log_pipeline import LogPipelineIngesta
from pipeline.config import NOTA_APROBACION
from services.revision_formularios import campos_para_caso, construir_motivo_detalle, validar_payload_correccion

MOTIVO_HECHO = "HECHO_EN_REVISION"
PREFIJO_ACA, PREFIJO_FIN, PREFIJO_EVA = "HECHO-ACA-", "HECHO-FIN-", "HECHO-EVA-"
NOMBRE_OCULTO = "••••"


def estudiante_de_hecho(db: Session, item_id: Any):
    """Estudiante de un caso HECHO-ACA-/HECHO-FIN- (None si no existe o el caso no es de esos tipos); para la revelación auditada."""
    sid = str(item_id)
    if not sid.startswith((PREFIJO_ACA, PREFIJO_FIN)) or not sid.rsplit("-", 1)[-1].isdigit():
        return None, None
    hecho, _ = _cargar(db, sid)
    if hecho is None:
        return None, None
    est = db.query(DimEstudiante).filter(DimEstudiante.id_estudiante == hecho.id_estudiante).first() if hecho.id_estudiante else None
    return est, getattr(hecho, "id_documento", None)


def es_caso_hecho(item_id: Any) -> bool:
    return str(item_id).startswith((PREFIJO_ACA, PREFIJO_FIN, PREFIJO_EVA))


def _faltantes_aca(h: FactRendimientoAcademico) -> List[str]:
    return [campo for campo, ok in (("estudiante", h.id_estudiante), ("módulo", h.id_modulo),
                                    ("nota", h.nota_final is not None), ("fecha", h.id_tiempo)) if not ok]


def _faltantes_fin(h: FactSituacionFinanciera) -> List[str]:
    return [campo for campo, ok in (("estudiante", h.id_estudiante), ("fecha", h.id_tiempo),
                                    ("monto", h.monto_deuda is not None or h.monto_pagado is not None)) if not ok]


def _por_que(confianza: Optional[float], faltantes: List[str]) -> str:
    partes = []
    if confianza is not None and float(confianza) < 0.60:
        partes.append(f"Índice del registro {float(confianza):.2f} en la banda baja (< 0,60).")
    elif confianza is not None and float(confianza) < 0.85:
        partes.append(f"Índice del registro {float(confianza):.2f} en la banda de revisión [0,60; 0,85).")
    if faltantes:
        partes.append(f"Falta: {', '.join(faltantes)}.")
    return " ".join(partes) or "Marcado para revisión en la carga."


def _q_hechos(db: Session, modelo, col_id, doc_ids: Optional[Sequence[int]]):
    q = db.query(modelo).filter(modelo.requiere_revision == True)  # noqa: E712
    if doc_ids is not None:
        q = q.filter(modelo.id_documento.in_(list(doc_ids)))
    return q.order_by(col_id)


def _q_eval(db: Session, doc_ids: Optional[Sequence[int]]):
    """Grupos (documento, módulo) de evaluación docente con respuestas en revisión: (id_documento, id_modulo, n, motivos)."""
    q = db.query(FactEvaluacionDocente.id_documento, FactEvaluacionDocente.id_modulo,
                 func.count(FactEvaluacionDocente.id_hecho_eval), func.min(FactEvaluacionDocente.motivo_revision),
                 func.count(FactEvaluacionDocente.id_tiempo)).filter(
        FactEvaluacionDocente.requiere_revision == True)  # noqa: E712
    if doc_ids is not None:
        q = q.filter(FactEvaluacionDocente.id_documento.in_(list(doc_ids)))
    return q.group_by(FactEvaluacionDocente.id_documento, FactEvaluacionDocente.id_modulo).order_by(
        FactEvaluacionDocente.id_documento, FactEvaluacionDocente.id_modulo)


def _contar_hechos(db: Session, modelo, col_id, doc_ids: Optional[Sequence[int]]) -> int:
    # No usar Query(modelo).count(): en SQLAlchemy 2.0 su subconsulta incluye columnas deferred
    # (p. ej. resultado/estado_de_fuente de migración 024 o estado_cartera_fuente/dias_mora de 022).
    q = db.query(func.count(col_id)).filter(modelo.requiere_revision == True)  # noqa: E712
    if doc_ids is not None:
        q = q.filter(modelo.id_documento.in_(list(doc_ids)))
    return int(q.scalar() or 0)


def contar_hechos_en_revision(db: Session, doc_ids: Optional[Sequence[int]] = None) -> int:
    return (_contar_hechos(db, FactRendimientoAcademico, FactRendimientoAcademico.id_hecho_aca, doc_ids)
            + _contar_hechos(db, FactSituacionFinanciera, FactSituacionFinanciera.id_hecho_fin, doc_ids)
            + _q_eval(db, doc_ids).count())


def items_hechos_en_revision(db: Session, doc_ids: Optional[Sequence[int]] = None,
                             offset: int = 0, limit: Optional[int] = None) -> List[Dict[str, Any]]:
    """Casos de la bandeja para los hechos en revisión (de los documentos dados, o de todos). offset/limit se aplican
    en SQL sobre la secuencia académicos + financieros y solo se cargan las dimensiones de esa página."""
    q_aca = _q_hechos(db, FactRendimientoAcademico, FactRendimientoAcademico.id_hecho_aca, doc_ids)
    q_fin = _q_hechos(db, FactSituacionFinanciera, FactSituacionFinanciera.id_hecho_fin, doc_ids)
    n_aca = _contar_hechos(db, FactRendimientoAcademico, FactRendimientoAcademico.id_hecho_aca, doc_ids) if (offset or limit is not None) else 0
    n_fin_total = _contar_hechos(db, FactSituacionFinanciera, FactSituacionFinanciera.id_hecho_fin, doc_ids) if (offset or limit is not None) else 0
    restante = limit
    if offset < n_aca or not (offset or limit is not None):
        h_aca = (q_aca.offset(offset).limit(restante).all() if restante is not None else q_aca.offset(offset).all())
    else:
        h_aca = []
    if restante is not None:
        restante -= len(h_aca)
    off_fin = max(0, offset - n_aca)
    if restante is None:
        h_fin = q_fin.offset(off_fin).all()
    elif restante > 0:
        h_fin = q_fin.offset(off_fin).limit(restante).all()
    else:
        h_fin = []
    if restante is not None:
        restante -= len(h_fin)
    q_eva = _q_eval(db, doc_ids)
    off_eva = max(0, offset - n_aca - n_fin_total)
    if restante is None:
        g_eva = q_eva.offset(off_eva).all()
    elif restante > 0:
        g_eva = q_eva.offset(off_eva).limit(restante).all()
    else:
        g_eva = []
    ids_est = {h.id_estudiante for h in h_aca + h_fin if h.id_estudiante}
    ids_mod = {h.id_modulo for h in h_aca if h.id_modulo}
    ids_doc = {h.id_documento for h in h_aca + h_fin if h.id_documento}
    ids_tie = {h.id_tiempo for h in h_aca + h_fin if h.id_tiempo}
    estudiantes = {e.id_estudiante: e for e in db.query(DimEstudiante).filter(DimEstudiante.id_estudiante.in_(ids_est)).all()} if ids_est else {}
    modulos = {m.id_modulo: m for m in db.query(DimModulo).filter(DimModulo.id_modulo.in_(ids_mod)).all()} if ids_mod else {}
    docs = {d.id_documento: d for d in db.query(DimOrigenDocumental).filter(DimOrigenDocumental.id_documento.in_(ids_doc)).all()} if ids_doc else {}
    fechas = {t.id_tiempo: t.fecha for t in db.query(DimTiempo.id_tiempo, DimTiempo.fecha).filter(DimTiempo.id_tiempo.in_(ids_tie)).all()} if ids_tie else {}

    def _q(modelo, col_id):  # compatibilidad con el cuerpo: devuelve los hechos ya paginados
        return h_aca if modelo is FactRendimientoAcademico else h_fin

    items = []
    for h in _q(FactRendimientoAcademico, FactRendimientoAcademico.id_hecho_aca):
        est, mod, doc = estudiantes.get(h.id_estudiante), modulos.get(h.id_modulo), docs.get(h.id_documento)
        faltan = _faltantes_aca(h)
        items.append(_item(f"{PREFIJO_ACA}{h.id_hecho_aca}", "academica", doc, est, h.nivel_confianza_ia, faltan, {
            "modulo_detectado": mod.nombre_modulo if mod else "",
            "nota_final": float(h.nota_final) if h.nota_final is not None else None,
            "fecha": str(fechas.get(h.id_tiempo) or ""),
            **_mes_gestion(fechas.get(h.id_tiempo)),
            "que_vio": f"{NOMBRE_OCULTO if est else 'Sin estudiante'} · {mod.nombre_modulo if mod else 'Sin módulo'} · "
                       f"nota {h.nota_final if h.nota_final is not None else '—'} · {fechas.get(h.id_tiempo) or 'sin fecha'}",
            "destino_dw": "Rendimiento Académico",
        }))
    for h in _q(FactSituacionFinanciera, FactSituacionFinanciera.id_hecho_fin):
        est, doc = estudiantes.get(h.id_estudiante), docs.get(h.id_documento)
        faltan = _faltantes_fin(h)
        items.append(_item(f"{PREFIJO_FIN}{h.id_hecho_fin}", "financiera", doc, est, h.nivel_confianza_ia, faltan, {
            "monto_deuda": float(h.monto_deuda) if h.monto_deuda is not None else None,
            "cuotas_impagas": int(h.cuotas_impagas or 0),
            "fecha": str(fechas.get(h.id_tiempo) or ""),
            **_mes_gestion(fechas.get(h.id_tiempo)),
            "que_vio": f"{NOMBRE_OCULTO if est else 'Sin estudiante'} · deuda {h.monto_deuda} · "
                       f"pagado {h.monto_pagado} · cuotas {h.cuotas_impagas} · {fechas.get(h.id_tiempo) or 'sin fecha'}",
            "destino_dw": "Situación Financiera y Cobranzas",
        }))
    docs_eva = {d.id_documento: d for d in db.query(DimOrigenDocumental).filter(
        DimOrigenDocumental.id_documento.in_({g[0] for g in g_eva if g[0]})).all()} if g_eva else {}
    mods_eva = {m.id_modulo: m for m in db.query(DimModulo).filter(
        DimModulo.id_modulo.in_({g[1] for g in g_eva if g[1]})).all()} if g_eva else {}
    for id_doc, id_mod, n, motivos, n_fechas in g_eva:
        mod, doc = mods_eva.get(id_mod), docs_eva.get(id_doc)
        faltan = [f for f, m in (("docente", "DOCENTE_SIN_VINCULAR"), ("fecha", "SIN_FECHA")) if m in (motivos or "")]
        if n_fechas < n and 'fecha' not in faltan:
            faltan.append('fecha')
        it = _item(f"{PREFIJO_EVA}{id_doc or 0}-{id_mod or 0}", "evaluacion_docente", doc, None, None, faltan, {
            "modulo_detectado": mod.nombre_modulo if mod else "",
            "respuestas": int(n),
            "motivo_revision": motivos or "",
            "que_vio": f"{n} respuestas de evaluación · {mod.nombre_modulo if mod else 'Sin módulo'} · {motivos or 'en revisión'}",
            "destino_dw": "Evaluación Docente",
        })
        it["por_que_detuvo"] = f"Evaluación docente en revisión ({motivos or 'sin motivo'})."
        it["motivo_detalle"] = it["por_que_detuvo"]
        items.append(it)
    return items


def _mes_gestion(fecha) -> Dict[str, Any]:
    return {"mes": fecha.month if fecha else None, "gestion": fecha.year if fecha else None}


def _item(item_id, area, doc, est, confianza, faltan, extra) -> Dict[str, Any]:
    # F14B-S1: el nombre (a veces «Estudiante <CI>») sale enmascarado; el valor completo solo por la revelación auditada.
    nombre = NOMBRE_OCULTO if (est and est.nombre_completo) else ""
    por_que = _por_que(confianza, faltan)
    return {
        "id": item_id, "db_id": item_id, "motivo": MOTIVO_HECHO, "motivo_label": "Hecho en revisión",
        "motivo_detalle": construir_motivo_detalle(area, MOTIVO_HECHO, {"por_que_detuvo": por_que}),
        "campos_correccion": campos_para_caso(area, MOTIVO_HECHO),
        "tipo_entidad": "HECHO", "tipo_fuente": (doc.tipo_fuente if doc else "") or "",
        "por_que_detuvo": por_que,
        # El hecho ya trae su entidad resuelta: se acepta con un clic si no falta ningún campo; si falta, se corrige
        "sugerencia": nombre, "sugerencia_catalogo": nombre, "estudiante": nombre,
        "un_clic": not faltan, "campos_faltantes": faltan,
        "similitud_nombre_completo": 100.0 if nombre else 0.0,
        "ci": "", "ci_enmascarado": "", "ner_confidence": float(confianza) if confianza is not None else None,
        "estado_resolucion": "PENDIENTE", "estado": "REQUIERE_REVISION", "area": area,
        "id_documento": doc.id_documento if doc else None, "archivo_origen": doc.nombre_archivo if doc else "",
        "locked": False, "en_calidad": False, "es_nuevo_catalogo": False, **extra,
    }


def _cargar(db: Session, item_id: str) -> Tuple[Any, str]:
    sid = str(item_id)
    if sid.startswith(PREFIJO_ACA):
        return db.query(FactRendimientoAcademico).get(int(sid[len(PREFIJO_ACA):])), "academico"
    return db.query(FactSituacionFinanciera).get(int(sid[len(PREFIJO_FIN):])), "financiero"


def resolver_caso_hecho(db: Session, item_id: str, payload: Dict[str, Any], user_id: Optional[int], user_name: str) -> Dict[str, Any]:
    """
    APROBAR (con correcciones opcionales: nota_final, monto_deuda, cuotas_impagas, estudiante_resuelto,
    mes + gestion) o DESCARTAR. Con aprobacion_en_bloque = True la bitácora registra "Aprobación en bloque".
    """
    if str(item_id).startswith(PREFIJO_EVA):
        return _resolver_caso_evaluacion(db, str(item_id), payload, user_id, user_name)
    hecho, tipo = _cargar(db, item_id)
    if hecho is None:
        return {"status": "error", "message": f"Caso {item_id} no existe."}
    if not hecho.requiere_revision:
        return {"status": "success", "message": f"Caso {item_id} ya estaba resuelto.", "item_id": item_id}

    accion = (payload.get("accion") or "APROBAR").upper()
    validar_payload_correccion(tipo, MOTIVO_HECHO, payload)
    en_bloque = bool(payload.get("aprobacion_en_bloque"))
    antes = _resumen(hecho, tipo)
    correcciones = {}
    if "DESCARTAR" in accion:
        db.delete(hecho)
        resultado = "Descartado"
    else:
        correcciones = _aplicar_correcciones(db, hecho, tipo, payload)
        faltan = _faltantes_aca(hecho) if tipo == 'academico' else _faltantes_fin(hecho)
        if faltan:
            db.rollback()
            raise HTTPException(422, 'Completa los datos obligatorios antes de aprobar: ' + ', '.join(faltan) + '.')
        hecho.requiere_revision = False
        if en_bloque and not correcciones:
            resultado = APROBACION_BLOQUE   # ADW-L8: no es una corrección humana (ver services/auditoria_hitl.py)
        else:
            resultado = ("Aprobación en bloque" if en_bloque else "Aprobado") + (
                f" con corrección ({', '.join(correcciones)})" if correcciones else " sin cambios")

    db.add(LogAuditoriaNlp(
        texto_original=f"{item_id}: {antes}"[:500], prediccion_beto=f"Hecho {tipo} en revisión"[:200],
        confianza_ia=float(hecho.nivel_confianza_ia) if hecho.nivel_confianza_ia is not None else None,
        correccion_humana=resultado[:200], usuario_auditor=user_id,
    ))
    db.add(LogPipelineIngesta(
        id_documento=hecho.id_documento, etapa="HITL_APROBACION_EN_BLOQUE" if en_bloque else "HITL_RESOLUCION_INDIVIDUAL",
        nivel="WARNING" if "DESCARTAR" in accion else "SUCCESS", modulo="Bandeja HITL",
        mensaje=f"{user_name} resolvió {item_id}: {resultado}.",
        metadata_json={"item_id": item_id, "accion": "APROBACION_EN_BLOQUE" if en_bloque else accion, "usuario": user_name,
                       "antes": antes, "correcciones": correcciones,
                       "nota_auditor": payload.get("nota_auditor")},
    ))
    db.commit()
    return {"status": "success", "message": f"Caso {item_id}: {resultado}.", "item_id": item_id, "accion": accion}


def _resolver_caso_evaluacion(db: Session, item_id: str, payload: Dict[str, Any], user_id: Optional[int], user_name: str) -> Dict[str, Any]:
    """Caso de evaluación docente = todas las respuestas en revisión de un (documento, módulo). APROBAR (con docente_resuelto
    opcional: se vincula a las respuestas del docente) o DESCARTAR (se eliminan). Las aprobadas quedan con motivo RESUELTO_HUMANO."""
    try:
        id_doc, id_mod = (int(x) for x in item_id[len(PREFIJO_EVA):].split("-"))
    except ValueError:
        return {"status": "error", "message": f"Caso {item_id} no válido."}
    q = db.query(FactEvaluacionDocente).filter(FactEvaluacionDocente.requiere_revision == True,  # noqa: E712
                                               FactEvaluacionDocente.id_modulo == (id_mod or None))
    q = q.filter(FactEvaluacionDocente.id_documento == id_doc) if id_doc else q.filter(FactEvaluacionDocente.id_documento.is_(None))
    filas = q.all()
    if not filas:
        return {"status": "success", "message": f"Caso {item_id} ya estaba resuelto.", "item_id": item_id}
    accion = (payload.get("accion") or "APROBAR").upper()
    validar_payload_correccion("evaluacion_docente", MOTIVO_HECHO, payload)
    cambios, docente = {}, None
    if "DESCARTAR" in accion:
        for f in filas:
            db.delete(f)
        resultado = f"Descartado ({len(filas)} respuestas)"
    else:
        nombre = (payload.get("docente_resuelto") or "").strip()
        if nombre:
            docente = db.query(DimDocente).filter(func.lower(DimDocente.nombre_completo) == nombre.lower()).order_by(DimDocente.id_docente).first()
            if docente is None:
                raise HTTPException(422, 'El docente indicado no existe en el catálogo.')
            if docente is not None:
                cambios["docente"] = docente.nombre_completo
        fecha = _fecha_corregida(payload)
        id_tiempo = None
        if fecha is not None:
            from services.dw_loader import DWLoaderService
            id_tiempo = DWLoaderService(db).resolver_o_crear_tiempo(fecha)
            cambios["fecha"] = fecha.isoformat()
        for f in filas:
            if docente is not None and f.tipo_pregunta == "DOCENTE":
                f.id_docente = docente.id_docente
            if id_tiempo:
                f.id_tiempo = id_tiempo
            if not f.id_tiempo or (f.tipo_pregunta == 'DOCENTE' and not f.id_docente):
                db.rollback()
                raise HTTPException(422, 'Completa la fecha y la vinculación del docente antes de aprobar.')
            f.requiere_revision = False
            f.motivo_revision = "RESUELTO_HUMANO"
        resultado = f"Aprobado ({len(filas)} respuestas)" + (f" con corrección ({', '.join(cambios)})" if cambios else " sin cambios")
    db.add(LogAuditoriaNlp(texto_original=f"{item_id}: {len(filas)} respuestas de evaluación docente"[:500],
                           prediccion_beto="Evaluación docente en revisión", correccion_humana=resultado[:200], usuario_auditor=user_id))
    db.add(LogPipelineIngesta(id_documento=id_doc or None, etapa="HITL_RESOLUCION_INDIVIDUAL", nivel="SUCCESS", modulo="Bandeja HITL",
                              mensaje=f"{user_name} resolvió {item_id}: {resultado}.",
                              metadata_json={"item_id": item_id, "accion": accion, "usuario": user_name, "correcciones": cambios}))
    db.commit()
    return {"status": "success", "message": f"Caso {item_id}: {resultado}.", "item_id": item_id, "accion": accion}


def _aplicar_correcciones(db: Session, hecho, tipo: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    cambios = {}
    nombre = (payload.get("nombre_completo") or payload.get("estudiante_resuelto") or "").strip()
    if nombre:
        est = db.query(DimEstudiante).filter(func.lower(DimEstudiante.nombre_completo) == nombre.lower()).order_by(DimEstudiante.id_estudiante).first()
        if not est:
            raise HTTPException(422, 'El estudiante indicado no existe en el catálogo.')
        if est and est.id_estudiante != hecho.id_estudiante:
            hecho.id_estudiante = est.id_estudiante
            cambios["estudiante"] = est.nombre_completo
    modulo = (payload.get('modulo_resuelto') or '').strip()
    if tipo == 'academico' and modulo:
        mod = db.query(DimModulo).filter(func.lower(DimModulo.nombre_modulo) == modulo.lower()).order_by(DimModulo.id_modulo).first()
        if not mod:
            raise HTTPException(422, 'El módulo indicado no existe en el catálogo.')
        if mod.id_modulo != hecho.id_modulo:
            hecho.id_modulo = mod.id_modulo
            cambios['modulo'] = mod.nombre_modulo
    if tipo == "academico" and payload.get("nota_final") not in (None, ""):
        nota = float(payload["nota_final"])
        if nota != (float(hecho.nota_final) if hecho.nota_final is not None else None):
            hecho.nota_final = nota
            if not (hecho.estado_tutoria or hecho.estado_arca):  # estado de acta ARCA: lo fija la fuente, no la nota
                hecho.estado_academico = "Aprobado" if nota >= NOTA_APROBACION else "Reprobado"
            cambios["nota_final"] = nota
    fecha = _fecha_corregida(payload)
    if fecha is not None:
        from services.dw_loader import DWLoaderService
        id_tiempo = DWLoaderService(db).resolver_o_crear_tiempo(fecha)
        if id_tiempo and id_tiempo != hecho.id_tiempo:
            hecho.id_tiempo = id_tiempo
            cambios["fecha"] = fecha.isoformat()
    if tipo == "financiero":
        for campo, conv in (("monto_deuda", float), ("cuotas_impagas", int)):
            if payload.get(campo) not in (None, ""):
                valor = conv(payload[campo])
                actual = getattr(hecho, campo)
                if actual is None or conv(actual) != valor:
                    setattr(hecho, campo, valor)
                    cambios[campo] = valor
    return cambios


def _fecha_corregida(payload: Dict[str, Any]) -> Optional[date]:
    """Mes y gestión del formulario (los hechos sin fecha de Moodle y Cobranzas): primer día de ese mes."""
    mes, gestion = payload.get("mes"), payload.get("gestion")
    if mes in (None, "") or gestion in (None, ""):
        return None
    mes, gestion = int(mes), int(gestion)
    if not (1 <= mes <= 12 and 2000 <= gestion <= 2100):
        raise ValueError(f"Fecha inválida: mes {mes}, gestión {gestion}")
    return date(gestion, mes, 1)


def _resumen(hecho, tipo: str) -> str:
    if tipo == "academico":
        return f"estudiante={hecho.id_estudiante} modulo={hecho.id_modulo} nota={hecho.nota_final} tiempo={hecho.id_tiempo}"
    return f"estudiante={hecho.id_estudiante} deuda={hecho.monto_deuda} cuotas={hecho.cuotas_impagas} tiempo={hecho.id_tiempo}"
