"""Consultas de revisión sobre resultados guardados, sin inferencia ni escrituras."""
import hashlib
import json
import math
import re
from datetime import datetime

from fastapi import HTTPException
from models.dim_origen import DimOrigenDocumental
from models.staging_entidad import StagingEntidadNoResuelta
from routers.dataops._comun import categoria_ruteo
from services.bandeja_grupos import (
    MOTIVOS_CATALOGO,
    MOTIVOS_INFORMATIVOS,
    banda_discordancia,
    clave_grupo,
    es_fila_vacia_sin_confianza,
    explicacion_motivo,
    grupos_pendientes,
    ids_del_grupo,
)
from services.dataops_evaluation_service import enmascarar_ci, texto_sin_ci, strip_accents, cis_en_entidades, NON_PERSON_WORDS
from services.dataops_privacy import EMAIL as _EMAIL_RE, cis_de_entidades, enmascarar_numeros, entidad_publica, proteger_cadenas, texto_publico, texto_sin_personales
from services.revision_formularios import campos_para_caso, construir_motivo_detalle, construir_motivo_partes
from services.revision_acciones_descriptor import construir_acciones
from services.revision_hechos import items_hechos_en_revision
from services.sugerencia_hitl import nombre_extraido, es_sugerencia_un_clic, similitud_nombre_completo

MOTIVOS = {
    'CI_DUDOSA': 'Cédula dudosa', 'CI_ILEGIBLE': 'Cédula ilegible',
    'CI_NOMBRE_DISCORDANTE': 'La cédula coincide pero el nombre es distinto',
    'BAJA_CONFIANZA_IA': 'Lectura con baja confianza', 'BAJA_CONFIANZA': 'Lectura con baja confianza',
    'SIN_LECTURA': 'Fila sin datos legibles',
    'HOMONIMIA': 'Posible homonimia: nombre parecido a otra persona',
    'FECHA_INSCRIPCION_INVALIDA': 'Fecha de inscripción no válida',
    'POS_NO_EN_DIM_MODULO': 'Programa sin coincidencia en el catálogo',
    'HECHO_EN_REVISION': 'Hecho cargado que necesita revisión',
    'REVISION_GENERAL': 'Revisión general', 'NOTA_FUERA_ESCALA': 'Nota fuera de escala',
    'NOTA_FUERA_DE_RANGO': 'Nota fuera de rango',
    'PUNTUACION_FUERA_DE_ESCALA': 'Puntuación fuera de escala',
    'VALOR_FUERA_DE_CATALOGO': 'Valor fuera de catálogo',
    'RESPUESTA_EN_COLUMNA_EQUIVOCADA': 'Respuesta en columna equivocada',
    'CONFLICTO_FUENTES': 'Conflicto entre fuentes',
    'ENTIDAD_NUEVA': 'Entidad nueva', 'ESCALA_AMBIGUA': 'Escala no declarada',
    'DESACUERDO_REGLA_BETO': 'Las reglas y BETO no coinciden en la persona',
    # ADW-L8 (DA7): filas sin estudiante. Las tres primeras se descartan con motivo; la última va a la bandeja.
    'CATALOGO_PROGRAMA_NO_ALUMNO': 'Fila de catálogo de programas (no es un alumno)',
    'CATALOGO_PROGRAMA_NO_PAGO': 'Fila de catálogo de programas (no es un pago)',
    'DOCENTE_NO_ESTUDIANTE': 'Fila de docente (no es un estudiante)',
    'FILA_SIN_IDENTIDAD': 'Fila sin identidad reconocible: revisar si hay un pago o un estado que conservar',
    'LINEA_SIN_IDENTIDAD': 'Línea sin identidad reconocible',
    **MOTIVOS_CATALOGO,
}


def motivo_publico(motivo):
    return MOTIVOS.get(motivo, (motivo or 'Revisión general').replace('_', ' ').capitalize())


def token_grupo(clave):
    return 'grupo-' + hashlib.sha256(clave.encode('utf-8')).hexdigest()


