"""Evaluación de lotes: resolución de documentos, lectura de BETO guardada, caché y estado del flujo."""
import logging
import re
import sys
from typing import Any, Dict, List, Optional, Tuple, Union
from models.dim_estudiante import DimEstudiante
from models.dim_modulo import DimModulo
from models.dim_origen import DimOrigenDocumental
from models.fact_costo_programa import FactCostoPrograma
from models.fact_evaluacion import FactEvaluacionDocente
from models.fact_rendimiento import FactRendimientoAcademico
from models.fact_rentabilidad import FactRentabilidad
from models.fact_financiero import FactSituacionFinanciera
from models.fact_techo_convenio import FactTechoConvenio
from fastapi import HTTPException, status
from models.log_pipeline import LogPipelineIngesta
from models.lote import Lote
from sqlalchemy.orm import Session
from core.database import SessionLocal
from models.staging_entidad import StagingEntidadNoResuelta
from models.staging_registro import StagingRegistroCrudo
from services import beto_integracion, cache_consultas, cache_lectura, tareas_dataops
from services.dataops_evaluation_service import calcular_porcentajes_mayor_residuo, cis_en_entidades, enmascarar_ci, entidad_sin_ci, texto_sin_ci
from services.revision_hechos import contar_hechos_en_revision
from sqlalchemy import func
from pipeline.config import MOTIVO_DESACUERDO_REGLA_BETO
from ._comun import UMBRAL_INDICE_REGISTRO
from .extraccion import EXCLUIR_CELDA_BETO, _docentes_con_contexto, elemento_confianza, extract_entities_from_line, fila_sin_entidad

logger = logging.getLogger(__name__)


# =============================================================================
# RESOLUCIÓN DE LOTES MULTI-ARCHIVO Y EVALUACIÓN SERVER-SIDE (#1, #2, #12, #17)
# =============================================================================

def _resolver_documentos_lote(
    db: Session,
    id_lote_or_doc: Optional[Union[int, str]] = None,
    doc_id_filter: Optional[int] = None,
) -> Tuple[Optional[Lote], List[DimOrigenDocumental], List[DimOrigenDocumental]]:
    """
    Resuelve un identificador de lote (o de documento individual por retrocompatibilidad)
    hacia (lote_obj, todos_los_docs_del_lote, docs_filtrados_para_vista).
    Soporta 'latest' o '0' para obtener el último lote activo.
    """
    lote_obj: Optional[Lote] = None
    docs_lote: List[DimOrigenDocumental] = []

    # Sanitización defensiva de id_lote_or_doc y doc_id_filter contra Query objects o strings
    if hasattr(id_lote_or_doc, "default"):
        id_lote_or_doc = "latest"

    clean_doc_id: Optional[int] = None
    if doc_id_filter is not None and not hasattr(doc_id_filter, "default"):
        try:
            clean_doc_id = int(doc_id_filter)
        except (ValueError, TypeError):
            clean_doc_id = None
    doc_id_filter = clean_doc_id

    raw_id_str = str(id_lote_or_doc).strip().lower() if id_lote_or_doc is not None else "latest"

    if raw_id_str in ("latest", "0", "none", "", "null", "undefined"):
        lote_obj = db.query(Lote).order_by(Lote.id_lote.desc()).first()
        if lote_obj:
            docs_lote = (
                db.query(DimOrigenDocumental)
                .filter(DimOrigenDocumental.id_lote == lote_obj.id_lote)
                .order_by(DimOrigenDocumental.id_documento.asc())
                .all()
            )
        if not docs_lote:
            last_doc = db.query(DimOrigenDocumental).order_by(DimOrigenDocumental.id_documento.desc()).first()
            if last_doc:
                if last_doc.id_lote:
                    lote_obj = db.query(Lote).filter(Lote.id_lote == last_doc.id_lote).first()
                    docs_lote = (
                        db.query(DimOrigenDocumental)
                        .filter(DimOrigenDocumental.id_lote == last_doc.id_lote)
                        .order_by(DimOrigenDocumental.id_documento.asc())
                        .all()
                    )
                else:
                    docs_lote = [last_doc]
    elif raw_id_str.isdigit():
        num_id = int(raw_id_str)
        # 1. Buscar primero como id_lote en tabla lote / dim_origen_documental
        lote_obj = db.query(Lote).filter(Lote.id_lote == num_id).first()
        docs_by_lote = (
            db.query(DimOrigenDocumental)
            .filter(DimOrigenDocumental.id_lote == num_id)
            .order_by(DimOrigenDocumental.id_documento.asc())
            .all()
        )
        if docs_by_lote:
            docs_lote = docs_by_lote
        else:
            # 2. Fallback: interpretar num_id como id_documento individual
            doc_single = db.query(DimOrigenDocumental).filter(DimOrigenDocumental.id_documento == num_id).first()
            if doc_single:
                if doc_single.id_lote:
                    lote_obj = db.query(Lote).filter(Lote.id_lote == doc_single.id_lote).first()
                    docs_lote = (
                        db.query(DimOrigenDocumental)
                        .filter(DimOrigenDocumental.id_lote == doc_single.id_lote)
                        .order_by(DimOrigenDocumental.id_documento.asc())
                        .all()
                    )
                    if doc_id_filter is None and not lote_obj:
                        doc_id_filter = doc_single.id_documento
                else:
                    docs_lote = [doc_single]

    if doc_id_filter is not None:
        docs_filtrados = [d for d in docs_lote if d.id_documento == doc_id_filter]
        if not docs_filtrados:
            doc_extra = db.query(DimOrigenDocumental).filter(DimOrigenDocumental.id_documento == doc_id_filter).first()
            if doc_extra:
                docs_filtrados = [doc_extra]
    else:
        docs_filtrados = list(docs_lote)

    return lote_obj, docs_lote, docs_filtrados


def _serializar_archivos_lote(db: Session, docs_lote: List[DimOrigenDocumental]) -> List[Dict[str, Any]]:
    """Construye la lista de pestañas de archivos del lote para Paso ②, ③ y ④ (#17)."""
    salida = []
    for d in docs_lote:
        stgs = db.query(StagingRegistroCrudo).filter(
            StagingRegistroCrudo.id_documento == d.id_documento,
            StagingRegistroCrudo.es_ruido == False,
            StagingRegistroCrudo.registro_origen_id.is_(None),
        ).all()
        n_tuplas = 0
        for s in stgs:
            lines = [l.strip() for l in (s.texto_plano or "").split("\n") if l.strip()]
            n_tuplas += len(lines)
        salida.append({
            "id_documento": d.id_documento,
            "id_lote": d.id_lote,
            "nombre_archivo": d.nombre_archivo,
            "tipo_documento": d.tipo_documento,
            "tipo_fuente": d.tipo_fuente or "ACTA",
            "tipo_escala": d.tipo_escala,
            "institucion": d.institucion or "GiraGroup Posgrado",
            "periodo": d.periodo or "2026-1",
            "total_registros": n_tuplas,
        })
    return salida


def _cerrar_transaccion_lectura(db: Session) -> None:
    """
    Termina la transacción de lectura sin descartar los objetos ya cargados. El análisis de BETO pasa minutos
    calculando en Python: con la transacción abierta ('idle in transaction') bloqueaba TRUNCATE, ALTER y
    cualquier operación que pida un lock exclusivo sobre staging o las dimensiones. Los objetos siguen
    utilizables y una escritura posterior abre una transacción nueva.
    """
    previo = db.expire_on_commit
    db.expire_on_commit = False
    try:
        db.commit()
    finally:
        db.expire_on_commit = previo


