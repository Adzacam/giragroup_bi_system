/**
 * frontend/src/constants/dataopsConfig.js
 * ---------------------------------------
 * Constantes centralizadas de umbrales y reglas del flujo DataOps y BETO NER (#3, #6).
 */

/** Compuerta mínima de lectura base del modelo por entidad para poder recibir bonos (escala 0–1 y 0–100) */
export const COMPUERTA_LECTURA_MODELO = 0.70;
export const COMPUERTA_LECTURA_MODELO_PCT = 70;

/** Umbral de corte del índice final del registro para pase directo al Data Warehouse (escala 0–100 y 0–1) */
export const UMBRAL_INDICE_REGISTRO = 85;
export const UMBRAL_INDICE_REGISTRO_DEC = 0.85;

/** Tope máximo del índice por entidad tras aplicar bonos acumulativos */
export const TOPE_INDICE_BONIFICADO = 99;
export const TOPE_INDICE_BONIFICADO_DEC = 0.99;

/** Límites de seguridad para ingesta multi-archivo (#18) */
export const MAX_ARCHIVOS_POR_LOTE = 30;
export const MAX_TAMANO_ARCHIVO_MB = 100;
export const MAX_TAMANO_ARCHIVO_BYTES = MAX_TAMANO_ARCHIVO_MB * 1024 * 1024;
export const FORMATOS_PERMITIDOS = ['.xlsx', '.csv'];

/** Escalas de calificación para archivos académicos (#16) */
export const ESCALAS_ACADEMICAS = [
  { value: 'CENTESIMAL_100', label: '0 – 100 pts (Centesimal)', factor: 1 },
  { value: 'DECIMAL_10', label: '0 – 10 pts (Decimal — Moodle)', factor: 10 },
  { value: 'VIGESIMAL_20', label: '0 – 20 pts (Vigesimal)', factor: 5 },
];

/** Tipos de fuente reconocidos (W-2: los 10 códigos del backend) */
export const TIPOS_FUENTE_DATAOPS = [
  { code: 'ACTA', label: 'Acta de calificaciones', requiereEscala: true },
  { code: 'MOODLE', label: 'Reporte Aula Moodle', requiereEscala: true },
  { code: 'COBRANZA', label: 'Cobranza y pagos', requiereEscala: false },
  { code: 'ADMISION', label: 'Admisiones y matriculación', requiereEscala: false },
  { code: 'EVALUACION_DOCENTE', label: 'Evaluación docente', requiereEscala: false },
  { code: 'EGRESOS', label: 'Egresos', requiereEscala: false },
  { code: 'TECHOS', label: 'Techos de convenio', requiereEscala: false },
  { code: 'RENTABILIDAD', label: 'Rentabilidad', requiereEscala: false },
  { code: 'MARKETING', label: 'Marketing', requiereEscala: false },
  { code: 'PLANIFICACION', label: 'Planificación', requiereEscala: false },
];

export const getTipoFuenteLabel = (code) => {
  if (!code) return null;
  const upper = String(code).toUpperCase().trim();
  return TIPOS_FUENTE_DATAOPS.find((t) => t.code === upper)?.label || null;
};