def documentos(db, id_lote=None, doc_id=None):
    q = db.query(DimOrigenDocumental)
    if id_lote is not None:
        if not str(id_lote).isdigit():
            raise HTTPException(404, 'El lote no existe.')
        q = q.filter(DimOrigenDocumental.id_lote == int(id_lote))
    if doc_id is not None:
        q = q.filter(DimOrigenDocumental.id_documento == doc_id)
    docs = q.all()
    if (id_lote is not None or doc_id is not None) and not docs:
        raise HTTPException(404, 'El lote o archivo no existe en esta selección.')
    return docs


def presupuesto_manual(doc, texto):
    fuente = (doc.tipo_fuente or '').upper() if doc else ''
    rotulo = re.search(r'(?:^|[|;\n])\s*presupuesto[^:|;\n]{0,45}(?=[:|;\n]|$)', strip_accents(texto or '').lower())
    return fuente in ('PRESUPUESTO', 'RENTABILIDAD', 'COSTO_PROGRAMA', 'TECHO_CONVENIO', 'EGRESOS', 'TECHOS') or bool(rotulo)


def datos_payload(ent):
    p = ent.payload_json or {}
    if isinstance(p, str):
        try:
            p = json.loads(p)
        except (TypeError, ValueError):
            p = {}
    return p if isinstance(p, dict) else {}


def proteger_ci(valor, cis=()):
    if isinstance(valor, dict):
        return {k: proteger_ci(v, cis) for k, v in valor.items() if k not in ('ci_real', 'ci_temporal')}
    if isinstance(valor, list):
        return [proteger_ci(v, cis) for v in valor[:50]]
    if isinstance(valor, str):
        valor = texto_sin_ci(valor, cis)
        return re.sub(r'\b(CI|C[ÉE]DULA(?: DE IDENTIDAD)?)\s*[:=#-]\s*(\d[\d .-]*(?:\s+[A-Z]{2})?)',
                      lambda m: m[1] + ': ' + enmascarar_ci(m[2]), valor, flags=re.I)[:4000]
    return valor


def _entidades_publicas(entidades, cis=()):
    """Entidades del caso sin datos personales (F14B-S1): personas en ••••, CI y celular enmascarados, correo oculto."""
    if not isinstance(entidades, list):
        return []
    return [entidad_publica(e, cis) for e in entidades[:50] if isinstance(e, dict)]


def _beto_ent_publica(b, cis=()):
    """Entidad guardada por BETO (`beto_ents`): personas en ••••, CI y celular enmascarados, correo oculto."""
    tipo = str(b.get('tipo', '')).upper()
    if tipo in ('ESTUDIANTE', 'DOCENTE', 'PER_ESTUDIANTE', 'PER_DOCENTE', 'PERSONA', 'PER', 'ASESOR'):
        texto = '••••'
    elif 'CORREO' in tipo or 'EMAIL' in tipo:
        texto = '••••@••••'
    elif tipo in ('CI', 'DOCUMENTO', 'DOCUMENTO / CI', 'NIT', 'CELULAR', 'TELEFONO') and isinstance(b.get('texto'), str):
        texto = enmascarar_numeros(texto_sin_personales(b['texto'], cis))
    else:
        texto = texto_sin_personales(b.get('texto'), cis)
    return {**proteger_cadenas({k: v for k, v in b.items() if k != 'texto'}, cis), 'texto': texto}


def _candidatos_homonimia_rapidfuzz(db, nombre, limit=5):
    """Poblado bajo demanda vía RapidFuzz (DF-L2 h) cuando BETO_SUGERENCIA_HITL=False."""
    if not db or not nombre:
        return []
    try:
        from rapidfuzz import fuzz
        from models.dim_estudiante import DimEstudiante
        objetivo = strip_accents(str(nombre)).lower().strip()
        if not objetivo:
            return []
        estudiantes = db.query(
            DimEstudiante.id_estudiante,
            DimEstudiante.nombre_completo,
            DimEstudiante.ci,
            DimEstudiante.programa_origen,
        ).filter(DimEstudiante.deprecado == False).limit(2000).all()  # noqa: E712
        scored = []
        for est_id, nom_est, ci_est, prog_est in estudiantes:
            if not nom_est:
                continue
            sim = float(fuzz.token_sort_ratio(objetivo, strip_accents(nom_est).lower().strip()))
            if sim >= 60.0:
                scored.append((sim, est_id, ci_est, prog_est))
        scored.sort(key=lambda x: x[0], reverse=True)
        return [
            {
                'id_estudiante': est_id,
                'nombre': '••••',
                'ci_enmascarada': enmascarar_ci(ci_est) if ci_est else 'Sin CI',
                'programa': prog_est or 'Sin programa',
                'similitud': round(sim, 1),
                'probabilidad_beto': None,
            }
            for sim, est_id, ci_est, prog_est in scored[:limit]
        ]
    except Exception:
        return []