def _construir_padron_temporal_lote(stg_records: List[StagingRegistroCrudo]) -> List[Any]:
    """Construye un padrón en memoria intra-lote cuando dim_estudiante está vacía (primera inserción)."""
    from types import SimpleNamespace
    por_ci: Dict[str, Any] = {}
    idx = 1
    for stg in stg_records:
        for line in (stg.texto_plano or "").splitlines():
            if "|" not in line:
                continue
            ci_val = None
            nombre_val = None
            nombres_p = {}
            for ch in line.split("|"):
                if ":" not in ch:
                    continue
                k, v = ch.split(":", 1)
                k_up = k.strip().upper()
                v_clean = v.strip()
                if not v_clean:
                    continue
                if k_up in ("CI", "C.I.", "IDNUMBER", "CARNET", "DOCUMENTO", "DOC_IDENTIDAD/CI", "CI_ESTUDIANTE", "CEDULA DE IDENTIDAD"):
                    ci_val = v_clean
                elif k_up in ("NOMBRE COMPLETO", "NOMBRES Y APELLIDOS", "APELLIDOS Y NOMBRES", "ESTUDIANTE", "ALUMNO", "NOMBRE_COMPLETO", "NOMBRES_Y_APELLIDOS"):
                    nombre_val = v_clean
                elif k_up in ("NOMBRES", "PATERNO", "APELLIDO PATERNO", "MATERNO", "APELLIDO MATERNO"):
                    nombres_p[k_up] = v_clean
            if not nombre_val and nombres_p.get("NOMBRES"):
                partes = [nombres_p.get("NOMBRES", ""), nombres_p.get("PATERNO") or nombres_p.get("APELLIDO PATERNO") or "", nombres_p.get("MATERNO") or nombres_p.get("APELLIDO MATERNO") or ""]
                nombre_val = " ".join(p for p in partes if p).strip()
            if ci_val and nombre_val and len(re.sub(r"[^0-9]", "", ci_val)) >= 5:
                ci_key = re.sub(r"[^A-Z0-9]", "", ci_val.upper())
                if ci_key not in por_ci:
                    digits = re.sub(r"[^0-9]", "", ci_val)
                    por_ci[ci_key] = SimpleNamespace(
                        id_estudiante=-idx,
                        ci=ci_val,
                        ci_numero=digits,
                        nombre_completo=nombre_val,
                        codigo_estudiante=f"TMP-{idx}",
                        deprecado=False,
                    )
                    idx += 1
    return list(por_ci.values())


