"""Consolidación de los registros aprobados en el Data Warehouse."""
import hashlib
import logging
import re
import threading
from collections import Counter
from fastapi import APIRouter, Depends, HTTPException
from typing import Any, Dict, List, Optional
from pipeline.semantic.indice_confianza import BANDA_CONSOLIDADO, BANDA_REVISION, BANDA_STAGING
from services.clave_fila import ContadorOcurrencias, clave_contenido
from services.dw_loader import DWLoaderService, normalizar_nota_base_100
from services.programa_normalizador import normalizar_programa, partes_pos
from models.dim_estudiante import DimEstudiante
from models.dim_modulo import DimModulo
from models.dim_origen import DimOrigenDocumental
from models.log_pipeline import LogPipelineIngesta
from sqlalchemy.orm import Session
from core.database import SessionLocal, get_db
from models.staging_entidad import StagingEntidadNoResuelta
from models.staging_registro import StagingRegistroCrudo
from models.user import User
from services.confianza_service import banda_de, indices_cascada, obtener_indices
from services import acta_canonica, beto_integracion, cache_consultas, metas_canonica, tareas_dataops
from services.cobranza_canonica import registros_cobranza
from services.captacion_canonica import leer_identidad as leer_identidad_captacion
from services import encuesta_canonica
from services.extraccion_por_encabezado import campos_por_encabezado, factores_escala_por_programa, fecha_de_fila, fila_resuelta_por_regla, indexar_modulos_arca, metricas_captacion, MOTIVOS_A_BANDEJA, motivo_fila_sin_entidad, normalizar_encabezado, parsear_fecha, registro_planificacion, registros_academicos, registros_asignacion_docente, registros_costo_programa, registros_evaluacion, registros_rentabilidad, registros_techo_convenio
from datetime import date, datetime
from services.dataops_evaluation_service import enmascarar_ci, strip_accents
from core.security import require_roles
from ._comun import ConfirmDwInsertRequest, UMBRAL_INDICE_REGISTRO_DEC, categoria_ruteo as resolver_categoria_ruteo
from .revision import _bloquear_documentos_editables, resolve_review_item
from .extraccion import EXCLUIR_CELDA_BETO, _docentes_con_contexto, extract_entities_from_line
from models.log_inconsistencia import LogInconsistencia
from pipeline.config import MOTIVO_DESACUERDO_REGLA_BETO, MOTIVOS_SUGERENCIA_HITL
from services.validacion_relaciones import (
    MOTIVO_RELACION_INCOHERENTE,
    cargar_contexto_relaciones,
    validar_registro,
)
from .evaluacion import _asegurar_lote_editable, _resolver_documentos_lote


def _motivo_sin_entidad(campos, categoria, perfil_encuesta=None):
    """motivo_fila_sin_entidad; una encuesta se lee con el perfil de su hoja (FU-L5), el resto como siempre."""
    if perfil_encuesta is None:
        return motivo_fila_sin_entidad(campos, categoria)
    return motivo_fila_sin_entidad(campos, categoria, perfil_encuesta)

logger = logging.getLogger(__name__)
router = APIRouter()


@router.post("/preparar-revision")
def preparar_revision(
    payload: ConfirmDwInsertRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["ADMIN", "AUDITOR_CALIDAD"])),
):
    """Fase A (W-5): ejecuta resolución de identidad y crea casos HITL en stg_entidad_no_resuelta sin cargar hechos."""
    payload.solo_revision = True
    return confirm_dw_insert(payload=payload, db=db, current_user=current_user)


@router.post("/confirm-dw-insert")
def confirm_dw_insert(
    payload: ConfirmDwInsertRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["ADMIN", "AUDITOR_CALIDAD"])),
):
    """
    Confirma e inserta transaccionalmente los registros aprobados en el Data Warehouse (#8, #9, #10):
    - Si recibe `resolved_item_id`, delega la resolución individual a `resolve_review_item`.
    - Ruteo determinista leyendo `dim_origen_documental.tipo_fuente`:
      * 'COBRANZA' -> `fact_situacion_financiera` (con cálculo de `tipo_alerta = 'RIESGO_CARTERA'` si `cuotas_impagas >= 2`)
      * 'ACTA' / 'MOODLE' -> `fact_rendimiento_academico` (con `nota_final` normalizada a base 100)
      * 'ADMISION' -> `dim_estudiante`
    - Devuelve `inserted_dw = inserted_academico + inserted_financiero` y `desglose: { inserted_academico, inserted_financiero }`.
    """
    if payload.resolved_item_id is not None:
        return resolve_review_item(
            str(payload.resolved_item_id),
            payload={
                "accion": payload.accion or "APROBAR",
                "motivo": payload.motivo,
                "texto_editado": payload.texto_editado,
            },
            db=db,
            current_user=current_user,
        )
    from services import revision_consulta as revision
    if payload.en_segundo_plano and not payload.id_lote:
        raise HTTPException(422, 'Selecciona un lote para consolidar.')
    if payload.id_lote:
        _asegurar_lote_editable(db, payload.id_lote)
    docs = revision.documentos(db, payload.id_lote, payload.doc_id) if (payload.id_lote or payload.doc_id) else []
    _bloquear_documentos_editables(db, docs)
    if not payload.en_segundo_plano:
        return _consolidar(payload, db, current_user)
    tipo_tarea = 'PREPARACION_REVISION' if payload.solo_revision else 'CONSOLIDACION'
    if payload.solo_revision and payload.id_lote:
        for tipo_done in ('PREPARACION_REVISION', 'CONSOLIDACION'):
            prev_done = tareas_dataops.ultima_en_sesion(db, payload.id_lote, tipo_done)
            if prev_done and prev_done['estado'] == 'COMPLETADA':
                return {'status': 'already_prepared', 'tarea_id': prev_done['id'], 'tarea': prev_done}
    for tipo in ('INGESTA', 'LECTURA_BETO', 'PREPARACION_REVISION', 'CONSOLIDACION'):
        previa = tareas_dataops.ultima_en_sesion(db, payload.id_lote, tipo)
        if previa and previa['estado'] == 'EN_CURSO':
            if tipo == tipo_tarea:
                return {'status': 'accepted', 'tarea_id': previa['id'], 'tarea': previa}
            if tipo in ('PREPARACION_REVISION', 'CONSOLIDACION'):
                raise HTTPException(409, 'Espera a que termine la preparación de revisión o consolidación del lote.')
            raise HTTPException(409, 'Espera a que termine la carga y lectura del lote.')
    try:
        tarea_id = tareas_dataops.crear_en_sesion(db, tipo_tarea, payload.id_lote)
        if not tarea_id:
            raise RuntimeError('No se reservó una tarea')
        db.commit()
    except Exception as exc:
        db.rollback()
        raise HTTPException(503, 'No se pudo iniciar la consolidación. Inténtalo de nuevo.') from exc
    user_id = current_user.id

    def _en_segundo_plano():
        db_tarea = SessionLocal()
        try:
            usuario = db_tarea.query(User).filter(User.id == user_id).first()
            resultado = _consolidar(payload, db_tarea, usuario, tarea_id=tarea_id)
            tareas_dataops.terminar(tarea_id, resultado)
        except Exception as e_tarea:
            db_tarea.rollback()
            logger.exception("Consolidación en segundo plano falló (tarea %s)", tarea_id)
            tareas_dataops.fallar(tarea_id, getattr(e_tarea, "detail", None) or str(e_tarea))
        finally:
            db_tarea.close()

    threading.Thread(target=_en_segundo_plano, name=f"consolidacion-{tarea_id}", daemon=True).start()
    return {"status": "accepted", "tarea_id": tarea_id, "tarea": tareas_dataops.obtener(tarea_id)}