def _extraer_campos_raw(raw: str) -> dict:
    """Extrae programa, módulo, docente y código POS desde el texto plano estructurado (R4)."""
    if not raw:
        return {}
    out = {}
    for seg in str(raw).split('|'):
        if ':' not in seg:
            continue
        k, v = seg.split(':', 1)
        kl = strip_accents(k).strip().lower()
        val = v.strip()
        if not val or val in ('.', '-', '••••'):
            continue
        if kl in ('programa', 'pos', 'codigo pos', 'codigo_pos') and 'programa' not in out:
            out['programa'] = val
            if re.match(r'^[A-Z]{2,5}[-_ ]?\d+', val, re.I):
                out['codigo_pos'] = val
        elif kl in ('modulo', 'nro modulo', 'numero_modulo', 'num modulo') and 'modulo' not in out:
            if val.isdigit():
                out['numero_modulo'] = int(val)
                out['modulo'] = f'Módulo {val}'
            else:
                out['modulo'] = val
        elif kl in ('docente', 'profesor', 'facilitador') and 'docente' not in out:
            out['docente'] = val
    return out


def caso_guardado(ent, doc, db=None, rol_usuario=None):
    p = datos_payload(ent)
    raw = p.get('raw_line') or ent.texto_original or ''
    nombre = p.get('estudiante') or nombre_extraido(ent.texto_original, p.get('raw_line'))
    palabras = set(re.findall(r'[a-z]+', strip_accents(nombre or '').lower()))
    if '@' in (nombre or '') or '|' in (nombre or '') or palabras.intersection(NON_PERSON_WORDS):
        nombre = None
    ci = ent.ci_temporal or p.get('ci_real') or p.get('ci')
    # F14B-S1: cédulas conocidas del caso; se enmascaran donde aparezcan (rotuladas o no) en todo texto que salga.
    entidades_crudas = p.get('entities') or p.get('entidades') or []
    cis_caso = cis_de_entidades(entidades_crudas) | ({str(ci).strip()} if ci and not str(ci).upper().startswith('TEMP-') else set())
    cis_caso |= {c.split()[0] for c in cis_caso if c.split()}
    score = float(ent.score_fuzzy) if ent.score_fuzzy is not None else None
    manual = presupuesto_manual(doc, raw) or presupuesto_manual(doc, ent.texto_original)
    tf_upper = (doc.tipo_fuente or '').upper() if doc else ''
    area = p.get('area') or (
        'evaluacion_docente' if tf_upper in ('ENCUESTA', 'EVALUACION_DOCENTE', 'EVALUACION')
        else 'financiera' if tf_upper == 'COBRANZA'
        else 'comercial' if tf_upper == 'ADMISION'
        else 'academica'
    )
    motivo = ent.motivo or 'REVISION_GENERAL'
    tiene_datos_legibles = bool(raw and (':' in str(raw) or '|' in str(raw)) and len(str(raw).strip()) >= 8)
    if motivo in ('BAJA_CONFIANZA', 'BAJA_CONFIANZA_IA') and (ent.nivel_confianza is None or float(ent.nivel_confianza) <= 0.0):
        motivo = 'SIN_LECTURA'
    cat_ruteo = categoria_ruteo(doc.tipo_fuente if doc else None, p.get('categoria'))
    campos_corr = campos_para_caso(cat_ruteo, motivo)
    datos_motivo = {
        'ci': ci,
        'programa': p.get('programa') or p.get('modulo'),
        'codigo_pos': p.get('codigo_pos') or p.get('programa'),
        'confianza': ent.nivel_confianza,
        'tiene_datos_legibles': tiene_datos_legibles,
        'nombre': '••••' if nombre else None,
        'sugerencia': (
            str(ent.mejor_candidato).strip()
            if ent.mejor_candidato and re.fullmatch(r'(?:Estudiante|Docente|Persona|Asesor)?\s*•+\d*', str(ent.mejor_candidato).strip(), re.I)
            else ('••••' if ent.mejor_candidato else None)
        ),
        'fecha': p.get('fecha_inscripcion') or p.get('fecha'),
        'institucion': p.get('institucion'),
        'por_que_detuvo': p.get('motivo_llano'),
    }
    motivo_det = construir_motivo_detalle(cat_ruteo, motivo, datos_motivo)
    # F14B-S5: el motivo en trozos; cada nombre lleva su marcador (nombre_a, nombre_b) para revelarse por separado.
    motivo_partes = [
        {**t, 'texto': texto_sin_personales(t['texto'], cis_caso)} if 'texto' in t else t
        for t in (construir_motivo_partes(cat_ruteo, motivo, datos_motivo) or [])
    ] or None
    correo_detectado = None
    if raw:
        m_email = _EMAIL_RE.search(str(raw))
        if m_email:
            correo_detectado = m_email.group(0)
    raw_protegido = texto_sin_personales(raw, cis_caso) if raw else None
    extra_raw = _extraer_campos_raw(raw)
    programa_val = p.get('programa') or extra_raw.get('programa')
    modulo_val = p.get('modulo') or extra_raw.get('modulo')
    num_mod_val = p.get('numero_modulo') if p.get('numero_modulo') is not None else extra_raw.get('numero_modulo')
    codigo_pos_val = p.get('codigo_pos') or extra_raw.get('codigo_pos')
    docente_present = bool(p.get('docente') or extra_raw.get('docente'))
    por_que = (
        'Fila de presupuesto: verifica su clasificación antes de aprobar.' if manual
        else ('La fila no tiene datos legibles (sin lectura de BETO).' if (motivo == 'SIN_LECTURA' and not tiene_datos_legibles)
              else ('Lectura 0 de BETO con campos parciales detectados; completa los datos faltantes o descarta.' if motivo == 'SIN_LECTURA'
                    else texto_sin_personales(p.get('motivo_llano') or motivo_det or '', cis_caso)))
    )
    publico = {
        'id': ent.id_staging, 'db_id': ent.id_staging, 'id_documento': ent.id_documento,
        'tipo_entidad': ent.tipo_entidad, 'tipo_fuente': doc.tipo_fuente if doc else None,
        'archivo_origen': doc.nombre_archivo if doc else None, 'motivo': motivo, 'motivo_label': motivo_publico(motivo),
        'motivo_detalle': texto_sin_personales(motivo_det, cis_caso) if motivo_det else motivo_det, 'motivo_partes': motivo_partes,
        'campos_correccion': campos_corr,
        'estudiante': '••••' if nombre else None, 'nombre_extraido': '••••' if nombre else None,
        'tiene_nombre': bool(nombre),
        'correo_enmascarado': '••••@••••' if correo_detectado else None,
        'tiene_correo': bool(correo_detectado),
        'sugerencia': '••••' if ent.mejor_candidato else None,
        'ci': enmascarar_ci(ci) if ci else None, 'ci_enmascarado': enmascarar_ci(ci) if ci else None,
        'que_vio': raw_protegido, 'contexto_raw': raw_protegido,
        'beto_ents': [_beto_ent_publica(b, cis_caso) for b in (p.get('beto_ents') or []) if isinstance(b, dict)],
        'por_que_detuvo': por_que,
        'indice_registro': score, 'similitud': score,
        'ner_confidence': float(ent.nivel_confianza) if ent.nivel_confianza is not None else None,
        'modulo_detectado': modulo_val, 'nota_final': p.get('nota_normalizada'),
        'programa': programa_val, 'numero_modulo': num_mod_val,
        'codigo_pos': codigo_pos_val, 'docente': '••••' if docente_present else None,
        'fecha_inscripcion': p.get('fecha_inscripcion') or p.get('fecha'),
        'categoria_financiera': p.get('categoria_financiera'),
        'institucion': p.get('institucion'), 'clave_convenio': p.get('clave_convenio'),
        'monto_convenio': p.get('monto_convenio'),
        'monto_deuda': p.get('monto_deuda'), 'cuotas_impagas': p.get('cuotas_impagas'),
        'mes': p.get('mes'), 'gestion': p.get('gestion'), 'area': area, 'categoria_ruteo': cat_ruteo,
        'en_calidad': bool(p.get('en_calidad')), 'manual_presupuesto': manual,
        'prioridad': p.get('prioridad') or ('MEDIA' if (ent.nivel_confianza is not None and float(ent.nivel_confianza) >= 0.60) else 'ALTA'),
        'patron_codigo': banda_discordancia(score)[0] if motivo == 'CI_NOMBRE_DISCORDANTE' else None,
        'patron_label': banda_discordancia(score)[1] if motivo == 'CI_NOMBRE_DISCORDANTE' else None,
        'regla_relacion': p.get('regla_relacion'),
        'valor_relacion': p.get('valor_relacion'),
        'detalle_relacion': p.get('detalle_relacion'),
        'estado_resolucion': ent.estado_resolucion or 'PENDIENTE',
        'locked': bool(ent.lock_usuario_id and ent.lock_expira and ent.lock_expira > datetime.utcnow()),
        'un_clic': not manual and es_sugerencia_un_clic(nombre, ent.mejor_candidato),
        'similitud_nombre_completo': similitud_nombre_completo(nombre, ent.mejor_candidato),
        'cuando': ent.resuelto_en.isoformat() if ent.resuelto_en else None,
        'entidades': _entidades_publicas(entidades_crudas, cis_caso),
        'explicacion': explicacion_motivo(
            motivo,
            raw_protegido,
            score_fuzzy=score,
            nivel_confianza=float(ent.nivel_confianza) if ent.nivel_confianza is not None else None,
            payload=p,
        ),
    }
    candidatos = []
    if p.get('sugerencias'):   # opción 3: candidatos ordenados por score combinado (campo opcional; solo orden, nunca una acción)
        candidatos = [
            {**s, 'nombre': '••••'} if isinstance(s, dict) and s.get('nombre') else s
            for s in p['sugerencias']
        ]
        publico['sugerencias_beto'] = candidatos
    elif motivo == 'HOMONIMIA' and db is not None:
        candidatos = _candidatos_homonimia_rapidfuzz(db, nombre or ent.mejor_candidato)
    publico['candidatos'] = candidatos
    publico['acciones'] = construir_acciones(motivo, cat_ruteo, publico, rol_usuario=rol_usuario, candidatos=candidatos)
    return proteger_ci(publico, cis_en_entidades(publico['entidades'], str(ci) if ci else None) | cis_caso)