def _evaluar_documentos_lote(
    db: Session,
    docs: List[DimOrigenDocumental],
    persistir_staging: bool = True,
    tarea_id: Optional[int] = None,
    aplicar_resoluciones: bool = True,
) -> Dict[str, Any]:
    """
    Evalúa todas las tuplas de los documentos indicados, actualiza `staging_registros_crudos`
    como fuente única de verdad (#12) y retorna tanto las tuplas detalladas como los conteos
    exactos de partición (`autoCount + auditCount + inconsistenciasCount == totalTuplas`).
    """
    if not docs:
        return {
            "totalDocumentos": 0,
            "totalTuplas": 0,
            "totalEntidades": 0,
            "autoCount": 0,
            "auditCount": 0,
            "inconsistenciasCount": 0,
            "indiceMedio": 0.0,
            "autoPct": 0.0,
            "auditPct": 0.0,
            "inconsistenciasPct": 0.0,
            "detalles": [],
        }

    estudiantes = db.query(DimEstudiante).filter(DimEstudiante.deprecado == False).all()
    sin_padron_db = len(estudiantes) == 0
    docentes = _docentes_con_contexto(db)
    modulos = db.query(DimModulo).all()

    doc_map = {d.id_documento: d for d in docs}
    doc_ids = list(doc_map.keys())

    stg_records = (
        db.query(StagingRegistroCrudo)
        .filter(
            StagingRegistroCrudo.id_documento.in_(doc_ids),
            StagingRegistroCrudo.es_ruido == False,
        )
        .order_by(StagingRegistroCrudo.id.asc())
        .all()
    )
    if sin_padron_db and stg_records:
        estudiantes = _construir_padron_temporal_lote(stg_records)

    # Precargar entidades no resueltas existentes en lote para evitar N+1 queries dentro del bucle de líneas
    hitl_records = (
        db.query(StagingEntidadNoResuelta)
        .filter(StagingEntidadNoResuelta.id_documento.in_(doc_ids))
        .all()
    )
    _cerrar_transaccion_lectura(db)  # lo que sigue es cálculo en memoria (minutos en lotes grandes)

    hitl_map: Dict[Tuple[int, str], StagingEntidadNoResuelta] = {}
    hitl_existentes_map: Dict[Tuple[Any, str], StagingEntidadNoResuelta] = {}
    for h in hitl_records:
        if h.texto_original:
            txt_norm_h = " ".join(h.texto_original.split())[:250]
            if h.registro_origen_id:
                hitl_existentes_map[(h.registro_origen_id, txt_norm_h)] = h
            hitl_existentes_map[("doc", h.id_documento, txt_norm_h)] = h
    if not aplicar_resoluciones:
        hitl_records = []  # lectura base: las resoluciones se superponen al leer (_superponer_resoluciones)
    for h in hitl_records:
        if h.registro_origen_id and h.texto_original:
            hitl_map[(h.registro_origen_id, h.texto_original)] = h
            if len(h.texto_original) > 250:
                hitl_map[(h.registro_origen_id, h.texto_original[:250])] = h

    detalles: List[Dict[str, Any]] = []
    auto_count = 0
    audit_count = 0
    inc_count = 0
    total_entidades = 0
    suma_indices = 0
    lineas_hechas = 0
    tareas_dataops.avanzar(tarea_id, 0, sum(len([l for l in (s_reg.texto_plano or "").splitlines() if l.strip()])
                                            for s_reg in stg_records), forzar=True)
    # La lectura usa la misma cascada de personas y de residuales académicos que Consolidar.
    cliente_beto, contadores_beto = None, beto_integracion.Contadores()
    # F14-L1: consola en vivo. Solo observa lo que la cascada ya calculó; DATAOPS_EVENTOS_LECTURA=0 lo apaga.
    registrar_eventos = bool(tarea_id) and tareas_dataops.EVENTOS_LECTURA_ACTIVO
    if beto_integracion.necesita_refinar():
        cliente_beto = beto_integracion.ClienteBeto(contadores=contadores_beto)

    for stg in stg_records:
        if tarea_id and tareas_dataops.esta_cancelada(tarea_id):
            raise RuntimeError("Lectura cancelada por el usuario.")
        orig_doc = doc_map.get(stg.id_documento)
        doc_fuente = (orig_doc.tipo_fuente if orig_doc and orig_doc.tipo_fuente else "ACTA").upper()
        doc_escala = orig_doc.tipo_escala if orig_doc else "CENTESIMAL_100"
        if doc_fuente in ("COBRANZA", "ADMISION"):
            doc_escala = None
        elif not doc_escala:
            doc_escala = "CENTESIMAL_100"

        raw_text = (stg.texto_plano or "").strip()
        lines = [l.strip() for l in raw_text.split("\n") if l.strip()]
        if not lines:
            continue

        tuplas_bloque_payload = []
        peor_motivo_bloque = None
        peor_score_bloque = 1.0
        bloque_requiere_rev = False

        refinadas = None
        if cliente_beto is not None:
            lineas_base_bloque = lineas_hechas

            def _latido_eval(avance_local: int, _base=lineas_base_bloque) -> None:
                if tarea_id and tareas_dataops.esta_cancelada(tarea_id):
                    raise RuntimeError("Lectura cancelada por el usuario.")
                tareas_dataops.avanzar(tarea_id, _base + max(0, avance_local))

            refinadas = beto_integracion.refinar_lineas(
                lines,
                lambda l, **kw: extract_entities_from_line(
                    l, estudiantes, docentes, modulos, tipo_escala=doc_escala, tipo_fuente=doc_fuente,
                    apariciones_lote=max(1, len(lines)), **kw),
                tipo_fuente=doc_fuente, cliente=cliente_beto, contadores=contadores_beto,
                archivo=orig_doc.nombre_archivo if orig_doc else None,
                omitir=lambda l: fila_sin_entidad(l, doc_fuente), excluir_celda=EXCLUIR_CELDA_BETO,
                sin_padron=sin_padron_db,
                on_progreso=_latido_eval if tarea_id else None)

        for line_idx, line in enumerate(lines):
            lineas_hechas += 1
            if tarea_id and lineas_hechas % 250 == 0 and tareas_dataops.esta_cancelada(tarea_id):
                raise RuntimeError("Lectura cancelada por el usuario.")
            tareas_dataops.avanzar(tarea_id, lineas_hechas)
            r_beto = refinadas[line_idx] if refinadas is not None else None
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
                    apariciones_lote=max(1, len(lines)),
                )
            total_entidades += len(ents)
            ambiguedad_academica = beto_integracion.ambiguedad_academica(ents)
            indice_num = int(round(score * 100))
            suma_indices += indice_num

            ent_est = next((e for e in ents if e.get("label") == "ESTUDIANTE"), None)
            ent_mod = next((e for e in ents if e.get("label") == "MÓDULO"), None)
            ent_doc = next((e for e in ents if e.get("label") == "DOCENTE"), None)
            ent_ci = next((e for e in ents if e.get("label") == "DOCUMENTO / CI"), None)
            ent_cal = next((e for e in ents if e.get("label") == "CALIFICACIÓN"), None)
            ent_mon = next((e for e in ents if e.get("label") == "MONTO"), None)
            ent_con = next((e for e in ents if e.get("label") == "CONCEPTO_FINANCIERO"), None)

            ci_val = ent_ci.get("token") if ent_ci else None
            if ci_val == "No provisto":
                ci_val = None
            ci_masked = enmascarar_ci(ci_val)
            # Lo que viaja al navegador nunca lleva el CI completo (ni en la línea, ni en las entidades)
            cis_linea = cis_en_entidades(ents, ci_val)
            ents_pub = [entidad_sin_ci(e, cis_linea) for e in ents]
            line_pub = texto_sin_ci(line, cis_linea)

            ci_dudosa = bool(ci_val and ("?" in ci_val or len(re.sub(r"[^0-9]", "", ci_val)) < 5))
            nota_invalida = bool(
                ent_cal and ent_cal.get("canonicalId") in ("ESCALA_AMBIGUA", "NOTA_FUERA_ESCALA")
            )
            escala_ambigua = bool(ent_cal and ent_cal.get("canonicalId") == "ESCALA_AMBIGUA")

            # Búsqueda instantánea O(1) en memoria precargada en lugar de query N+1
            txt_norm_line = " ".join(line.split())[:250]
            exists_hitl = hitl_map.get((stg.id, line)) or hitl_map.get((stg.id, line[:250]))
            exists_hitl_persist = (
                exists_hitl
                or hitl_existentes_map.get((stg.id, txt_norm_line))
                or hitl_existentes_map.get(("doc", stg.id_documento, txt_norm_line))
            )
            from services.extraccion_por_encabezado import campos_por_encabezado, fila_resuelta_por_regla
            from ._comun import categoria_ruteo as resolver_categoria_ruteo
            campos_eval = campos_por_encabezado([c.strip() for c in line.split("|")])
            cat_eval = resolver_categoria_ruteo(doc_fuente, getattr(stg, "categoria", None))
            resuelta_regla_eval = fila_resuelta_por_regla(campos_eval, cat_eval)

            # Determinar partición tripartita mutuamente excluyente (#1, #2):
            # 1) INCONSISTENCIA DURA (regla determinista fallida)
            # 2) AUDITORÍA HUMANA (baja confianza < 85, entidad nueva u homonimia)
            # 3) APROBADO AUTOMÁTICO (índice >= 85 y sin falla de regla, o ya resuelto por humano)
            if exists_hitl and exists_hitl.resuelto:
                estado_res_row = exists_hitl.estado_resolucion or "RESUELTO_HUMANO"
                if estado_res_row == "DESCARTADO":
                    categoria_particion = "INCONSISTENCIA"
                    estado_reg = "INCONSISTENCIA"
                    motivo_codigo = exists_hitl.motivo or "DESCARTADO"
                    motivo_decision = "Registro descartado formalmente en auditoría humana."
                    inc_count += 1
                else:
                    categoria_particion = "AUTOMATICO"
                    estado_reg = "AUTOMATICO"
                    motivo_codigo = "RESUELTO_HUMANO"
                    motivo_decision = "Registro revisado y conciliado por auditor humano."
                    auto_count += 1
            elif ci_dudosa:
                categoria_particion = "INCONSISTENCIA"
                estado_reg = "INCONSISTENCIA"
                estado_res_row = "PENDIENTE"
                motivo_codigo = "CI_DUDOSA"
                motivo_decision = f"El CI '{ci_masked}' presenta caracteres dudosos (?) o longitud inválida."
                inc_count += 1
            elif escala_ambigua:
                categoria_particion = "INCONSISTENCIA"
                estado_reg = "INCONSISTENCIA"
                estado_res_row = "PENDIENTE"
                motivo_codigo = "ESCALA_AMBIGUA"
                motivo_decision = "Archivo académico sin escala de calificación declarada."
                inc_count += 1
            elif nota_invalida:
                categoria_particion = "INCONSISTENCIA"
                estado_reg = "INCONSISTENCIA"
                estado_res_row = "PENDIENTE"
                motivo_codigo = "NOTA_FUERA_ESCALA"
                motivo_decision = f"La calificación excede el rango permitido por la escala {doc_escala}."
                inc_count += 1
            elif (req_rev or indice_num < UMBRAL_INDICE_REGISTRO) and not resuelta_regla_eval:
                categoria_particion = "REVISION"
                estado_reg = "REVISION"
                estado_res_row = "PENDIENTE"
                if r_beto is not None and r_beto.degradada_por_acuerdo:
                    motivo_codigo = MOTIVO_DESACUERDO_REGLA_BETO
                    motivo_decision = "Las reglas encontraron una persona que BETO no reconoce en ese tramo; la confianza bajó un escalón."
                elif ambiguedad_academica:
                    motivo_codigo = "VALOR_FUERA_DE_CATALOGO"
                    motivo_decision = "La propuesta de BETO para programa o módulo requiere verificar la oferta en el catálogo."
                elif indice_num < UMBRAL_INDICE_REGISTRO:
                    motivo_codigo = "BAJA_CONFIANZA"
                    motivo_decision = f"Índice del registro ({indice_num}) inferior al umbral de pase directo ({UMBRAL_INDICE_REGISTRO})."
                elif ent_mod and ent_mod.get("es_nuevo_perfil"):
                    motivo_codigo = "ENTIDAD_NUEVA"
                    motivo_decision = "Módulo no catalogado; requiere confirmación en revisión humana."
                else:
                    motivo_codigo = "HOMONIMIA"
                    motivo_decision = "Ambigüedad semántica detectada para validación humana."
                audit_count += 1
            else:
                categoria_particion = "AUTOMATICO"
                estado_reg = "AUTOMATICO"
                estado_res_row = "APROBADO_AUTOMATICO"
                motivo_codigo = "APROBADO_AUTOMATICO"
                motivo_decision = f"Todos los elementos superan el umbral ({UMBRAL_INDICE_REGISTRO}) y cumplen las reglas."
                auto_count += 1

            row_id = f"REG_{stg.id}_{line_idx + 1}"  # el mismo id que acepta revelar-ci; el evento lo lleva para su botón Ver (F14B-S5b)
            if registrar_eventos:
                tareas_dataops.registrar_evento(tarea_id, {
                    "id_registro": row_id, "fila": line_idx + 1, "archivo": orig_doc.nombre_archivo if orig_doc else None, "tipo_fuente": doc_fuente,
                    "linea": line, "ents": ents, "ci": ci_val, "score": score, "estado": estado_reg, "motivo": motivo_codigo,
                    "beto": r_beto.beto_ents if r_beto is not None else None})

            if score < peor_score_bloque:
                peor_score_bloque = score
            if estado_reg != "AUTOMATICO":
                bloque_requiere_rev = True
                if not peor_motivo_bloque or categoria_particion == "INCONSISTENCIA":
                    peor_motivo_bloque = motivo_codigo

            # Explicabilidad por elemento con terminología unificada (#3, #6)
            confianza_elementos = []
            for nombre_el, ent_el in (("Estudiante", ent_est), ("Módulo", ent_mod), ("Docente", ent_doc)):
                if ent_el:
                    confianza_elementos.append(elemento_confianza(nombre_el, ent_el))

            reglas = {
                "ci": {
                    "valido": not ci_dudosa,
                    "valor_enmascarado": ci_masked,
                    "motivo": "Formato válido" if not ci_dudosa else "CI dudoso o ilegible",
                },
                "nota": {
                    "valido": not nota_invalida,
                    "original": ent_cal.get("notaOriginal") if ent_cal else None,
                    "normalizada": ent_cal.get("notaNormalizada") if ent_cal else None,
                    "escala": doc_escala,
                    "motivo": (
                        f"Convertida a base 100 según escala {doc_escala}"
                        if (ent_cal and not nota_invalida)
                        else (
                            "Likert 1–5 / 1–10"
                            if doc_fuente in ("ENCUESTA", "EVALUACION_DOCENTE", "EVALUACION")
                            else ("No aplica (Fuente no académica)" if doc_fuente in ("COBRANZA", "ADMISION") else "Sin nota o fuera de escala")
                        )
                    ),
                },
                "monto": {
                    "valido": True,
                    "valor": ent_mon.get("valorNumerico") if ent_mon else None,
                    "cuotas_impagas": ent_mon.get("cuotasImpagas") if ent_mon else 0,
                },
            }

            tokens_visuales = [
                {
                    "text": e.get("token"),
                    "tag": e.get("label"),
                    "conll_tag": e.get("conllTag", "O"),
                    "icon": (
                        "user"
                        if e.get("label") == "ESTUDIANTE"
                        else ("book" if e.get("label") == "MÓDULO" else ("award" if e.get("label") == "CALIFICACIÓN" else "file"))
                    ),
                    "tone": (
                        "info"
                        if e.get("label") == "ESTUDIANTE"
                        else ("success" if e.get("label") == "MÓDULO" else ("warning" if e.get("label") == "CALIFICACIÓN" else "accent"))
                    ),
                }
                for e in ents_pub
            ]

            beto_ents_pub = [
                {
                    "tipo": be.tipo,
                    "texto": texto_sin_ci(be.texto, cis_linea),
                    "start": be.start,
                    "end": be.end,
                    "score": round(float(be.score), 4),
                }
                for be in (r_beto.beto_ents if (r_beto is not None and r_beto.beto_ents) else [])
            ]

            ent_prog = next((e for e in ents if e.get("label") == "PROGRAMA"), None)
            ent_asist = next((e for e in ents if e.get("label") == "ASISTENCIA"), None)
            es_encuesta = doc_fuente in ("ENCUESTA", "EVALUACION_DOCENTE", "EVALUACION")
            es_comercial = doc_fuente in ("ADMISION", "COMERCIAL", "INSCRIPCIONES", "LEADS") or "INSCRIPCI" in doc_fuente or "META" in line.upper() or "CANAL" in line.upper()
            es_financiero = (doc_fuente in ("COBRANZA", "FINANCIERO", "PAGOS") or ent_mon is not None or (ent_con and "PAGO" in ent_con.get("token", "").upper())) and not es_comercial and not es_encuesta
            area_reg = "evaluacion_docente" if es_encuesta else ("comercial" if es_comercial else ("financiera" if es_financiero else "academica"))

            es_nuevo_cat = bool(ent_mod and ent_mod.get("es_nuevo_perfil"))
            en_calidad = (estado_reg != "AUTOMATICO") or es_nuevo_cat or ci_dudosa or nota_invalida

            tupla_item = {
                "id": row_id,
                "stg_id": stg.id,
                "id_documento": stg.id_documento,
                "nombre_archivo": orig_doc.nombre_archivo if orig_doc else f"Archivo_{stg.id_documento}",
                "tipo_fuente": doc_fuente,
                "tipo_escala": doc_escala,
                "line_number": line_idx + 1,
                "raw_text": line_pub,
                "estado": estado_reg,
                "categoria_particion": categoria_particion,
                "estado_resolucion": estado_res_row,
                "motivo": motivo_codigo,
                "indice_registro": indice_num,
                "estudiante": ent_est.get("token") if ent_est else "No detectado",
                "ci": ci_masked,
                "ci_enmascarado": ci_masked,
                "modulo": (ent_mod.get("matchedCanonical") or ent_mod.get("token")) if ent_mod else (ent_con.get("token") if ent_con else "No detectado"),
                "nota_original": ent_cal.get("notaOriginal") if ent_cal else None,
                # Nota sólo de una calificación; el monto va aparte (antes la bandeja mostraba 'Nota: Bs. 135/100')
                "nota_normalizada": (ent_cal.get("notaNormalizada") or ent_cal.get("matchedCanonical")) if ent_cal else None,
                "monto": ent_mon.get("matchedCanonical") if ent_mon else None,
                "area": area_reg,
                "en_calidad": en_calidad,
                "es_nuevo_catalogo": es_nuevo_cat,
                "alerta_abandono": False,
                "lectura": {
                    "texto": line_pub,
                    "tokens": tokens_visuales,
                    "entidades": ents_pub,
                    "beto_ents": beto_ents_pub,
                },
                "confianza_elementos": confianza_elementos,
                "verificacion_reglas": reglas,
                "decision": {
                    "indice_mas_bajo": indice_num,
                    "estado": estado_reg,
                    "motivo_llano": motivo_decision,
                    "motivo_codigo": motivo_codigo,
                },
            }
            detalles.append(tupla_item)

            tuplas_bloque_payload.append({
                "id": row_id,
                "line_number": line_idx + 1,
                "raw_line": line,
                "ci_real": ci_val,
                "ci_enmascarado": ci_masked,
                "estudiante": ent_est.get("token") if ent_est else None,
                "modulo": (ent_mod.get("matchedCanonical") or ent_mod.get("token")) if ent_mod else None,
                "nota_original": ent_cal.get("notaOriginal") if ent_cal else None,
                "nota_normalizada": ent_cal.get("notaNormalizada") if ent_cal else None,
                "monto_deuda": ent_mon.get("valorNumerico") if ent_mon else None,
                "monto_pagado": ent_mon.get("montoPagado") if ent_mon else None,
                "cuotas_impagas": ent_mon.get("cuotasImpagas") if ent_mon else 0,
                "concepto": ent_con.get("token") if ent_con else None,
                "indice_registro": indice_num,
                "motivo": motivo_codigo,
                "motivo_llano": motivo_decision,
                "estado_resolucion": estado_res_row,
                **({"beto_ents": beto_ents_pub} if (r_beto is not None and r_beto.beto_ents is not None) else {}),
            })

            if persistir_staging and estado_reg != "AUTOMATICO" and not exists_hitl_persist:
                try:
                    new_hitl = StagingEntidadNoResuelta(
                        id_documento=stg.id_documento,
                        tipo_entidad="MODULO" if ambiguedad_academica else ("ESTUDIANTE" if ent_est else ("MODULO" if ent_mod else ("CONCEPTO_FINANCIERO" if ent_con else "CALIFICACION"))),
                        texto_original=line[:250],
                        ci_temporal=ci_val,
                        mejor_candidato=(
                            ent_est.get("matchedCanonical")
                            if ent_est
                            else ((ent_mod.get("matchedCanonical") or ent_mod.get("token")) if ent_mod else None)
                        ),
                        score_fuzzy=float(indice_num),
                        fk_estado="C",
                        nivel_confianza=float(round(score, 2)),
                        resuelto=False,
                        motivo=motivo_codigo,
                        payload_json={
                            "id": row_id,
                            "raw_line": line,
                            "estudiante": ent_est.get("token") if ent_est else None,
                            "ci_real": ci_val,
                            "ci_enmascarado": ci_masked,
                            "modulo": (ent_mod.get("matchedCanonical") or ent_mod.get("token")) if ent_mod else None,
                            "nota_original": ent_cal.get("notaOriginal") if ent_cal else None,
                            "nota_normalizada": ent_cal.get("notaNormalizada") if ent_cal else None,
                            "monto_deuda": ent_mon.get("valorNumerico") if ent_mon else None,
                            "cuotas_impagas": ent_mon.get("cuotasImpagas") if ent_mon else 0,
                            "tipo_fuente": doc_fuente,
                            "tipo_escala": doc_escala,
                            "motivo_llano": motivo_decision,
                            **({"motivo_rescate_beto": ambiguedad_academica} if ambiguedad_academica else {}),
                        },
                        registro_origen_id=stg.id,
                        estado_resolucion="PENDIENTE",
                    )
                    db.add(new_hitl)
                    hitl_existentes_map[(stg.id, txt_norm_line)] = new_hitl
                    hitl_existentes_map[("doc", stg.id_documento, txt_norm_line)] = new_hitl
                except Exception as ex_stg:
                    logger.warning("No se pudo persistir en stg_entidad_no_resuelta: %s", ex_stg)

        if registrar_eventos:
            tareas_dataops.cerrar_bloque_eventos(tarea_id)  # lo pendiente no espera a la inferencia del siguiente bloque
        if persistir_staging:
            stg.motivo = peor_motivo_bloque or "APROBADO_AUTOMATICO"
            stg.score_confianza = round(peor_score_bloque, 4)
            stg.requiere_revision = bloque_requiere_rev
            if stg.estado_resolucion not in ("RESUELTO_HUMANO", "DESCARTADO", "APROBACION_BLOQUE"):
                stg.estado_resolucion = "PENDIENTE" if bloque_requiere_rev else "APROBADO_AUTOMATICO"
            # FU-L3: la lectura conserva lo que la ingesta dejó para consolidar (período y filas de la hoja de planificación,
            # prioridad de la hoja como fuente de captación y metas del informe de gestión). Antes lo reemplazaba por completo:
            # sin él se perdían el período de la hoja, las 58 metas de dim_meta y la prioridad de la hoja de detalle.
            previo = stg.payload_json if isinstance(stg.payload_json, dict) else {}
            stg.payload_json = {
                **{k: previo[k] for k in CLAVES_PAYLOAD_INGESTA if k in previo},
                "tipo_fuente": doc_fuente,
                "tipo_escala": doc_escala,
                "configuracion_beto": cliente_beto.configuracion if cliente_beto is not None else None,
                "rescate_academico": beto_integracion.activo("BETO_RESCATE_ACADEMICO"),
                "tuplas": tuplas_bloque_payload,
            }

    if persistir_staging:
        try:
            db.commit()
        except Exception as e_com:
            db.rollback()
    # Mapeo de estudiantes para corroboración multifuente y detección de umbral de abandono
    estudiantes_map: Dict[str, Dict[str, list]] = {}
    for item in detalles:
        c_key = item.get("ci")
        nom_key = item.get("estudiante")
        ident = c_key if (c_key and "••" not in c_key) else (nom_key if nom_key and nom_key != "No detectado" else None)
        if not ident:
            continue
        ident_norm = ident.strip().lower()
        if ident_norm not in estudiantes_map:
            estudiantes_map[ident_norm] = {"academico": [], "financiero": []}
        if item.get("area") == "academica":
            estudiantes_map[ident_norm]["academico"].append(item)
        elif item.get("area") == "financiera":
            estudiantes_map[ident_norm]["financiero"].append(item)

    # Señales de mora e inasistencia por identidad: dependen solo de la identidad, no de la línea. Antes se
    # recorrían todas las líneas de la identidad por cada línea (cuadrático: minutos con miles de líneas por persona).
    senales_por_ident: Dict[str, Tuple] = {}

    def _senales(ident_norm: str) -> Tuple:
        if ident_norm in senales_por_ident:
            return senales_por_ident[ident_norm]
        est_cross = estudiantes_map.get(ident_norm) or {"academico": [], "financiero": []}
        has_mora, mora_ref, mora_cuotas = False, None, 0
        for fin in est_cross["financiero"]:
            cuotas = fin.get("verificacion_reglas", {}).get("monto", {}).get("cuotas_impagas", 0)
            if cuotas >= 2 or "MORA" in fin.get("raw_text", "").upper():
                has_mora = True
                mora_ref = fin.get("id")
                mora_cuotas = max(mora_cuotas, cuotas or 2)
        has_inasist, inasist_ref, inasist_pct = False, None, 0
        for acad in est_cross["academico"]:
            asist_e = next((e for e in acad.get("lectura", {}).get("entidades", []) if e.get("label") == "ASISTENCIA"), None)
            if asist_e and (asist_e.get("inasistenciaPct", 0) >= 20.0 or asist_e.get("asistenciaPct", 100) <= 80.0):
                has_inasist = True
                inasist_ref = acad.get("id")
                inasist_pct = asist_e.get("inasistenciaPct", 35)
        senales_por_ident[ident_norm] = (has_mora, mora_ref, mora_cuotas, has_inasist, inasist_ref, inasist_pct)
        return senales_por_ident[ident_norm]

    # Identificar quiénes cruzan alerta de abandono y estructurar desglose relacional BETO
    for item in detalles:
        ident_norm = (item.get("ci") or item.get("estudiante") or "").strip().lower()
        has_mora, mora_ref, mora_cuotas, has_inasist, inasist_ref, inasist_pct = _senales(ident_norm)

        reg_asist_e = next((e for e in item.get("lectura", {}).get("entidades", []) if e.get("label") == "ASISTENCIA"), None)
        reg_inasist = reg_asist_e and reg_asist_e.get("inasistenciaPct", 0) >= 20.0
        reg_cuotas = item.get("verificacion_reglas", {}).get("monto", {}).get("cuotas_impagas", 0) >= 2 or "MORA" in item.get("raw_text", "").upper()

        alerta_abandono = (has_mora and (has_inasist or reg_inasist)) or (has_inasist and (has_mora or reg_cuotas)) or (reg_inasist and reg_cuotas)

        cruce_dict = {
            "activo": bool(alerta_abandono),
            "tipo": "ALERTA_UMBRAL_ABANDONO" if alerta_abandono else "CONCILIACION_NORMAL",
            "detalle": (
                f"Cruce multifuente: El estudiante registra {mora_cuotas or 2} cuotas impagas en registros financieros y {inasist_pct or 35}% de inasistencia en actas académicas -> Alerta de Umbral de Abandono."
                if alerta_abandono
                else "Relaciones corroboradas sin alertas críticas entre fuentes del lote."
            ),
            "archivo_cruzado": (docs[1].nombre_archivo if len(docs) > 1 else docs[0].nombre_archivo) if docs else "archivo_fuente.xlsx",
            "ref_cruzada": mora_ref or inasist_ref or "S/R",
        }

        ent_mod = next((e for e in item.get("lectura", {}).get("entidades", []) if e.get("label") == "MÓDULO"), None)
        ent_prog = next((e for e in item.get("lectura", {}).get("entidades", []) if e.get("label") == "PROGRAMA"), None)
        es_nuevo_cat = bool(ent_mod and ent_mod.get("es_nuevo_perfil"))

        prog_nom = ent_prog.get("token") if ent_prog else (item.get("programa") or "Programa Curricular")
        mod_nom = (ent_mod.get("matchedCanonical") or ent_mod.get("token")) if ent_mod else (item.get("modulo") or "Módulo Académico")

        arancel_calc = "14.500 Bs" if "MAESTR" in str(prog_nom).upper() else ("1.500 Bs por módulo" if ent_mod else "Arancel según catálogo")

        desglose_relacional = {
            "oracion_texto_plano": item.get("raw_text"),
            "tokens": item.get("lectura", {}).get("tokens", []),
            "catalogo_guia": {
                "programa": prog_nom,
                "modulo": mod_nom,
                "modulo_codigo": ent_mod.get("canonicalId", "MOD-ACT") if ent_mod else "MOD-ACT",
                "arancel_base": arancel_calc,
                "estado_catalogo": "SUGERENCIA_NUEVO_PARAMETRO" if es_nuevo_cat else "VALIDADO_EN_CATALOGO",
                "mensaje": (
                    "No existe en Catálogo Guía Maestro · Sugerido para incorporación como nuevo curso/módulo Cero-PII."
                    if es_nuevo_cat
                    else "Parámetro validado contra Catálogo Guía Institucional (Cero-PII)."
                ),
            },
            "cruce_multifuente": cruce_dict,
        }

        item["alerta_abandono"] = bool(alerta_abandono)
        item["desglose_relacional"] = desglose_relacional
        item["cruce_multifuente"] = cruce_dict
        if alerta_abandono:
            item["en_calidad"] = True

    total_tuplas = len(detalles)
    indice_medio = round(suma_indices / total_tuplas, 1) if total_tuplas > 0 else 0.0
    auto_pct, audit_pct, inc_pct = calcular_porcentajes_mayor_residuo(auto_count, audit_count, inc_count)

    return {
        "totalDocumentos": len(docs),
        "totalTuplas": total_tuplas,
        "totalEntidades": total_entidades,
        "autoCount": auto_count,
        "auditCount": audit_count,
        "inconsistenciasCount": inc_count,
        "indiceMedio": indice_medio,
        "autoPct": auto_pct,
        "auditPct": audit_pct,
        "inconsistenciasPct": inc_pct,
        "detalles": detalles,
        **({"beto": contadores_beto.como_dict()} if cliente_beto is not None else {}),
    }