def _consolidar(payload: ConfirmDwInsertRequest, db: Session, current_user: Optional[User],
                tarea_id: Optional[int] = None) -> Dict[str, Any]:
    if payload.id_lote:
        _bloquear_documentos_editables(db, db.query(DimOrigenDocumental).filter_by(id_lote=payload.id_lote).all())
    solo_revision = bool(getattr(payload, "solo_revision", False))
    dw = DWLoaderService(db)
    dw.diferir_eval = not solo_revision  # evaluación docente (decenas de miles de respuestas): inserción en bloque al final, no un INSERT por fila
    dw.solo_revision = solo_revision
    if tarea_id:
        dw.al_latir = lambda: tareas_dataops.latir(tarea_id)  # escrituras en bloque: la tarea sigue viva sin avanzar líneas
    thresh = payload.threshold or UMBRAL_INDICE_REGISTRO_DEC

    effective_doc_id = payload.doc_id
    if effective_doc_id is None and payload.id_documento is not None:
        if payload.id_lote is None or payload.id_documento != payload.id_lote:
            effective_doc_id = payload.id_documento

    query = db.query(StagingRegistroCrudo).filter(StagingRegistroCrudo.es_ruido == False)
    if payload.record_ids:
        query = query.filter(StagingRegistroCrudo.id.in_(payload.record_ids))
    elif effective_doc_id:
        query = query.filter(StagingRegistroCrudo.id_documento == effective_doc_id)
    elif payload.id_lote:
        _, docs_lote, _ = _resolver_documentos_lote(db, payload.id_lote)
        if not docs_lote:
            raise HTTPException(404, 'El lote no existe.')
        query = query.filter(StagingRegistroCrudo.id_documento.in_([d.id_documento for d in docs_lote]))

    stg_records = query.order_by(StagingRegistroCrudo.id.asc()).all()  # orden fijo: el resultado no depende del orden físico de la tabla

    estudiantes = db.query(DimEstudiante).filter(DimEstudiante.deprecado == False).all()
    sin_padron_inicial = len(estudiantes) == 0
    docentes = _docentes_con_contexto(db)
    modulos = db.query(DimModulo).all()
    ctx_relaciones = cargar_contexto_relaciones(dw_db=db)

    inserted_academico = 0
    inserted_financiero = 0
    inserted_admision = 0
    sent_hitl = 0
    inserted_revision = 0
    descartados_ruido = 0
    enviados_a_bandeja_sin_identidad = 0
    descartes_por_regla = {}

    doc_ids_stg = {s.id_documento for s in stg_records if s.id_documento}
    origenes_map = {
        o.id_documento: o
        for o in db.query(DimOrigenDocumental).filter(DimOrigenDocumental.id_documento.in_(doc_ids_stg)).all()
    } if doc_ids_stg else {}
    if doc_ids_stg:
        dw.casos_existentes_fase_a = Counter(
            (d_id, mot, " ".join((txt or "").split())[:250])
            for d_id, mot, txt in db.query(
                StagingEntidadNoResuelta.id_documento,
                StagingEntidadNoResuelta.motivo,
                StagingEntidadNoResuelta.texto_original,
            )
            .filter(
                StagingEntidadNoResuelta.id_documento.in_(doc_ids_stg),
                StagingEntidadNoResuelta.tipo_entidad != "RUIDO",
            )
            .all()
        )

    # Escala de notas por programa en cada archivo: un acta mezcla programas sobre 20 y sobre 100
    # F6-3a: También indexar en memoria la pestaña MODULOS (docentes, asignaciones y fechas) por documento para cruzar con ACTAS DE NOTAS
    filas_por_doc: Dict[Any, List[Dict[str, str]]] = {}
    filas_modulos_por_doc: Dict[Any, List[Dict[str, str]]] = {}
    for s_reg in stg_records:
        for l in (s_reg.texto_plano or "").splitlines():
            campos_l = campos_por_encabezado([c.strip() for c in l.split("|")])
            if acta_canonica.tiene_notas_modulo(campos_l):   # FU-L4: columnas de nota por sinónimos del catálogo, no por la palabra MODULO
                filas_por_doc.setdefault(s_reg.id_documento, []).append(campos_l)
            if campos_l:
                filas_modulos_por_doc.setdefault(s_reg.id_documento, []).append(campos_l)
    factores_por_doc = {
        d: factores_escala_por_programa(filas, (origenes_map.get(d).tipo_escala if origenes_map.get(d) else None))
        for d, filas in filas_por_doc.items()
    }
    indice_modulos_por_doc = {
        d: indexar_modulos_arca(filas)
        for d, filas in filas_modulos_por_doc.items()
    }
    filas_modulos_por_doc = {}
    fecha_respaldo_por_doc: Dict[Any, Optional[date]] = {}
    for d_id, orig_d in origenes_map.items():
        idx_m = indice_modulos_por_doc.get(d_id) or {}
        f_resp = idx_m.get("fecha_max_doc")
        if f_resp is None and orig_d and orig_d.periodo:
            anios_p = [int(a) for a in re.findall(r"\b(20(?:1[89]|2[0-9]|3[0-5]))\b", str(orig_d.periodo))]
            if anios_p:
                f_resp = date(max(anios_p), 12, 31)
        fecha_respaldo_por_doc[d_id] = f_resp
    # FU-L6 (DA4): la granularidad de una meta (MENSUAL / ANUAL) sale de la forma de TODA la hoja, no de un bloque de líneas
    # ni de una fila: se perfila una vez por (documento, hoja) con las filas de todos sus bloques.
    filas_metas_por_hoja: Dict[Any, List[Dict[str, str]]] = {}
    for s_reg in stg_records:
        orig_m = origenes_map.get(s_reg.id_documento) if s_reg.id_documento else None
        fuente_m = (orig_m.tipo_fuente if (orig_m and orig_m.tipo_fuente) else "ACTA").upper().strip()
        if resolver_categoria_ruteo(fuente_m, s_reg.categoria) != "rentabilidad":
            continue
        for l in (s_reg.texto_plano or "").splitlines():
            if l.strip():
                filas_metas_por_hoja.setdefault((s_reg.id_documento, s_reg.hoja), []).append(
                    campos_por_encabezado([c.strip() for c in l.split("|")]))
    perfiles_metas = {k: metas_canonica.perfilar(filas) for k, filas in filas_metas_por_hoja.items()}
    filas_metas_por_hoja = {}
    total_lineas = sum(len([l for l in (s_reg.texto_plano or "").splitlines() if l.strip()]) for s_reg in stg_records)
    # Avance con el total real de líneas (sin ×2 al reutilizar cache_indice_beto)
    lineas_hechas = 0
    tareas_dataops.avanzar(tarea_id, 0, total_lineas, forzar=True)

    def _al_indexar(_n):
        if tarea_id:
            tareas_dataops.avanzar(tarea_id, lineas_hechas)

    # Precargar una sola vez por documento los registros ya existentes en stg_entidad_no_resuelta
    ruido_visto_por_doc: Dict[Any, set] = {}
    ruido_visto_por_doc_global: Dict[Any, set] = {}
    if doc_ids_stg:
        for d_id, reg_id, txt in db.query(
            StagingEntidadNoResuelta.id_documento,
            StagingEntidadNoResuelta.registro_origen_id,
            StagingEntidadNoResuelta.texto_original,
        ).filter(StagingEntidadNoResuelta.id_documento.in_(doc_ids_stg)).all():
            txt_norm = " ".join((txt or "").split())[:250]
            ruido_visto_por_doc.setdefault((d_id, reg_id), set()).add(txt_norm)
            ruido_visto_por_doc_global.setdefault(d_id, set()).add(txt_norm)

    ocurrencias = ContadorOcurrencias()
    # Aplica el mismo rescate residual que Evaluar antes de la validación de relaciones.
    contadores_beto = beto_integracion.Contadores()
    cliente_beto = beto_integracion.ClienteBeto(contadores=contadores_beto) if beto_integracion.necesita_refinar() else None
    if cliente_beto is not None:
        beto_integracion.precargar_desde_staging(cliente_beto, stg_records)
    sugeridor = None
    if beto_integracion.activo("BETO_SUGERENCIA_HITL"):   # opción 3: candidatos ordenados en la bandeja; solo ordena
        sugeridor = beto_integracion.hacer_sugeridor(cliente_beto or beto_integracion.ClienteBeto(contadores=contadores_beto), estudiantes)
        dw.sugeridor = sugeridor
    # F6-1: contexto mínimo por (id_documento, hoja) en memoria (máx. 1 inferencia BETO/hoja si no vino de ingesta)
    contexto_por_hoja: Dict[Any, Dict[str, Any]] = {}
    for stg in stg_records:
        orig_doc = origenes_map.get(stg.id_documento) if stg.id_documento else None
        clave_hoja_ctx = (stg.id_documento, stg.hoja or "")
        if clave_hoja_ctx not in contexto_por_hoja:
            p_ctx = stg.payload_json.get("contexto_hoja") if isinstance(stg.payload_json, dict) else None
            if isinstance(p_ctx, dict) and p_ctx:
                contexto_por_hoja[clave_hoja_ctx] = p_ctx
            else:
                contexto_por_hoja[clave_hoja_ctx] = beto_integracion.extraer_contexto_hoja(
                    nombre_archivo=orig_doc.nombre_archivo if orig_doc else "",
                    nombre_hoja=stg.hoja or "",
                    cliente=cliente_beto,
                )
        ctx_hoja_actual = contexto_por_hoja.get(clave_hoja_ctx) or {}
        doc_fuente = (orig_doc.tipo_fuente if (orig_doc and orig_doc.tipo_fuente) else "ACTA").upper().strip()
        # D-A4: una hoja Likert queda en staging como 'evaluacion_docente' aunque el libro esté como ACTA (el contenido del
        # bloque manda sobre el tipo del documento, ingestion_service). La consolidación respeta la categoría de la hoja.
        if (stg.categoria or "").strip().lower() == "evaluacion_docente":
            doc_fuente = "EVALUACION_DOCENTE"
        doc_escala = orig_doc.tipo_escala if orig_doc else "CENTESIMAL_100"
        if doc_fuente in ("COBRANZA", "ADMISION"):
            doc_escala = None
        elif not doc_escala:
            doc_escala = "CENTESIMAL_100"
        factores_escala = factores_por_doc.get(stg.id_documento)

        institucion = (orig_doc.institucion if orig_doc else None) or "GiraGroup Posgrado"

        raw_text = (stg.texto_plano or "").strip()
        lines = [l.strip() for l in raw_text.split("\n") if l.strip()]
        if not lines and raw_text:
            lines = [raw_text]

        stg_cat = (stg.categoria or "").strip().lower()
        if stg_cat in ("planificacion", "planificacion_meta") or doc_fuente == "PLANIFICACION":
            sha_doc = (orig_doc.hash_sha256 if orig_doc and orig_doc.hash_sha256 else str(stg.id_documento))
            payload_stg = stg.payload_json if isinstance(stg.payload_json, dict) else {}
            if stg_cat == "planificacion_meta":
                for idx_m, meta in enumerate(payload_stg.get("metas_planificacion") or []):
                    lineas_hechas += 1
                    c_orig = hashlib.sha256(f"{sha_doc}|{meta.get('celda_origen', idx_m)}".encode("utf-8")).hexdigest()
                    c_cont = hashlib.sha256(
                        f"{meta.get('categoria')}|{meta.get('gestion')}|{meta.get('mes')}|{meta.get('tipo_programa')}|{meta.get('monto_meta')}".encode("utf-8")
                    ).hexdigest()
                    res = dw.cargar_registro({
                        "doc_id": stg.id_documento,
                        "categoria": "planificacion_meta",
                        "clave_origen": c_orig,
                        "clave_contenido": c_cont,
                        "resoluciones": meta,
                        "calidad": {"requiere_revision": False},
                    })
                    if res.get("status") == "loaded":
                        inserted_academico += 1
                continue

            filas_excel = payload_stg.get("filas_excel") or []
            anio_hoja = payload_stg.get("anio_hoja")
            mes_hoja = payload_stg.get("mes_hoja")
            for k_fila, line in enumerate(lines):
                lineas_hechas += 1
                if lineas_hechas % 250 == 0:
                    if tarea_id and tareas_dataops.esta_cancelada(tarea_id):
                        raise RuntimeError("Consolidación cancelada por el usuario.")
                    tareas_dataops.avanzar(tarea_id, lineas_hechas)
                campos_linea = campos_por_encabezado([c.strip() for c in line.split("|")])
                fila_ex = filas_excel[k_fila] if k_fila < len(filas_excel) else ((stg.fila_inicio or 0) + k_fila)
                reg_plan = registro_planificacion(
                    campos_linea, hoja=stg.hoja or "", anio_hoja=anio_hoja, mes_hoja=mes_hoja
                )
                reg_plan["fila_excel"] = fila_ex
                reg_plan["prioridad_captacion"] = payload_stg.get("prioridad_captacion")
                c_orig = hashlib.sha256(f"{sha_doc}|{stg.hoja}|{fila_ex}|{line}".encode("utf-8")).hexdigest()
                c_cont = clave_contenido(doc_fuente, stg.hoja or "", line, ocurrencias.siguiente(stg.hoja or "", line))
                res = dw.cargar_registro({
                    "doc_id": stg.id_documento,
                    "categoria": "planificacion",
                    "clave_origen": c_orig,
                    "clave_contenido": c_cont,
                    "resoluciones": reg_plan,
                    "calidad": {"requiere_revision": False},
                })
                if res.get("status") == "loaded":
                    inserted_academico += 1
            continue

        categoria_ruteo = resolver_categoria_ruteo(doc_fuente, stg.categoria)

        # Índice final real (BETO local) por línea: >= 0.85 hecho, [0.60, 0.85) hecho en revisión, < 0.60 staging
        # D-A8a: las filas que una regla ya resolvió (rentabilidad: categoría + mes) no van a BETO ni caen a staging por su índice
        campos_por_linea = [campos_por_encabezado([c.strip() for c in l.split("|")]) for l in lines]
        # FU-L5: una encuesta se lee con el perfil de sus columnas (escala, familia de etiquetas, pares), no fila por fila
        perfil_encuesta = encuesta_canonica.perfilar(campos_por_linea) if categoria_ruteo == "evaluacion_docente" else None
        resueltas_regla = [fila_resuelta_por_regla(c, categoria_ruteo, perfil_encuesta=perfil_encuesta) for c in campos_por_linea]
        indices_linea = indices_cascada(lines, resueltas_regla, obtener_indices, al_avanzar=_al_indexar)
        refinadas = None
        # F6-2a: encuestas Likert perfiladas por encuesta_canonica.perfilar se resuelven por regla sin BETO
        if cliente_beto is not None and not (categoria_ruteo == "evaluacion_docente" and perfil_encuesta is not None):
            lineas_base_cons = lineas_hechas

            def _latido_cons(avance_local: int, _base=lineas_base_cons) -> None:
                if tarea_id and tareas_dataops.esta_cancelada(tarea_id):
                    raise RuntimeError("Consolidación cancelada por el usuario.")
                tareas_dataops.avanzar(tarea_id, _base + max(0, avance_local))

            tiene_col_prog, tiene_col_mod = beto_integracion.hoja_tiene_columnas_academicas(campos_por_linea)
            refinadas = beto_integracion.refinar_lineas(
                lines,
                lambda l, **kw: extract_entities_from_line(l, estudiantes, docentes, modulos, tipo_escala=doc_escala, tipo_fuente=doc_fuente, **kw),
                tipo_fuente=doc_fuente, cliente=cliente_beto, contadores=contadores_beto,
                archivo=orig_doc.nombre_archivo if orig_doc else None,
                omitir=lambda l: bool(_motivo_sin_entidad(campos_por_encabezado([c.strip() for c in l.split("|")]), categoria_ruteo, perfil_encuesta)),
                excluir_celda=EXCLUIR_CELDA_BETO,
                sin_padron=sin_padron_inicial,
                permitir_rescate_programa=not tiene_col_prog,
                permitir_rescate_modulo=not tiene_col_mod,
                on_progreso=_latido_cons if tarea_id else None)
        logs_descarte_stg = []
        stg_descarte_stg = []
        unres_stg = []
        pendientes_sug = []
        ruido_visto_stg = ruido_visto_por_doc.setdefault((stg.id_documento, stg.id), set())
        ruido_visto_doc_g = ruido_visto_por_doc_global.setdefault(stg.id_documento, set())
        for k_fila, (line, indice, campos_linea) in enumerate(zip(lines, indices_linea, campos_por_linea)):
            lineas_hechas += 1
            if lineas_hechas % 250 == 0:
                if tarea_id and tareas_dataops.esta_cancelada(tarea_id):
                    raise RuntimeError("Consolidación cancelada por el usuario.")
                tareas_dataops.avanzar(tarea_id, lineas_hechas)
            motivo_ruido = _motivo_sin_entidad(campos_linea, categoria_ruteo, perfil_encuesta)
            if motivo_ruido:
                if not solo_revision:
                    # Sin entidad que enlazar (hoja de estados, catálogo, fila agregada): acumula en lote sin autoflush (F3-1)
                    _registrar_descarte_ruido(
                        db, stg, line, indice, motivo_ruido, doc_fuente,
                        fila_origen=(stg.fila_inicio or 0) + k_fila,
                        logs_out=logs_descarte_stg, stg_out=stg_descarte_stg, ruido_visto=ruido_visto_stg,
                        pendiente=motivo_ruido in MOTIVOS_A_BANDEJA,
                    )
                if motivo_ruido in MOTIVOS_A_BANDEJA:
                    # ADW-L8 (DA7): sin estudiante pero con dinero o sin patrón claro: no se descarta, la ve una persona
                    enviados_a_bandeja_sin_identidad += 1
                    continue
                descartados_ruido += 1
                descartes_por_regla[motivo_ruido] = descartes_por_regla.get(motivo_ruido, 0) + 1
                continue
            r_beto = refinadas[k_fila] if refinadas is not None else None
            if r_beto is not None:
                ents, score, req_rev = r_beto.tupla
            else:
                ents, score, req_rev = extract_entities_from_line(
                    line,
                    estudiantes,
                    docentes,
                    modulos,
                    tipo_escala=doc_escala,
                    tipo_fuente=doc_fuente,
                )
            ent_est_linea = next((e for e in ents if e.get("label") in ("ESTUDIANTE", "ALUMNO")), None)
            ent_ci_linea = next((e for e in ents if "CI" in e.get("label", "")), None)
            ci_valida_linea = bool(
                ent_ci_linea
                and ent_ci_linea.get("token") not in (None, "", "No provisto")
                and ent_ci_linea.get("canonicalId") != "CI_DUDOSA"
                and "?" not in str(ent_ci_linea.get("token"))
            )
            fuente_est_linea = str(
                (ent_est_linea.get("fuente_resolucion") or ent_est_linea.get("origen_confianza") or "")
                if ent_est_linea else ""
            ).upper()
            resuelta_ci_exacta = bool(
                not req_rev
                and score >= UMBRAL_INDICE_REGISTRO_DEC
                and ent_est_linea is not None
                and (
                    fuente_est_linea == "CI_EXACTA"
                    or (fuente_est_linea == "ENCABEZADO" and ci_valida_linea)
                )
            )
            banda = BANDA_CONSOLIDADO if (resueltas_regla[k_fila] or resuelta_ci_exacta) else banda_de(indice)
            if indice is not None and not resuelta_ci_exacta:
                score = indice
            desacuerdo_beto = bool(r_beto is not None and r_beto.acuerdo == beto_integracion.DESACUERDO)
            if desacuerdo_beto:
                # Opción 2 (BA-L3): las reglas ven una persona que BETO no ve. La confianza baja un escalón y va a bandeja sin insertar
                score = beto_integracion.bajar_un_escalon(score)
                if not solo_revision:
                    db.add(LogInconsistencia(
                        id_documento=stg.id_documento, fila_origen=(stg.fila_inicio or 0) + k_fila, campo_afectado="persona",
                        valor_recibido=str(next((e.get("token") for e in ents if e.get("label") in ("ESTUDIANTE", "DOCENTE") and e.get("acuerdo_beto") == beto_integracion.DESACUERDO), ""))[:2000],
                        valor_esperado="BETO: sin entidad persona en ese tramo", tipo_regla=MOTIVO_DESACUERDO_REGLA_BETO, severidad="BAJA",
                        estado_resolucion="PENDIENTE", descripcion="La regla resolvió una persona que BETO etiqueta como O; confianza bajada un escalón y enviada a revisión sin insertar"))

            ci_tok = next((e["token"] for e in ents if "CI" in e.get("label", "")), None)
            if ci_tok == "No provisto":
                ci_tok = None
            ci_clean = ci_tok.replace("?", "").strip() if ci_tok else None

            nombre_est = next((e.get("matchedCanonical") or e.get("token") for e in ents if e.get("label") in ("ESTUDIANTE", "ALUMNO")), None)
            nombre_doc = next((e.get("matchedCanonical") or e.get("token") for e in ents if e.get("label") == "DOCENTE"), None)
            ent_modulo = next((e for e in ents if e.get("label") == "MÓDULO"), {})
            ent_programa = next((e for e in ents if e.get("label") == "PROGRAMA"), {})
            nombre_mod = ent_modulo.get("matchedCanonical") or ent_modulo.get("token")
            programa = normalizar_programa(ent_programa.get("matchedCanonical") or ent_programa.get("token"))
            nombre_prog = programa.nombre
            pos_programa = partes_pos(ent_programa.get("posCodigo"))[0] or programa.pos_code
            token_modulo = ent_modulo.get("token")
            pos_modulo = normalizar_programa(token_modulo).pos_code
            pos_linea = pos_programa or pos_modulo
            if pos_modulo and pos_modulo == pos_linea and partes_pos(token_modulo)[1] is not None:
                pos_linea = token_modulo.strip()
            if ent_modulo.get("fuente_resolucion") == "BETO":
                pos_linea = ent_modulo["canonicalId"]
                pos_modulo = partes_pos(pos_linea)[0]
            ambiguedad_academica = beto_integracion.ambiguedad_academica(ents)

            grade_ent = next((e for e in ents if e.get("label") == "CALIFICACIÓN"), None)
            grade_norm = grade_ent.get("notaNormalizada") if grade_ent else None
            if grade_norm is None and grade_ent:
                num_m = re.search(r"[0-9]+(?:\.[0-9]+)?", str(grade_ent.get("token", "")))
                if num_m:
                    grade_norm = normalizar_nota_base_100(float(num_m.group(0)), doc_escala)

            monto_ent = next((e for e in ents if e.get("label") == "MONTO"), None)
            concepto_ent = next((e for e in ents if e.get("label") == "CONCEPTO_FINANCIERO"), None)

            monto_deuda_val = monto_ent.get("valorNumerico") if monto_ent else 0.0
            monto_pagado_val = monto_ent.get("montoPagado") if monto_ent else 0.0
            cuotas_impagas_val = monto_ent.get("cuotasImpagas") if monto_ent else 0
            concepto_str = concepto_ent.get("token") if concepto_ent else None

            # Si las etiquetas de la fila contienen CUOTAS_IMPAGAS o MORA directamente
            for ch in line.split("|"):
                if ":" in ch:
                    k_ch, v_ch = ch.split(":", 1)
                    k_up = strip_accents(k_ch).upper().strip()
                    if k_up in ("CUOTAS_IMPAGAS", "MORA", "CUOTAS_MORA"):
                        m_c = re.search(r"\d+", v_ch)
                        if m_c:
                            cuotas_impagas_val = int(m_c.group(0))
                    elif k_up in ("MONTO_DEUDA", "SALDO", "DEUDA", "MONTO"):
                        m_d = re.search(r"[0-9]+(?:\.[0-9]+)?", v_ch)
                        if m_d:
                            monto_deuda_val = float(m_d.group(0))
                    elif k_up in ("MONTO_PAGADO", "PAGADO", "ABONO"):
                        m_p = re.search(r"[0-9]+(?:\.[0-9]+)?", v_ch)
                        if m_p:
                            monto_pagado_val = float(m_p.group(0))
                    elif k_up in ("CONCEPTO", "CONCEPTO_FINANCIERO"):
                        concepto_str = v_ch.strip()

            fecha_linea = fecha_de_fila(campos_linea, categoria_ruteo) if campos_linea else None
            gestion_linea = next((campos_linea[k] for k in ("GESTION", "ANO", "ANIO", "ANO INICIO", "ANIO INICIO") if campos_linea and campos_linea.get(k)), None)
            # F6-1: Heredar contexto_hoja solo como respaldo donde falte en la fila (sin sobrescribir jamás valores explícitos)
            valores_heredados, heredado_de_hoja = beto_integracion.aplicar_herencia_hoja(
                {
                    "programa": nombre_prog,
                    "modulo": nombre_mod,
                    "docente": nombre_doc,
                    "fecha": fecha_linea,
                    "gestion": gestion_linea,
                },
                ctx_hoja_actual,
            )
            if heredado_de_hoja:
                nombre_prog = valores_heredados.get("programa")
                nombre_mod = valores_heredados.get("modulo")
                nombre_doc = valores_heredados.get("docente")
                gestion_linea = valores_heredados.get("gestion")
                if fecha_linea is None and valores_heredados.get("fecha") is not None:
                    fecha_linea = parsear_fecha(valores_heredados.get("fecha"))
            reg_para_validar = {
                "categoria": categoria_ruteo,
                "resoluciones": {
                    "estudiante": {"valor_extraido": nombre_est, "fk_resolucion": {"ci": ci_clean, "nombre_resuelto": nombre_est}},
                    "docente": {"valor_extraido": nombre_doc},
                    "modulo": {"valor_extraido": nombre_mod},
                    "programa": {"valor_extraido": nombre_prog, "metadata": {"pos_canonico": pos_programa or pos_modulo}},
                    "fecha": fecha_linea or ((campos_linea.get("FECHA") or campos_linea.get("FECHA INICIO") or campos_linea.get("FECHA_INICIO")) if campos_linea else None),
                    "gestion": gestion_linea,
                    "inscripcion_en_fuente": bool(campos_linea and any(
                        str(campos_linea.get(k) or "").strip()
                        for k in ("TIPO DE INSCRIPCION", "TIPO DE INSCRIPCIÓN", "ESTADO ACADEMICO", "ESTADO ACADÉMICO", "ESTADO ARCA", "VALIDADOR POS")
                    )),
                },
            }
            fallos_rel = validar_registro(reg_para_validar, ctx_relaciones)
            relacion_invalida = len(fallos_rel) > 0
            # BA-L3 + BA-L6: solo pasa directo al DW si índice >= 0.85, sin req_rev, sin desacuerdo BETO y relaciones válidas.
            # Todo lo que quede por debajo de 0.85 va a la bandeja de revisión sin insertarse (0.60-0.85 -> prioridad MEDIA, <0.60 -> ALTA).
            en_revision = False
            is_approved = (banda == BANDA_CONSOLIDADO) and (not req_rev) and (not desacuerdo_beto) and (not relacion_invalida)
            if is_approved:
                reg_dict = {
                    **({"beto_texto": beto_integracion.texto_para_beto(line)} if sugeridor is not None else {}),
                    "categoria": categoria_ruteo,
                    "tipo_fuente": doc_fuente,
                    "tipo_escala": doc_escala,
                    "institucion": institucion,
                    "doc_id": stg.id_documento,
                    "clave_contenido": clave_contenido(doc_fuente, stg.hoja, line, ocurrencias.siguiente(stg.hoja, line)),
                    "clave_origen": hashlib.sha256(
                        f"{(orig_doc.hash_sha256 or orig_doc.nombre_archivo) if orig_doc else stg.id_documento}|{stg.hoja}|{(stg.fila_inicio or 0) + k_fila}|{line}".encode("utf-8")).hexdigest(),
                    "resoluciones": {
                        "estudiante": {
                            "fk_resolucion": {
                                "ci": ci_clean,
                                "nombre_resuelto": nombre_est,
                            },
                            "valor_extraido": nombre_est,
                        },
                        "docente": {"valor_extraido": nombre_doc},
                        "modulo": {"valor_extraido": nombre_mod},
                        "programa": {"valor_extraido": nombre_prog, "metadata": {"pos_canonico": pos_linea}},
                        "nota_final": grade_norm,
                        "nota_ya_normalizada": True,
                        "monto_deuda": monto_deuda_val,
                        "monto_pagado": monto_pagado_val,
                        "cuotas_impagas": cuotas_impagas_val,
                        "estado_cartera": (
                            derivar_estado_cartera(campos_linea, cuotas_impagas_val)
                            if categoria_ruteo == "financiero"
                            else None
                        ),
                        "concepto": concepto_str,
                        "nivel_confianza_ia": score,
                        "fecha": fecha_linea,
                        **({"heredado_de_hoja": True} if heredado_de_hoja else {}),
                    },
                    "calidad": {"requiere_revision": en_revision},
                }
                registros_linea = [reg_dict]
                if categoria_ruteo == "academico" and campos_linea:
                    # Acta con columnas MÓDULO 1..12 (ARCA): un hecho por módulo con su nota real
                    registros_linea = []
                    # Hoja de asignaciones (POS + módulo + docente, sin estudiante): docente de cada módulo
                    for reg_asig in registros_asignacion_docente(campos_linea):
                        reg_asig.pop("requiere_revision")
                        registros_linea.append({
                            **reg_dict,
                            "resoluciones": {**reg_dict["resoluciones"], **reg_asig},
                            "calidad": {"requiere_revision": en_revision},
                        })
                    for reg_aca in registros_academicos(
                        campos_linea,
                        factores_escala,
                        indice_modulos=indice_modulos_por_doc.get(stg.id_documento),
                        fecha_respaldo_archivo=fecha_respaldo_por_doc.get(stg.id_documento) or parsear_fecha(ctx_hoja_actual.get("fecha")),
                    ):
                        revision_fila = reg_aca.pop("requiere_revision")
                        registros_linea.append({
                            **reg_dict,
                            "resoluciones": {
                                **reg_dict["resoluciones"],
                                **{k: v for k, v in reg_aca.items() if v is not None or k in ("nota_final", "fecha")},
                            },
                            "calidad": {"requiere_revision": en_revision or revision_fila},
                        })
                elif categoria_ruteo == "evaluacion_docente" and campos_linea:
                    # Encuesta: un hecho por pregunta respondida. La identidad sale de las columnas, no del NER:
                    # una respuesta anónima queda sin estudiante en vez de crear 'ENTRADA ANONIMA - PERSONA 5'
                    registros_linea = []
                    for reg_eval in registros_evaluacion(campos_linea, perfil_encuesta):
                        revision_fila = reg_eval.pop("requiere_revision")
                        registros_linea.append({
                            **reg_dict,
                            "resoluciones": {
                                **reg_dict["resoluciones"],
                                **reg_eval,
                                "estudiante": reg_eval["estudiante"] or {},
                                "hoja_origen": stg.hoja,
                                "anonima": reg_eval["estudiante"] is None,
                                "docente": reg_eval["docente"] or reg_dict["resoluciones"].get("docente"),
                                "modulo": reg_eval["modulo"] or reg_dict["resoluciones"].get("modulo"),
                                "programa": reg_eval["programa"] or reg_dict["resoluciones"].get("programa"),
                            },
                            "calidad": {"requiere_revision": en_revision or revision_fila},
                        })
                elif categoria_ruteo == "financiero" and campos_linea and (lectura_cob := registros_cobranza(campos_linea, fecha_linea)) is not None:
                    # FU-L2: fila de cobranza leída por campos canónicos del catálogo (sin nombres de columna en el
                    # código): un hecho de situación en la fecha de inicio y un pago por mes, cada uno con su clave
                    registros_linea = []
                    tiene_inscripcion_fuente = any(
                        str(campos_linea.get(k) or "").strip()
                        for k in ("TIPO DE INSCRIPCION", "TIPO DE INSCRIPCIÓN", "ESTADO ACADEMICO", "ESTADO ACADÉMICO", "ESTADO ARCA", "VALIDADOR POS")
                    )
                    for reg_cob in lectura_cob[0]:
                        revision_fila = reg_cob.pop("_revision_fila")
                        registros_linea.append({
                            **reg_dict,
                            "resoluciones": {**reg_dict["resoluciones"], **reg_cob, "estado_cartera": None,
                                             "inscripcion_en_fuente": tiene_inscripcion_fuente,
                                             "_revision_fila": revision_fila},
                            "calidad": {"requiere_revision": en_revision or revision_fila},
                        })
                elif categoria_ruteo in ("marketing", "admision") and campos_linea and registros_techo_convenio(campos_linea):
                    # Convenio con institución en un documento clasificado como marketing (p. ej. BD Techos):
                    # el contenido de la fila decide el hecho, no la clasificación del documento
                    registros_linea = []
                    for reg_techo in registros_techo_convenio(campos_linea):
                        revision_fila = reg_techo.pop("requiere_revision")
                        registros_linea.append({
                            **reg_dict,
                            "resoluciones": {**reg_dict["resoluciones"], **reg_techo},
                            "calidad": {"requiere_revision": en_revision or revision_fila},
                        })
                elif categoria_ruteo == "rentabilidad" and campos_linea:
                    # EJECUTADO VS META: un hecho por año con dato, con la categoría y el mes de la fila
                    registros_rent = registros_rentabilidad(campos_linea, perfiles_metas.get((stg.id_documento, stg.hoja)))
                    if registros_rent:
                        registros_linea = [
                            {**reg_dict, "resoluciones": {**reg_dict["resoluciones"], **reg_rent}}
                            for reg_rent in registros_rent
                        ]
                    else:
                        # Costos por programa (egreso, ingreso, rentabilidad por POS): un hecho por programa
                        registros_linea = []
                        # Costos por programa o, si no, convenios con instituciones (techos)
                        for reg_costo in (registros_costo_programa(campos_linea) or registros_techo_convenio(campos_linea)):
                            revision_fila = reg_costo.pop("requiere_revision")
                            registros_linea.append({
                                **reg_dict,
                                "resoluciones": {**reg_dict["resoluciones"], **reg_costo},
                                "calidad": {"requiere_revision": en_revision or revision_fila},
                            })
                if categoria_ruteo in ("marketing", "admision") and campos_linea and registros_linea == [reg_dict]:
                    # FU-L3: una inscripción suma al programa y mes de SU fila (código POS y nombre del catálogo de sinónimos),
                    # no a un «módulo» que el NER lea de otra columna (carrera o profesión del inscrito)
                    pos_fila, programa_fila, _, _ = leer_identidad_captacion(campos_linea)
                    if pos_fila:
                        reg_dict["resoluciones"]["programa"] = {"valor_extraido": normalizar_programa(programa_fila).nombre or nombre_prog,
                                                                "metadata": {"pos_canonico": pos_fila}}
                        reg_dict["resoluciones"]["modulo"] = {"valor_extraido": programa_fila or pos_fila}
                        if not metricas_captacion(campos_linea):
                            # fila de una inscripción individual (sin cifras agregadas de leads o inscritos): suma 1 aunque
                            # su CI no valide como persona (6 inscripciones de la fuente real traen una CI incompleta)
                            reg_dict["resoluciones"]["inscripcion_individual"] = True
                if categoria_ruteo == "marketing" and campos_linea:
                    for reg_item in registros_linea:
                        reg_item["resoluciones"].update(metricas_captacion(campos_linea))
                for reg_item in registros_linea:
                    fallos_item = validar_registro(reg_item, ctx_relaciones)
                    if fallos_item:
                        sent_hitl += 1
                        falla_rel_item = fallos_item[0]
                        if not solo_revision:
                            txt_norm_item = " ".join((line or "").split())[:250]
                            exists_item = (txt_norm_item in ruido_visto_stg) or (txt_norm_item in ruido_visto_doc_g)
                            if not exists_item:
                                ruido_visto_stg.add(txt_norm_item)
                                ruido_visto_doc_g.add(txt_norm_item)
                                db.add(StagingEntidadNoResuelta(
                                    id_documento=stg.id_documento,
                                    tipo_entidad="CONCEPTO_FINANCIERO" if doc_fuente == "COBRANZA" else "ESTUDIANTE",
                                    texto_original=line[:250],
                                    ci_temporal=ci_clean,
                                    mejor_candidato=nombre_est or nombre_mod,
                                    score_fuzzy=round((score or 0.0) * 100, 2),
                                    fk_estado="C",
                                    nivel_confianza=score,
                                    resuelto=False,
                                    motivo=MOTIVO_RELACION_INCOHERENTE,
                                    payload_json={
                                        "raw_line": line,
                                        "ci_real": ci_clean,
                                        "ci_enmascarado": enmascarar_ci(ci_clean),
                                        "entities": ents,
                                        "score": score,
                                        "prioridad": "MEDIA" if (score is not None and score >= 0.60) else "ALTA",
                                        "tipo_fuente": doc_fuente,
                                        "tipo_escala": doc_escala,
                                        "regla_relacion": falla_rel_item.regla,
                                        "valor_relacion": falla_rel_item.valor,
                                        "detalle_relacion": falla_rel_item.detalle,
                                    },
                                    registro_origen_id=stg.id,
                                ))
                        continue
                    res = dw.cargar_registro(reg_item)
                    if res.get("status") in ("skipped", "skipped_solo_revision"):  # respuesta vacía o Fase A sin carga de hechos
                        continue
                    if res.get("status") != "loaded":
                        sent_hitl += 1
                        continue
                    if reg_item["calidad"]["requiere_revision"]:
                        inserted_revision += 1
                    tipo_loaded = res.get("tipo")
                    if tipo_loaded == "financiero":
                        inserted_financiero += 1
                    elif tipo_loaded == "admision":
                        inserted_admision += 1
                    else:
                        inserted_academico += 1  # académicos, evaluación docente, rentabilidad y marketing
            else:
                sent_hitl += 1
                motivo_canonico = "BAJA_CONFIANZA_IA"
                falla_rel = fallos_rel[0] if relacion_invalida else None
                if desacuerdo_beto:
                    motivo_canonico = MOTIVO_DESACUERDO_REGLA_BETO
                elif falla_rel is not None:
                    motivo_canonico = MOTIVO_RELACION_INCOHERENTE
                elif ambiguedad_academica:
                    motivo_canonico = "VALOR_FUERA_DE_CATALOGO"
                elif ci_tok and "?" in ci_tok:
                    motivo_canonico = "CI_DUDOSA"
                elif grade_ent and grade_ent.get("canonicalId") in ("ESCALA_AMBIGUA", "NOTA_FUERA_ESCALA"):
                    motivo_canonico = grade_ent.get("canonicalId")
                elif indice is None or (score is not None and score <= 0.0):
                    motivo_canonico = "SIN_LECTURA"

                prioridad_bandeja = (
                    "MEDIA"
                    if (banda == BANDA_REVISION or (score is not None and score >= 0.60))
                    else "ALTA"
                )

                txt_norm_unres = " ".join((line or "").split())[:250]
                exists_unres = (txt_norm_unres in ruido_visto_stg) or (txt_norm_unres in ruido_visto_doc_g)
                if not exists_unres:
                    ruido_visto_stg.add(txt_norm_unres)
                    ruido_visto_doc_g.add(txt_norm_unres)
                    stg_unresolved = StagingEntidadNoResuelta(
                        id_documento=stg.id_documento,
                        tipo_entidad="MODULO" if ambiguedad_academica else ("CONCEPTO_FINANCIERO" if doc_fuente == "COBRANZA" else "ESTUDIANTE"),
                        texto_original=line[:250],
                        ci_temporal=ci_clean,
                        mejor_candidato=nombre_est or nombre_mod,
                        score_fuzzy=round((score or 0.0) * 100, 2),
                        fk_estado="C",
                        nivel_confianza=score,
                        resuelto=False,
                        motivo=motivo_canonico,
                        payload_json={
                            "raw_line": line,
                            "ci_real": ci_clean,
                            "ci_enmascarado": enmascarar_ci(ci_clean),
                            "entities": ents,
                            "score": score,
                            "prioridad": prioridad_bandeja,
                            "tipo_fuente": doc_fuente,
                            "tipo_escala": doc_escala,
                            **({"motivo_rescate_beto": ambiguedad_academica} if ambiguedad_academica else {}),
                            **({"regla_relacion": falla_rel.regla, "valor_relacion": falla_rel.valor, "detalle_relacion": falla_rel.detalle} if falla_rel is not None else {}),
                        },
                        registro_origen_id=stg.id,
                        estado_resolucion="PENDIENTE",
                    )
                    # F6-3b: mostrar BETO_SUGERENCIA_HITL solo en motivos de identidad/catálogo (nunca en errores de nota/monto)
                    if sugeridor is not None and nombre_est and motivo_canonico in MOTIVOS_SUGERENCIA_HITL:
                        pendientes_sug.append((stg_unresolved, nombre_est, beto_integracion.texto_para_beto(line)))
                    unres_stg.append(stg_unresolved)

        if pendientes_sug:
            if cliente_beto is not None:
                cliente_beto.entidades([t for _, _, t in pendientes_sug if t])
            for stg_u, nom_u, txt_u in pendientes_sug:
                sugs = sugeridor(nom_u, None, txt_u)
                if sugs:
                    stg_u.payload_json = {**(stg_u.payload_json or {}), "sugerencias": sugs}

        if logs_descarte_stg:
            db.add_all(logs_descarte_stg)
        if stg_descarte_stg:
            db.add_all(stg_descarte_stg)
        if unres_stg:
            db.add_all(unres_stg)

    tareas_dataops.avanzar(tarea_id, total_lineas, total_lineas, forzar=True)
    if not solo_revision:
        dw.finalizar_cargas()
    db.commit()
    if not solo_revision:
        cache_consultas.invalidar()  # el DW cambió: alertas, CMI y forecast se recalculan
    inserted_total = inserted_academico + inserted_financiero
    doc_ids_lote = sorted(doc_ids_stg)
    casos_bandeja_lote = (
        db.query(StagingEntidadNoResuelta)
        .filter(
            StagingEntidadNoResuelta.id_documento.in_(doc_ids_lote),
            StagingEntidadNoResuelta.resuelto == False,  # noqa: E712
        )
        .count()
        if doc_ids_lote
        else 0
    )

    # Registrar auditoría en LogPipelineIngesta y emitir notificación de consolidación DW
    try:
        user_name = current_user.username if current_user else "Auditor Calidad"
        doc_ref_id = effective_doc_id or (stg_records[0].id_documento if stg_records else None)
        audit_pipe = LogPipelineIngesta(
            id_documento=doc_ref_id,
            etapa="PREPARACION_REVISION" if solo_revision else "DW_CONSOLIDACION",
            nivel="SUCCESS",
            modulo="DataOps Pipeline",
            mensaje=(
                f"Preparación de revisión (Fase A) por {user_name}: {casos_bandeja_lote} casos detectados, 0 hechos cargados."
                if solo_revision else
                f"Consolidación exitosa en Data Warehouse por {user_name}: {inserted_total} registros (+{inserted_academico} académicos, +{inserted_financiero} financieros)."
            ),
            metadata_json={
                "id_lote": payload.id_lote,
                "inserted_total": inserted_total,
                "inserted_academico": inserted_academico,
                "inserted_financiero": inserted_financiero,
                "sent_hitl": casos_bandeja_lote,
                "sent_hitl_subitems": sent_hitl,
                "inserted_revision": inserted_revision,
                "usuario": user_name,
                **({"beto": contadores_beto.como_dict()} if cliente_beto is not None else {}),
            }
        )
        db.add(audit_pipe)
        db.commit()

    except Exception as e_aud_dw:
        logger.warning("No se pudo registrar auditoría/notificación de consolidación DW: %s", e_aud_dw)

    resp = {
        "status": "success",
        "solo_revision": solo_revision,
        "message": (
            f"Revisión preparada (Fase A): {casos_bandeja_lote} casos derivados a Revisión Humana, 0 hechos cargados."
            if solo_revision else
            f"Transacción completada: {inserted_total} hechos persistidos en Data Warehouse "
            f"({inserted_academico} académicos, {inserted_financiero} financieros), "
            f"{casos_bandeja_lote} derivados a Revisión Humana."
        ),
        "inserted_dw": inserted_total,
        "desglose": {
            "inserted_academico": inserted_academico,
            "inserted_financiero": inserted_financiero,
        },
        "inserted_academico": inserted_academico,
        "inserted_financiero": inserted_financiero,
        "inserted_admision": inserted_admision,
        "inserted_revision": inserted_revision,
        "sent_hitl": casos_bandeja_lote,
        "descartados_ruido": descartados_ruido,
        "descartes_por_regla": descartes_por_regla,
        "enviados_a_bandeja_sin_identidad": enviados_a_bandeja_sin_identidad,
        **({"beto": contadores_beto.como_dict()} if cliente_beto is not None else {}),
    }
    dw.liberar_memoria()
    from .extraccion import _MEMO_CATALOGOS, _MEMO_LOCK
    with _MEMO_LOCK:
        _MEMO_CATALOGOS.clear()
    import gc
    gc.collect()
    try:
        import ctypes
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception:
        pass
    return resp


