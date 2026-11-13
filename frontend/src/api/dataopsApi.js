import client from './client';
import { queryClient, DATAOPS_QUERY_KEY } from './queryClient';
import { UMBRAL_INDICE_REGISTRO_DEC } from '../constants/dataopsConfig';

const BASE_URL = '/api/v1/dataops';
// La primera evaluación de un lote de varios libros completos tarda minutos (igual que el gateway: 900 s)
const LECTURA_LOTE_TIMEOUT_MS = 900000;

// ─── Mecanismo de Caché en Memoria y Deduplicación Concurrente ───
const apiCache = new Map();
const inFlightRequests = new Map();
const DEFAULT_CACHE_TTL = 45_000; // 45 segundos

// ─── Mutaciones en vuelo: las lecturas esperan su commit y la caché se invalida también AL TERMINAR ───
const mutacionesEnVuelo = new Set();
const esperarMutaciones = () => (mutacionesEnVuelo.size ? Promise.allSettled([...mutacionesEnVuelo]) : undefined);

/** Ejecuta una mutación de la bandeja: invalida antes y después, y bloquea lecturas hasta que termine. */
const mutar = async (fn) => {
  invalidateDataopsCache();
  const promesa = fn();
  mutacionesEnVuelo.add(promesa);
  try {
    return await promesa;
  } finally {
    mutacionesEnVuelo.delete(promesa);
    invalidateDataopsCache();
  }
};

/**
 * Envoltorio para peticiones GET con caché en memoria y deduplicación en vuelo
 */