def iterar_casos(db, docs, resueltos=False, rol_usuario=None):
    ids = [d.id_documento for d in docs]
    mapa = {d.id_documento: d for d in docs}
    q = db.query(StagingEntidadNoResuelta).filter(
        StagingEntidadNoResuelta.resuelto == resueltos,
        StagingEntidadNoResuelta.id_documento.in_(ids)).order_by(StagingEntidadNoResuelta.id_staging)
    # El recorrido usa bloques acotados, sin modelos NLP.
    for ent in q.yield_per(200):
        if not resueltos:
            if (ent.motivo or '').upper() in MOTIVOS_INFORMATIVOS:
                continue
            if es_fila_vacia_sin_confianza(ent.texto_original, ent.nivel_confianza):
                continue
        yield caso_guardado(ent, mapa.get(ent.id_documento), db=db, rol_usuario=rol_usuario), clave_grupo(
            ent.motivo, ent.texto_original, score_fuzzy=ent.score_fuzzy, id_documento=ent.id_documento
        )
    if not resueltos:
        offset = 0
        while True:
            bloque = items_hechos_en_revision(db, ids, offset=offset, limit=200)
            for caso in bloque:
                caso['motivo_label'] = motivo_publico(caso.get('motivo'))
                caso['acciones'] = construir_acciones(
                    caso.get('motivo'),
                    caso.get('categoria_ruteo') or 'academico',
                    caso,
                    rol_usuario=rol_usuario,
                )
                yield proteger_ci(caso), None
            if len(bloque) < 200:
                break
            offset += len(bloque)