def _evaluar_lote_en_segundo_plano(doc_ids: List[int], id_lote: Optional[int], tarea_id: Optional[int] = None) -> None:
    """
    Evaluación post-ingesta con su propia sesión (la del request ya se cerró al responder). Registra su avance
    (LECTURA_BETO), deja el resultado en la caché de disco para que el paso ③ abra al instante desde cualquier
    worker y avisa cuando el lote está listo para revisar.
    """
    db_bg = SessionLocal()
    tarea_id = tarea_id or tareas_dataops.crear("LECTURA_BETO", id_lote)
    try:
        docs = db_bg.query(DimOrigenDocumental).filter(DimOrigenDocumental.id_documento.in_(doc_ids)).all()
        if not docs:
            tareas_dataops.terminar(tarea_id, {})
            return
        res = _evaluar_documentos_lote(db_bg, docs, persistir_staging=True, tarea_id=tarea_id)
        if tarea_id and tareas_dataops.esta_cancelada(tarea_id):
            db_bg.rollback()
            return
        # Tras persistir sólo se agregan casos sin resolver, que no cambian la lectura: el mismo resultado sirve
        # como lectura del lote con su huella nueva
        ids = sorted(d.id_documento for d in docs)
        clave = ("evaluacion_lectura", tuple(ids), _huella_evaluacion(db_bg, ids))
        if cache_lectura.guardar(clave, res) is False:
            raise RuntimeError("No se pudieron guardar los resultados de la lectura. Inténtalo de nuevo.")
        tareas_dataops.terminar(tarea_id, {"total_tuplas": res.get("totalTuplas"), **({"beto": res["beto"]} if "beto" in res else {})})
        # DD1: encadenar PREPARACION_REVISION de forma idempotente al terminar LECTURA_BETO
        if id_lote:
            ya_preparado = any(
                (t := tareas_dataops.ultima_en_sesion(db_bg, id_lote, k)) and t["estado"] in ("COMPLETADA", "EN_CURSO")
                for k in ("PREPARACION_REVISION", "CONSOLIDACION")
            )
            if not ya_preparado:
                prep_tarea_id = tareas_dataops.crear("PREPARACION_REVISION", id_lote)
                try:
                    from ._comun import ConfirmDwInsertRequest
                    from .consolidacion import _consolidar
                    res_prep = _consolidar(
                        ConfirmDwInsertRequest(id_lote=id_lote, solo_revision=True, en_segundo_plano=False),
                        db_bg,
                        None,
                        tarea_id=prep_tarea_id,
                    )
                    tareas_dataops.terminar(prep_tarea_id, res_prep)
                except Exception as e_prep:
                    db_bg.rollback()
                    logger.warning("No se pudo encadenar PREPARACION_REVISION para lote %s: %s", id_lote, e_prep)
                    tareas_dataops.fallar(prep_tarea_id, str(e_prep))
    except Exception as e_eval_batch:
        db_bg.rollback()
        logger.warning("No se pudo evaluar lote %s post-ingesta: %s", id_lote, e_eval_batch)
        tareas_dataops.fallar(tarea_id, str(e_eval_batch))
    finally:
        tareas_dataops.volcar_eventos_final(tarea_id)  # también cuando se canceló sin terminar/fallar: nada queda en memoria
        lote = db_bg.query(Lote).filter_by(id_lote=id_lote).first()
        if lote and lote.estado == "REINTENTANDO":
            lote.estado = "PROCESADO"
            db_bg.commit()
        db_bg.close()