def derivar_estado_cartera(campos_linea: Optional[dict], cuotas_impagas: int = 0) -> str:
    """
    Estado de cartera del hecho por la regla única DA3 (decisión de Lean, 2026-11-20): 'Mora' si
    cuotas_impagas >= 2, si no 'Vigente'. Los días de mora, el rango de mora y el tipo de cartera de la fuente
    ya no deciden la mora (antes un día de atraso o un rango 'd) Mayor 361' bastaban: KPI-05 ≈ 94 %); el tipo de
    cartera se guarda aparte como estado_cartera_fuente (FU-L2). `campos_linea` se mantiene por compatibilidad.
    """
    from services.regla_mora import estado_cartera_da3
    return estado_cartera_da3(int(cuotas_impagas or 0))


def _registrar_descarte_ruido(
    db: Session,
    stg,
    line: str,
    indice,
    motivo: str,
    doc_fuente: str,
    fila_origen: Optional[int] = None,
    logs_out: Optional[list] = None,
    stg_out: Optional[list] = None,
    ruido_visto: Optional[set] = None,
    pendiente: bool = False,
) -> None:
    """Deja constancia de una línea descartada como ruido: en log_inconsistencias (1:1 por línea) y en stg_entidad_no_resuelta.
    Con `pendiente=True` (ADW-L8, DA7) la línea no se descarta: queda PENDIENTE en la bandeja de revisión humana."""
    from core.esquema_opcional import valores_si_existen

    log_obj = LogInconsistencia(
        id_documento=stg.id_documento,
        fila_origen=fila_origen,
        campo_afectado=(stg.hoja or "")[:100],
        valor_recibido=(line or "")[:500],
        tipo_regla="LINEA_SIN_IDENTIDAD" if pendiente else "LINEA_SIN_ENTIDAD",
        **valores_si_existen(db, "log_inconsistencias", regla_origen=(motivo or "")[:80]),
        severidad="MEDIA" if pendiente else "BAJA",
        estado_resolucion="PENDIENTE" if pendiente else "DESCARTADO",
        descripcion=(f"Línea sin identidad reconocible enviada a revisión ({motivo}) en hoja '{stg.hoja}'" if pendiente
                     else f"Línea descartada por regla ({motivo}) en hoja '{stg.hoja}'"),
    )
    if logs_out is not None:
        logs_out.append(log_obj)
    else:
        db.add(log_obj)

    clave_txt = line[:250]
    if ruido_visto is not None:
        if clave_txt in ruido_visto:
            return
        ruido_visto.add(clave_txt)
    else:
        ya_registrada = db.query(StagingEntidadNoResuelta.id_staging).filter(
            StagingEntidadNoResuelta.id_documento == stg.id_documento,
            StagingEntidadNoResuelta.registro_origen_id == stg.id,
            StagingEntidadNoResuelta.texto_original == clave_txt,
        ).first()
        if ya_registrada:
            return

    stg_obj = StagingEntidadNoResuelta(
        id_documento=stg.id_documento,
        tipo_entidad="ESTUDIANTE" if pendiente else "RUIDO",
        texto_original=clave_txt,
        fk_estado="C",
        nivel_confianza=indice,
        resuelto=not pendiente,
        resuelto_en=None if pendiente else datetime.utcnow(),
        motivo=motivo,
        estado_resolucion="PENDIENTE" if pendiente else "DESCARTADO",
        payload_json={"raw_line": line, "tipo_fuente": doc_fuente, **({} if pendiente else {"descarte": "RUIDO"})},
        registro_origen_id=stg.id,
    )
    if stg_out is not None:
        stg_out.append(stg_obj)
    else:
        db.add(stg_obj)