_PRIO_RANK = {'ALTA': 0, 'MEDIA': 1, 'BAJA': 2}


def coincide(caso, search='', area=None, motivo=None, estado=None, prioridad=None, patron=None):
    if area and area not in ('TODAS', 'ALL') and caso.get('area') != area and not (area == 'calidad' and caso.get('en_calidad')):
        return False
    if motivo and motivo not in ('ALL', 'TODOS') and caso.get('motivo') != motivo:
        return False
    if estado and estado not in ('ALL', 'TODOS') and caso.get('estado_resolucion') != estado:
        return False
    if prioridad and prioridad not in ('TODAS', 'ALL') and (caso.get('prioridad') or '').upper() != prioridad.upper():
        return False
    if patron and patron not in ('TODOS', 'ALL'):
        if caso.get('motivo') != 'CI_NOMBRE_DISCORDANTE' or caso.get('patron_codigo') != patron:
            return False
    texto = ' '.join(str(caso.get(k) or '') for k in ('estudiante', 'sugerencia', 'modulo_detectado', 'archivo_origen', 'que_vio', 'motivo', 'motivo_label'))
    return not search or strip_accents(search).lower() in strip_accents(texto).lower()


def consultar(db, docs, page=1, page_size=20, search='', area=None, motivo=None, estado=None, vista='PENDIENTES', grupo=None, rol_usuario=None, prioridad=None, patron=None):
    coincidentes, un_clic = [], 0
    ids_grupo = set(str(i) for i in ids_del_grupo(db, clave_interna(db, grupo, [d.id_documento for d in docs]), [d.id_documento for d in docs])) if grupo else None
    for caso, clave in iterar_casos(db, docs, vista == 'RESUELTOS', rol_usuario=rol_usuario):
        if ids_grupo is not None and str(caso['id']) not in ids_grupo:
            continue
        if not coincide(caso, search, area, motivo, estado, prioridad=prioridad, patron=patron):
            continue
        coincidentes.append(caso)
        un_clic += bool(caso.get('un_clic'))
    if vista != 'RESUELTOS':
        coincidentes.sort(key=lambda c: (_PRIO_RANK.get(str(c.get('prioridad') or '').upper(), 3), str(c.get('id'))))
    total = len(coincidentes)
    seleccion = coincidentes[(page - 1) * page_size:page * page_size]
    pag = {'page': page, 'page_size': page_size, 'total_items': total, 'total_pages': max(1, math.ceil(total / page_size))}
    return {'status': 'success', 'total': total, 'pendientes': total if vista != 'RESUELTOS' else None,
            'un_clic_total': un_clic, 'pagination': pag, 'data': seleccion, 'items': seleccion,
            'resolved_history': seleccion if vista == 'RESUELTOS' else []}