TTL_EVALUACION_LECTURA_SEG = 1800

# Claves del payload de staging que pone la ingesta y que la consolidación necesita después de la lectura BETO
CLAVES_PAYLOAD_INGESTA = ("anio_hoja", "mes_hoja", "filas_excel", "prioridad_captacion", "metas_planificacion")


def _huella_evaluacion(db: Session, doc_ids: List[int]) -> Tuple:
    """
    Lo que cambia la lectura de BETO de un lote: su staging (textos y bloques). Consulta barata.
    Las resoluciones de la bandeja no entran: se superponen en cada lectura (_superponer_resoluciones), así
    revisar un caso o consolidar al DW no obliga a releer el lote entero (minutos con 100 mil registros).
    """
    stg = db.query(
        func.count(StagingRegistroCrudo.id), func.max(StagingRegistroCrudo.id)
    ).filter(StagingRegistroCrudo.id_documento.in_(doc_ids)).one()
    return ("v3", beto_integracion.configuracion_modelo(), beto_integracion.activo("BETO_RESCATE_ACADEMICO"), *stg)


def _superponer_resoluciones(db: Session, base: Dict[str, Any], doc_ids: List[int]) -> Dict[str, Any]:
    """
    Aplica a la lectura base los casos ya resueltos en la bandeja: aprobado -> AUTOMATICO (RESUELTO_HUMANO),
    descartado -> INCONSISTENCIA. Misma regla que _evaluar_documentos_lote con exists_hitl.resuelto, pero en
    memoria y sin volver a leer con BETO. Devuelve un resultado nuevo; la base cacheada no se modifica.
    """
    resueltos = (
        db.query(StagingEntidadNoResuelta.registro_origen_id, StagingEntidadNoResuelta.id_documento,
                 StagingEntidadNoResuelta.texto_original, StagingEntidadNoResuelta.estado_resolucion,
                 StagingEntidadNoResuelta.motivo)
        .filter(StagingEntidadNoResuelta.id_documento.in_(doc_ids), StagingEntidadNoResuelta.resuelto == True)  # noqa: E712
        .all()
    )
    if not resueltos:
        return base
    mapa: Dict[Tuple, Tuple[str, Optional[str]]] = {}
    for rid, id_doc, texto, estado, motivo in resueltos:
        if texto:
            val = (estado or "RESUELTO_HUMANO", motivo)
            if rid:
                mapa[(rid, texto)] = val
                mapa.setdefault((rid, texto[:250]), val)
            txt_norm = " ".join(texto.split())[:250]
            mapa.setdefault(("doc", id_doc, txt_norm), val)

    detalles, auto_c, audit_c, inc_c = [], 0, 0, 0
    for d in base.get("detalles", []):
        raw_t = d.get("raw_text") or ""
        txt_norm = " ".join(raw_t.split())[:250]
        r = (
            mapa.get((d.get("stg_id"), raw_t))
            or mapa.get((d.get("stg_id"), raw_t[:250]))
            or mapa.get(("doc", d.get("id_documento"), txt_norm))
        )
        if r:
            estado_res, motivo = r
            d = dict(d)
            descartado = estado_res == "DESCARTADO"
            estado = "INCONSISTENCIA" if descartado else "AUTOMATICO"
            d.update({
                "estado": estado, "categoria_particion": estado, "estado_resolucion": estado_res,
                "motivo": (motivo or "DESCARTADO") if descartado else "RESUELTO_HUMANO",
            })
            d["decision"] = {**(d.get("decision") or {}), "estado": estado, "motivo_codigo": d["motivo"],
                             "motivo_llano": ("Registro descartado formalmente en auditoría humana." if descartado
                                              else "Registro revisado y conciliado por auditor humano.")}
            d["en_calidad"] = descartado or bool(d.get("es_nuevo_catalogo") or d.get("alerta_abandono"))
        cat = d.get("categoria_particion")
        auto_c += cat == "AUTOMATICO"
        audit_c += cat == "REVISION"
        inc_c += cat == "INCONSISTENCIA"
        detalles.append(d)
    auto_pct, audit_pct, inc_pct = calcular_porcentajes_mayor_residuo(auto_c, audit_c, inc_c)
    return {**base, "detalles": detalles, "autoCount": auto_c, "auditCount": audit_c, "inconsistenciasCount": inc_c,
            "autoPct": auto_pct, "auditPct": audit_pct, "inconsistenciasPct": inc_pct}


