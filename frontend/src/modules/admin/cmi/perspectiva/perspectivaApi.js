import client from '../../../../api/client';

// V1.1-C5: lecturas extra para las gráficas propias de cada perspectiva (solo GET; sin cifras inventadas).
const perspectivaApi = {
  /** Evaluación docente de la gestión; `por_pregunta` trae el texto de cada pregunta de la encuesta. */
  getEvaluacionDocente: (gestion) =>
    client.get('/api/v1/areas/academica/docentes', { params: gestion ? { gestion } : {} }).then((r) => r.data),
  /** Casos pendientes en la bandeja de revisión de DataOps; `reglas_resumen` agrupa por regla/motivo. */
  getAlertasPorRegla: () =>
    client.get('/api/v1/dataops/review-tray/grupos').then((r) => r.data),
};

export default perspectivaApi;