_AREA_HECHO = {'academico': 'académico', 'financiero': 'financiero', 'evaluacion': 'evaluación docente'}


def _origen_grupo(db, g, mapa_docs):
    """Archivo (y área, si es un hecho) de donde salen los casos de un grupo; solo para el rótulo, no agrupa ni cuenta."""
    ids_doc = []
    area = None
    if g.get('motivo') == 'HECHO_EN_REVISION':
        trozos = str(g.get('valor') or '').split('|')
        m = re.match(r'doc(\d+)$', trozos[1]) if len(trozos) > 1 else None
        if m:
            ids_doc = [int(m.group(1))]
            area = _AREA_HECHO.get(trozos[0])
            falta = next((t[6:] for t in trozos if t.startswith('falta:')), '')
            estados = [t for t in trozos[2:] if not t.startswith(('falta:', 'estado:', 'mod'))]
            detalle = []
            if falta and falta != 'ninguno':
                detalle.append('faltan ' + falta.replace(',', ', '))
            if estados:
                detalle.append(' / '.join(estados))
            if any(t.startswith('estado:') and t != 'estado:OK' for t in trozos):
                detalle.append('estado fuera de catálogo')
            area = ' · '.join([a for a in [area] + detalle if a])
    else:
        ids_stg = [i for i in (g.get('ids') or []) if isinstance(i, int)]
        if ids_stg:
            ids_doc = [r[0] for r in db.query(StagingEntidadNoResuelta.id_documento).filter(
                StagingEntidadNoResuelta.id_staging.in_(ids_stg)).distinct()]
    nombres = sorted({re.sub(r'\.[A-Za-z0-9]{2,5}$', '', mapa_docs[i].nombre_archivo or '') for i in ids_doc if i in mapa_docs} - {''})
    archivo = None
    if 0 < len(nombres) <= 2:
        archivo = ' y '.join(nombres)
    elif nombres:
        archivo = f'{len(nombres)} archivos'
    return archivo, area