def _reconstruir_evaluacion_desde_bd(db: Session, docs: List[DimOrigenDocumental]) -> Optional[Dict[str, Any]]:
    """Reconstruye el resumen de lectura de BETO desde staging_registros_crudos.payload_json tras un reinicio de la API."""
    doc_ids = sorted(d.id_documento for d in docs)
    if not doc_ids:
        return None
    id_lote = next((d.id_lote for d in docs if d.id_lote is not None), None)
    if id_lote is not None:
        tarea = tareas_dataops.ultima(id_lote, "LECTURA_BETO")
        if tarea and tarea.get("estado") == "EN_CURSO":
            return None

    registros = (
        db.query(StagingRegistroCrudo)
        .filter(
            StagingRegistroCrudo.id_documento.in_(doc_ids),
            StagingRegistroCrudo.es_ruido == False,
            StagingRegistroCrudo.payload_json.isnot(None),
        )
        .order_by(StagingRegistroCrudo.id)
        .all()
    )
    if not registros:
        return None

    doc_map = {d.id_documento: d for d in docs}
    rescate_academico = beto_integracion.activo("BETO_RESCATE_ACADEMICO")
    detalles: List[Dict[str, Any]] = []
    auto_count = audit_count = inc_count = total_entidades = suma_indices = 0

    for stg in registros:
        payload = stg.payload_json if isinstance(stg.payload_json, dict) else {}
        tuplas = payload.get("tuplas") or []
        if not tuplas:
            continue
        if bool(payload.get('rescate_academico')) != rescate_academico:
            return None
        if rescate_academico and payload.get('configuracion_beto') != beto_integracion.configuracion_modelo():
            return None
        orig_doc = doc_map.get(stg.id_documento)
        doc_fuente = (payload.get("tipo_fuente") or (orig_doc.tipo_fuente if orig_doc else "ACTA") or "ACTA").upper()
        doc_escala = payload.get("tipo_escala") or (orig_doc.tipo_escala if orig_doc else None)

        for t in tuplas:
            indice_num = int(t.get("indice_registro") or 0)
            suma_indices += indice_num
            motivo = t.get("motivo") or "APROBADO_AUTOMATICO"
            est_res = t.get("estado_resolucion") or stg.estado_resolucion or "APROBADO_AUTOMATICO"
            if est_res == "DESCARTADO" or motivo in ("CI_DUDOSA", "ESCALA_AMBIGUA", "INCONSISTENCIA"):
                cat = "INCONSISTENCIA"
                estado_reg = "INCONSISTENCIA"
                inc_count += 1
            elif est_res == "PENDIENTE" or motivo != "APROBADO_AUTOMATICO":
                cat = "REVISION"
                estado_reg = "AUDITORIA"
                audit_count += 1
            else:
                cat = "AUTOMATICO"
                estado_reg = "AUTOMATICO"
                auto_count += 1

            total_entidades += sum(
                1 for k in ("estudiante", "ci_enmascarado", "modulo", "nota_original", "monto_deuda", "concepto")
                if t.get(k) not in (None, "", "No detectado")
            )
            ci_masked = t.get("ci_enmascarado") or enmascarar_ci(t.get("ci_real"))
            raw_line = t.get("raw_line") or ""
            raw_pub = texto_sin_ci(raw_line, {t["ci_real"]}) if t.get("ci_real") else raw_line
            detalles.append({
                "id": t.get("id") or f"stg-{stg.id}-{t.get('line_number', 1)}",
                "stg_id": stg.id,
                "id_documento": stg.id_documento,
                "nombre_archivo": orig_doc.nombre_archivo if orig_doc else f"Archivo_{stg.id_documento}",
                "tipo_fuente": doc_fuente,
                "tipo_escala": doc_escala,
                "line_number": t.get("line_number", 1),
                "raw_text": raw_pub,
                "estado": estado_reg,
                "categoria_particion": cat,
                "estado_resolucion": est_res,
                "motivo": motivo,
                "indice_registro": indice_num,
                "estudiante": t.get("estudiante") or "No detectado",
                "ci": ci_masked,
                "ci_enmascarado": ci_masked,
                "modulo": t.get("modulo") or t.get("concepto") or "No detectado",
                "nota_original": t.get("nota_original"),
                "nota_normalizada": t.get("nota_normalizada"),
                "monto": f"Bs. {t['monto_deuda']}" if t.get("monto_deuda") is not None else None,
                "lectura": {"texto": raw_pub, "tokens": [], "entidades": []},
                "decision": {
                    "indice_mas_bajo": indice_num,
                    "estado": estado_reg,
                    "motivo_llano": t.get("motivo_llano") or "",
                    "motivo_codigo": motivo,
                },
            })

    total_tuplas = len(detalles)
    if total_tuplas == 0:
        return None
    indice_medio = round(suma_indices / total_tuplas, 1)
    auto_pct, audit_pct, inc_pct = calcular_porcentajes_mayor_residuo(auto_count, audit_count, inc_count)
    return {
        "totalDocumentos": len(docs),
        "totalTuplas": total_tuplas,
        "totalEntidades": total_entidades,
        "autoCount": auto_count,
        "auditCount": audit_count,
        "inconsistenciasCount": inc_count,
        "indiceMedio": indice_medio,
        "autoPct": auto_pct,
        "auditPct": audit_pct,
        "inconsistenciasPct": inc_pct,
        "detalles": detalles,
    }