const cachedGet = async (key, fetcher, ttl = DEFAULT_CACHE_TTL, forceRefresh = false) => {
  await esperarMutaciones(); // una lectura nunca se adelanta a una mutación en vuelo (p. ej. aprobación diferida al salir de la vista)
  const now = Date.now();
  if (!forceRefresh && apiCache.has(key)) {
    const entry = apiCache.get(key);
    if (now < entry.expiry) {
      return entry.data;
    }
    apiCache.delete(key);
  }

  if (inFlightRequests.has(key)) {
    return inFlightRequests.get(key);
  }

  const promise = (async () => {
    try {
      const data = await fetcher();
      apiCache.set(key, { data, expiry: Date.now() + ttl });
      return data;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
};

export const invalidateDataopsCache = (keyPrefix = null) => {
  if (!keyPrefix) {
    apiCache.clear();
    // Marca como obsoletas las queries del flujo (contexto de lote, bandeja, lectura BETO) sin refetch inmediato:
    // se recargan al remontar el paso o con refetch() explícito, nunca antes de que termine la mutación.
    queryClient.invalidateQueries({ queryKey: DATAOPS_QUERY_KEY, refetchType: 'none' });
  } else {
    for (const k of apiCache.keys()) {
      if (k.startsWith(keyPrefix)) {
        apiCache.delete(k);
      }
    }
  }
};

export const dataopsApi = {
  getIntegridad: async (id, page = 1) => (await client.get(`${BASE_URL}/lote/${id}/integridad`, { params: { page } })).data,
  invalidateCache: invalidateDataopsCache,

  getBatchHistory: async (page = 1) => (await client.get(`${BASE_URL}/historial-lotes`, { params: { page, page_size: 5 } })).data,
  retryBatchReading: async (id) => mutar(async () => (await client.post(`${BASE_URL}/lote/${id}/reintentar-lectura`)).data),
  startBatchReading: async (id) => mutar(async () => (await client.post(`${BASE_URL}/lote/${id}/iniciar-lectura`)).data),
  deleteFailedBatch: async (id) => mutar(async () => (await client.delete(`${BASE_URL}/lote/${id}/fallido`)).data),
  reiniciarLote: async (id) => mutar(async () => (await client.delete(`${BASE_URL}/lote/${id}`)).data),
  // Modelo BETO reentrenable (F15-6): sin caché; el estado cambia mientras se entrena.
  getBetoModeloEstado: async () => (await client.get(`${BASE_URL}/beto/modelo/estado`)).data,
  getBetoModeloVersiones: async () => (await client.get(`${BASE_URL}/beto/modelo/versiones`)).data,
  getBetoModeloMetricas: async (version) => (await client.get(`${BASE_URL}/beto/modelo/metricas`, { params: version ? { version } : {} })).data,
  entrenarBetoModelo: async () => (await client.post(`${BASE_URL}/beto/modelo/entrenar`)).data,
  cancelarEntrenamientoBeto: async (idTarea) => (await client.post(`${BASE_URL}/beto/modelo/entrenamiento/${idTarea}/cancelar`)).data,
  activarBetoModelo: async (version) => (await client.post(`${BASE_URL}/beto/modelo/activar`, { version }, { timeout: 30000 })).data,
  cancelarTarea: async (tareaId) => mutar(async () => (await client.post(`${BASE_URL}/tareas/${tareaId}/cancelar`)).data),

  /**
   * Obtiene la lista de fuentes documentales y métricas KPI de ingesta (con caché en memoria)
   */
  getSources: async (forceRefresh = false) => {
    return cachedGet('sources', async () => {
      try {
        const res = await client.get(`${BASE_URL}/sources`);
        return res.data;
      } catch (err) {
        console.warn('Backend dataops/sources no disponible:', err.message);
        return {
          status: 'success',
          total: 0,
          kpis: {
            total_fuentes: 0,
            registros_detectados: 0,
            archivos_advertencias: 0,
            ultima_sincronizacion: 'Sin sincronización previa'
          },
          data: []
        };
      }
    }, 30_000, forceRefresh);
  },

  /**
   * Obtiene el detalle de una fuente específica
   */
  getSourceDetail: async (id) => {
    const res = await client.get(`${BASE_URL}/sources/${id}`);
    return res.data;
  },

  /**
   * Elimina una fuente documental individual por su ID
   */
  deleteSource: async (id) => {
    invalidateDataopsCache();
    const res = await client.delete(`${BASE_URL}/sources/${id}`);
    return res.data;
  },

  /**
   * Elimina un conjunto de fuentes documentales por sus IDs
   */
  deleteBatch: async (ids) => {
    invalidateDataopsCache();
    const res = await client.post(`${BASE_URL}/sources/delete-batch`, { ids });
    return res.data;
  },

  /**
   * Limpia todas las fuentes procesadas
   */
  clearCompleted: async () => {
    invalidateDataopsCache();
    const res = await client.delete(`${BASE_URL}/sources/clear-completed`);
    return res.data;
  },

  /**
   * Purga completamente todos los lotes de staging, archivos y registros trancados
   */
  purgeStagingCache: async () => {
    invalidateDataopsCache();
    try {
      const res = await client.post(`${BASE_URL}/purge-staging-cache`);
      return res.data;
    } catch (err) {
      const res = await client.delete(`${BASE_URL}/sources/clear-completed`);
      return res.data;
    }
  },

  /**
   * Sube un nuevo archivo fuente individual con tracking de progreso
   */
  uploadFile: async (file, sourceType = 'ACTA', tipoEscala = null, onProgress = null) => {
    invalidateDataopsCache();
    const formData = new FormData();
    formData.append('file', file);
    if (sourceType) formData.append('source_type', sourceType);
    if (tipoEscala) formData.append('tipo_escala', tipoEscala);

    const res = await client.post(`${BASE_URL}/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 600000, // 10 minutos para archivo individual
      onUploadProgress: (progressEvent) => {
        if (onProgress && progressEvent.total) {
          const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total);
          onProgress(percent);
        }
      }
    });
    return res.data;
  },

  /**
   * Sube un lote de 1 a 30 archivos simultáneos con tipos documentales y escala por archivo (#16, #17, #18)
   * @param {Array<{ file: File, sourceType: string, tipoEscala?: string|null }>} filesWithTypes
   * @param {Function} onProgress
   */
  uploadBatch: async (filesWithTypes, onProgress = null, batchMeta = {}, signal = null) => {
    invalidateDataopsCache();
    const formData = new FormData();
    filesWithTypes.forEach(({ file, sourceType, tipoEscala }) => {
      formData.append('files', file);
      formData.append('source_types', sourceType || '');
      formData.append('tipos_fuente', sourceType || '');
      formData.append('tipos_escala', tipoEscala || '');
    });
    if (batchMeta?.institucion) {
      formData.append('institucion', batchMeta.institucion);
    }
    if (batchMeta?.periodo) {
      formData.append('periodo', batchMeta.periodo);
    }

    const res = await client.post(`${BASE_URL}/upload-batch`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 600000, // 10 minutos para transferencia y ejecución de pipeline de lote
      ...(signal ? { signal } : {}),
      onUploadProgress: (progressEvent) => {
        if (onProgress && progressEvent.total) {
          const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total);
          onProgress(percent);
        }
      }
    });
    return res.data;
  },

  /**
   * Ejecuta o re-procesa el pipeline sobre un lote
   */
  processBatch: async (docId = null) => {
    invalidateDataopsCache();
    const res = docId
      ? await client.post(`${BASE_URL}/process/${docId}`, null, { timeout: 600000 })
      : await client.post(`${BASE_URL}/process-batch`, null, { timeout: 600000 });
    return res.data;
  },

  /**
   * Obtiene la bitácora técnica de logs para un documento
   */
  getLogs: async (docId, page = 1, mapPage = 1) =>
    (await client.get(`${BASE_URL}/logs/${docId}`, { params: { page, map_page: mapPage } })).data,

  downloadLogs: async docId =>
    (await client.get(`${BASE_URL}/logs/${docId}/export`, { responseType: 'blob' })).data,

  /**
   * Obtiene resumen agregado y KPIs server-side de un lote (#1, #2)
   */
  getLoteResumen: async (idLote = 'latest', docId = null) => {
    const cleanLote = idLote || 'latest';
    return cachedGet(`lote_resumen_${cleanLote}_${docId || ''}`, async () => {
      const params = docId ? { doc_id: docId } : {};
      const res = await client.get(`${BASE_URL}/lote/${cleanLote}/resumen`, { params, timeout: LECTURA_LOTE_TIMEOUT_MS });
      return res.data;
    }, 45_000);
  },

  /**
   * Obtiene la cabecera contextual y lista de archivos de un lote (#17)
   */
  getLoteContext: async (idLote = 'latest', docId = null) => {
    const cleanLote = idLote || 'latest';
    return cachedGet(`lote_context_${cleanLote}_${docId || ''}`, async () => {
      const params = docId ? { doc_id: docId } : {};
      const res = await client.get(`${BASE_URL}/lote/${cleanLote}/context`, { params });
      return res.data;
    }, 60_000);
  },

  /**
   * Paso ②: Obtiene el mapeo fila origen vs oración que lee BETO (#17)
   */
  getLoteRawVsText: async (idLote, docId = null, page = 1) => {
    const params = { page, page_size: 5, ...(docId ? { doc_id: docId } : {}) };
    const res = await client.get(`${BASE_URL}/lote/${idLote}/raw-vs-text`, { params });
    return res.data;
  },

  /**
   * Paso ③: Obtiene la lectura estructurada de BETO (Capas A, B y C) con filtro opcional por archivo y paginación (#13, #17)
   */
  getLoteBetoReading: async (idLote, options = {}) => {
      const params = { page: options.page || 1, page_size: options.pageSize || 20 };
      if (options.docId) params.doc_id = options.docId;
      if (options.area && options.area !== 'TODAS') params.area = options.area;
      if (options.page) params.page = options.page;
      if (options.search) params.search = options.search;
      if (options.filtroGlobal && options.filtroGlobal !== 'ALL') params.filtro_global = options.filtroGlobal;
      if (options.tipoEntidad && options.tipoEntidad !== 'TODOS') params.tipo_entidad = options.tipoEntidad;
      const estadoVal = options.estado || options.filtroEstado;
      if (estadoVal && estadoVal !== 'ALL') params.estado = estadoVal;
      if (options.motivo && options.motivo !== 'ALL') params.motivo = options.motivo;
      const res = await client.get(`${BASE_URL}/lote/${idLote}/beto-reading`, { params });
      return res.data;
  },

  /**
   * Paso ④: Obtiene los casos derivados a la bandeja de revisión humana (#12, #17)
   */
  getReviewTray: async (idLote, options = {}) => (await client.get(`${BASE_URL}/review-tray`, {
    params: {
      id_lote: idLote,
      doc_id: options.docId || undefined,
      page: options.page || 1,
      page_size: options.pageSize || 20,
      search: options.search || undefined,
      area: options.area,
      prioridad: options.prioridad && options.prioridad !== 'TODAS' ? options.prioridad : undefined,
      patron: options.patron && options.patron !== 'TODOS' ? options.patron : undefined,
      motivo: options.motivo && options.motivo !== 'TODOS' ? options.motivo : undefined,
      vista: options.vista === 'RESUELTOS' ? 'RESUELTOS' : 'PENDIENTES',
      grupo: options.grupo || undefined,
    },
  })).data,

  getReviewTrayAvisos: async (idLote, docId = null, estado = 'PENDIENTE') => (await client.get(`${BASE_URL}/review-tray/avisos`, {
    params: { id_lote: idLote || undefined, doc_id: docId || undefined, estado },
  })).data,

  resolveReviewAviso: async (avisoId, payload = {}) => mutar(async () => {
    const res = await client.post(`${BASE_URL}/review-tray/avisos/${avisoId}/resolver`, payload);
    return res.data;
  }),

  reopenReviewItem: async (itemId) => mutar(async () => {
    const res = await client.post(`${BASE_URL}/review-tray/${itemId}/reabrir`);
    return res.data;
  }),

  exportIncidencias: async (idLote, options = {}) => (await client.get(`${BASE_URL}/review-tray/export`, {
    params: { id_lote: idLote, doc_id: options.docId || undefined, search: options.search || undefined,
      area: options.area, vista: options.vista === 'RESUELTOS' ? 'RESUELTOS' : 'PENDIENTES', grupo: options.grupo || undefined },
    responseType: 'blob',
  })).data,

  /**
   * Revela el CI completo de un registro bajo demanda con auditoría (#13)
   */
  revelarCampo: async (registroId, campo = 'ci') => {
    const res = await client.get(`${BASE_URL}/registro/${registroId}/revelar-ci`, { params: { campo } });
    return res.data;
  },

  revelarCi: async (registroId) => {
    const res = await client.get(`${BASE_URL}/registro/${registroId}/revelar-ci`);
    return res.data;
  },

  /**
   * Compara texto libre contra catálogo oficial con RapidFuzz real en backend (#7)
   */
  compareRapidFuzz: async (inputText, catalogType = 'MODULO', threshold = 85.0) => {
    const safeText = String(inputText || '').slice(0, 200);
    const res = await client.post(`${BASE_URL}/rapidfuzz-compare`, {
      input_text: safeText,
      string_a: safeText,
      catalog_type: catalogType,
      threshold
    });
    return res.data;
  },

  /**
   * Resuelve y confirma un registro individual de la bandeja de revisión humana
   */
  resolveReviewItem: async (itemId, payload = {}) => mutar(async () => {
    const res = await client.post(`${BASE_URL}/review-tray/${itemId}/resolve`, payload);
    return res.data;
  }),

  /**
   * Aprueba en bloque los casos de un clic de la bandeja (el servidor exige confirmar = true)
   */
  aprobarCasosUnClic: async (idLote = null, docId = null) => mutar(async () => {
    const res = await client.post(
      `${BASE_URL}/review-tray/aprobar-un-clic`,
      { id_lote: idLote ? String(idLote) : null, doc_id: docId || null, confirmar: true },
      { timeout: LECTURA_LOTE_TIMEOUT_MS }
    );
    return res.data;
  }),

  /**
   * Casos pendientes agrupados por (motivo, valor normalizado): cada grupo se resuelve con una sola acción.
   * Cada grupo trae accion_grupo: APROBAR | MAPEAR_ESTADO | CORREGIR_FECHA | MANUAL (ausente en los de staging).
   */
  getGruposBandeja: async ({ docId = null, idLote, page = 1, search = '' } = {}) =>
    (await client.get(`${BASE_URL}/review-tray/grupos`, { params: { id_lote: idLote, doc_id: docId || undefined, page, search } })).data,

  /**
   * Resuelve un grupo: accion APROBAR (por defecto), MAPEAR_ESTADO (con canonico opcional) o CORREGIR_FECHA (mes y gestion).
   */
  aprobarGrupo: async ({ clave, accion = null, justificacion = null, canonico = null, mes = null, gestion = null, docIds = null, estudianteResuelto = null }) => mutar(async () => {
    const res = await client.post(
      `${BASE_URL}/review-tray/approve-group`,
      { clave, accion, justificacion, canonico, mes, gestion, doc_ids: docIds, estudiante_resuelto: estudianteResuelto },
      { timeout: LECTURA_LOTE_TIMEOUT_MS }
    );
    return res.data;
  }),

  /**
   * Resuelve en lote múltiples registros de revisión humana
   */
  batchResolveReviewItems: async (payload = {}) => mutar(async () => {
    const res = await client.post(`${BASE_URL}/review-tray/batch-resolve`, payload);
    return res.data;
  }),

  /**
   * Vincula una entidad detectada con el catálogo maestro
   */
  linkEntity: async (id, payload = {}) => {
    const res = await client.post(`${BASE_URL}/entities/${id}/link`, payload);
    return res.data;
  },

  /**
   * Obtiene métricas y rendimiento de telemetría IA (BETO + RapidFuzz)
   */
  getTelemetrySummary: async () => {
    const res = await client.get(`${BASE_URL}/telemetry/summary`);
    return res.data;
  },

  /**
   * Obtiene los registros de texto plano serializados del pipeline (Registros de Ingesta)
   */
  getPlainTextRecords: async (docIds = null, idLote = null) => {
    try {
      const params = {};
      if (docIds) params.doc_ids = docIds;
      if (idLote) params.id_lote = idLote;
      const res = await client.get(`${BASE_URL}/plain-text-records`, { params });
      return res.data;
    } catch (err) {
      console.warn('Backend plain-text-records no disponible:', err.message);
      return { status: 'success', data: [] };
    }
  },

  /**
   * Obtiene texto plano estructurado, diagnóstico de aplanamiento asimétrico y chips de catálogo
   */
  getPlainTextBatch: async (idLote, docId = null) => {
    try {
      const params = {};
      if (docId) params.doc_id = docId;
      const res = await client.get(`${BASE_URL}/PlainText/${idLote}`, { params });
      return res.data;
    } catch (err) {
      console.warn('Fallback getPlainTextBatch:', err.message);
      return null;
    }
  },

  /**
   * Obtiene los catálogos maestros (Módulos e Instituciones Propia/Convenio) de PostgreSQL
   */
  getCatalogs: async ({
    tipo = 'modulos',
    page = 1,
    search = '',
    solo_genericos = false,
    sin_programa = false,
    uso = 'todos',
    grupo = 'todos',
  } = {}) =>
    (await client.get(`${BASE_URL}/catalogs`, {
      params: { tipo, page, search, solo_genericos, sin_programa, uso, grupo },
    })).data,

  previewLimpiarModulosSinUso: async () =>
    (await client.get(`${BASE_URL}/catalogs/modulos-sin-uso/preview`)).data,

  limpiarModulosSinUso: async () =>
    (await client.delete(`${BASE_URL}/catalogs/modulos-sin-uso`)).data,

  /**
   * Ejecuta inferencia BETO NER y matching sobre texto libre (#5, #6)
   */
  inferBeto: async (text, threshold = UMBRAL_INDICE_REGISTRO_DEC) => {
    try {
      const res = await client.post(`${BASE_URL}/infer-beto`, { text, threshold });
      return res.data;
    } catch (err) {
      console.warn('Backend infer-beto no disponible:', err.message);
      return null;
    }
  },

  /**
   * Confirma la inserción de registros al Data Warehouse enrutando por tipo_fuente (#8, #10)
   * o resuelve un caso individual si se provee resolved_item_id.
   */
  /** Fase A (W-5): prepara los casos de revisión del lote en segundo plano sin cargar hechos */
  prepararRevision: async (payload = {}) => {
    invalidateDataopsCache();
    const res = await client.post(`${BASE_URL}/preparar-revision`, { ...payload, solo_revision: true, en_segundo_plano: true });
    return res.data;
  },

  /** Inicia la consolidación del lote en segundo plano; devuelve { tarea_id, tarea } */
  iniciarConsolidacion: async (payload = {}) => {
    invalidateDataopsCache();
    const res = await client.post(`${BASE_URL}/confirm-dw-insert`, { ...payload, en_segundo_plano: true });
    return res.data;
  },

  /** Avance de una tarea larga (consolidación o lectura de BETO), sin caché */
  getTarea: async (tareaId) => (await client.get(`${BASE_URL}/tareas/${tareaId}`)).data,

  /** F14-L2: eventos ya enmascarados de la lectura, desde un cursor (n > desde). Sin caché. */
  getEventosTarea: async (tareaId, desde = 0) =>
    (await client.get(`${BASE_URL}/tareas/${tareaId}/eventos`, { params: { desde } })).data,

  /** Tareas largas en curso o recién terminadas (panel global) */
  getTareasActivas: async () => (await client.get(`${BASE_URL}/tareas`)).data || [],

  /** Última tarea del lote de ese tipo: 'CONSOLIDACION' | 'LECTURA_BETO' (o null) */
  getTareaLote: async (idLote, tipo = 'CONSOLIDACION') =>
    (await client.get(`${BASE_URL}/lote/${idLote}/tarea`, { params: { tipo } })).data,

  /** FU-L8: Vista previa sin escritura de hojas y mapeo editable columna -> campo canónico */
  previewWorkbook: async (file, tipoFuente = null) => {
    const fd = new FormData();
    fd.append('file', file);
    if (tipoFuente) fd.append('tipo_fuente', tipoFuente);
    const res = await client.post(`${BASE_URL}/preview-workbook`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  confirmDwInsert: async (payload = {}) => {
    invalidateDataopsCache();
    if (payload && payload.resolved_item_id) {
      const res = await client.post(`${BASE_URL}/review-tray/${payload.resolved_item_id}/resolve`, {
        motivo: payload.motivo,
        accion: payload.accion,
        texto_editado: payload.nuevo_texto || null
      });
      return res.data;
    }
    // La consolidación inserta miles de hechos (~2 min con 1.700 registros): 10 min como la subida de lote
    const res = await client.post(`${BASE_URL}/confirm-dw-insert`, payload, { timeout: 600000 });
    return res.data;
  }
};