def _titulo_grupo(titulo, archivo, area, patron=None):
    partes = [p for p in (archivo, patron or area) if p]
    return f"{titulo} · {' · '.join(partes)}" if partes else titulo


def grupos_publicos(db, docs, page=1, search=''):
    ids = [d.id_documento for d in docs]
    mapa_docs = {d.id_documento: d for d in docs}
    # La clave de agrupación interna puede contener una cédula. Solo sale su hash, nunca la clave original.
    base = grupos_pendientes(db, ids, limite=10**9)
    grupos = []
    for g in base['grupos']:
        archivo, area = _origen_grupo(db, g, mapa_docs)
        if not archivo and g.get('id_documento') in mapa_docs:
            archivo = re.sub(r'\.[A-Za-z0-9]{2,5}$', '', mapa_docs[g['id_documento']].nombre_archivo or '') or None
        patron_txt = g.get('patron')
        titulo = _titulo_grupo(motivo_publico(g.get('motivo')), archivo, area, patron=patron_txt)
        ejemplo = proteger_ci(texto_sin_personales(g.get('ejemplo') or ''))
        if search and strip_accents(search).lower() not in strip_accents(titulo + ' ' + ejemplo).lower():
            continue
        accion = g.get('accion_grupo') or 'MANUAL'
        if accion == 'MAPEAR_ESTADO' and '|falta:ninguno|' not in g['clave']:
            accion = 'MANUAL'
        clave_hash = token_grupo(g['clave'])
        item = {
            'clave': clave_hash,
            'hash_corto': clave_hash.replace('grupo-', '')[:6],
            'motivo': g['motivo'],
            'titulo': titulo,
            'etiqueta_legible': titulo,
            'archivo_origen': archivo,
            'ejemplo': ejemplo,
            # F14B-S5: el caso del ejemplo; con su id el ejemplo se revela por el endpoint auditado (solo grupos de staging).
            'id_ejemplo': next((i for i in (g.get('ids') or []) if isinstance(i, int)), None) if g.get('motivo') != 'HECHO_EN_REVISION' else None,
            'n': g['n'],
            'accion_grupo': accion,
            'explicacion': proteger_ci(g.get('explicacion') or explicacion_motivo(g.get('motivo'), ejemplo)),
        }
        if patron_txt:
            item['patron'] = patron_txt
        if g.get('patron_codigo'):
            item['patron_codigo'] = g['patron_codigo']
        grupos.append(item)
    reglas = [
        {**r, 'etiqueta': motivo_publico(r['motivo'])}
        for r in base.get('reglas_resumen', [])
    ]
    return {
        'total_casos': sum(g['n'] for g in grupos),
        'total_grupos': len(grupos),
        'doc_ids': ids,
        'grupos': grupos[(page - 1) * 5:page * 5],
        'patrones': base.get('patrones', []),
        'reglas_resumen': reglas,
        'descartadas_vacias': base.get('descartadas_vacias', 0),
        'pagination': {'page': page, 'page_size': 5, 'total_items': len(grupos), 'total_pages': max(1, math.ceil(len(grupos) / 5))},
    }


def clave_interna(db, clave, ids):
    if not clave.startswith('grupo-'):
        return clave
    for g in grupos_pendientes(db, ids, limite=10**9)['grupos']:
        if token_grupo(g['clave']) == clave:
            return g['clave']
    raise HTTPException(409, 'El grupo cambió o ya fue resuelto. Actualiza la bandeja.')