def _evaluacion_lectura(db: Session, docs: List[DimOrigenDocumental]) -> Optional[Dict[str, Any]]:
    """Consulta pura: nunca ejecuta BETO, espera tareas ni registra cálculos en un GET."""
    doc_ids = sorted(d.id_documento for d in docs)
    if not doc_ids:
        return None
    clave = ("evaluacion_lectura", tuple(doc_ids), _huella_evaluacion(db, doc_ids))
    base = cache_consultas.consultar(clave)
    if base is None:
        base = cache_lectura.leer(clave)
        if base is None:
            base = _reconstruir_evaluacion_desde_bd(db, docs)
            if base is not None:
                cache_lectura.guardar(clave, base)
        if base is not None:
            cache_consultas.obtener(clave, TTL_EVALUACION_LECTURA_SEG, lambda: base)
    return _superponer_resoluciones(db, base, doc_ids) if base is not None else None


def _lote_consolidado_en_dw(db: Session, ids_docs: List[int]) -> bool:
    """
    True si el lote ya pasó por una consolidación al DW: hechos cargados, o una consolidación exitosa registrada.
    Lo segundo cubre las fuentes que no generan hechos (ADMISION carga estudiantes a dim_estudiante).
    """
    if not ids_docs:
        return False
    hay_hechos = any(db.query(modelo).filter(modelo.id_documento.in_(ids_docs)).first() is not None
                     for modelo in (FactRendimientoAcademico, FactSituacionFinanciera,
                                    FactEvaluacionDocente, FactRentabilidad, FactTechoConvenio, FactCostoPrograma))
    if hay_hechos:
        return True
    return db.query(LogPipelineIngesta.id).filter(
        LogPipelineIngesta.id_documento.in_(ids_docs),
        LogPipelineIngesta.etapa == "DW_CONSOLIDACION",
        LogPipelineIngesta.nivel == "SUCCESS",
    ).first() is not None


def _estado_flujo_lote(db: Session, ids_docs: List[int], pendientes_revision: int) -> str:
    """
    Fuente única del ciclo de vida del lote: 'CONSOLIDADO' cuando ya hay hechos en el DW y no quedan
    casos por revisar (entidades sin resolver + hechos del DW marcados en revisión); en cualquier otro caso
    'EN_CURSO' (la bandeja ④ sigue consolidando casos sueltos).
    """
    pkg = sys.modules.get("routers.dataops") or sys.modules.get("backend.routers.dataops")
    contar_fn = getattr(pkg, "contar_hechos_en_revision", contar_hechos_en_revision) if pkg else contar_hechos_en_revision
    consolidado_fn = getattr(pkg, "_lote_consolidado_en_dw", _lote_consolidado_en_dw) if pkg else _lote_consolidado_en_dw
    if ids_docs and pendientes_revision == 0 and contar_fn(db, ids_docs) == 0 and consolidado_fn(db, ids_docs):
        return "CONSOLIDADO"
    return "EN_CURSO"


def _asegurar_lote_editable(db: Session, id_lote: Optional[int]) -> None:
    """409 si el lote ya está CONSOLIDADO (flujo cerrado, solo lectura)."""
    if not id_lote:
        return
    docs = db.query(DimOrigenDocumental).filter(DimOrigenDocumental.id_lote == int(id_lote)).all()
    ids_docs = [d.id_documento for d in docs]
    if not ids_docs:
        return
    q_pend = (
        db.query(func.count(StagingEntidadNoResuelta.id_staging))  # no .count(): su subconsulta pide id_homonimo (migración 016)
        .filter(StagingEntidadNoResuelta.id_documento.in_(ids_docs), StagingEntidadNoResuelta.resuelto == False)
    )
    pendientes = q_pend.scalar() if hasattr(q_pend, "scalar") else q_pend.count()
    if _estado_flujo_lote(db, ids_docs, pendientes) == "CONSOLIDADO":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"mensaje": "El lote ya fue consolidado y está en modo solo lectura.", "estado_flujo": "CONSOLIDADO"},
        )
