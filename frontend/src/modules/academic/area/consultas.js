// V1.1-E: filtros compartidos del Área Académica, opciones de react-query por vista y utilidades de texto.
// Las vistas usan estas mismas opciones, así la precarga al pasar el cursor llena la caché que luego leen.
import areasApi, { limpiar } from '../../../api/areasApi';

/** Claves del filtro en la URL (cadenas; vacío = sin filtro). La modalidad no existe en el DW (B6): no se ofrece. */
export const FILTROS_DEFECTO = { gestion: '', mes: '', escuela: '', tipo: '', programa: '' };

export const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre',
  'Octubre', 'Noviembre', 'Diciembre'];
export const nombreMes = (m) => MESES[Number(m) - 1] ?? String(m ?? '');

/** Filtros de la URL → parámetros de la API (gestión y mes numéricos; vacíos fuera). */
export function aParams(filtros = {}) {
  const p = {};
  if (filtros.gestion) p.gestion = Number(filtros.gestion);
  if (filtros.mes) p.mes = Number(filtros.mes);
  for (const k of ['escuela', 'tipo', 'programa']) if (filtros[k]) p[k] = filtros[k];
  return limpiar(p);
}

const OPC = { staleTime: 60_000, gcTime: 300_000 };

export const consultas = {
  facetas: () => ({ queryKey: ['areas', 'facetas', 'academica'], queryFn: () => areasApi.facetas('academica'), staleTime: 300_000 }),
  inscritos: (params) => ({ queryKey: ['areas', 'aca', 'inscritos', params], queryFn: () => areasApi.academica.inscritos(params), ...OPC }),
  perfil: (params) => ({ queryKey: ['areas', 'aca', 'perfil', params], queryFn: () => areasApi.academica.perfil(params), ...OPC }),
  /** extra: { tipo_pregunta, docente, limit } */
  docentes: (params, extra = {}) => {
    const p = limpiar({ ...params, ...extra });
    return { queryKey: ['areas', 'aca', 'docentes', p], queryFn: () => areasApi.academica.docentes(p), ...OPC };
  },
  /** extra: { tipo_pregunta, docente, limit, offset } */
  comentarios: (params, extra = {}) => {
    const p = limpiar({ ...params, ...extra });
    return { queryKey: ['areas', 'aca', 'comentarios', p], queryFn: () => areasApi.academica.comentarios(p), ...OPC };
  },
  programas: (params, top = 10) => {
    const p = limpiar({ ...params, top });
    return { queryKey: ['areas', 'aca', 'programas', p], queryFn: () => areasApi.academica.programas(p), ...OPC };
  },
};

/**
 * B5 entrega `filtros_no_aplicables` como lista [{ filtro, motivo }] (B4 lo da como objeto). Devuelve siempre
 * el objeto { filtro: motivo } que espera EncabezadoVista.
 */
export function noAplicables(valor) {
  if (!valor) return {};
  if (Array.isArray(valor)) return Object.fromEntries(valor.filter((x) => x?.filtro).map((x) => [x.filtro, x.motivo || '']));
  return valor;
}

/** Quita códigos «KPI-NN» (y formas como «KPI-19/20») de un texto del backend (D-M1). */
export function sinCodigos(texto) {
  return String(texto ?? '')
    .replace(/\s*\((?:igual que\s+)?KPI-\d+(?:\/\d+)*(?:,\s*KPI-\d+(?:\/\d+)*)*\)/gi, '')
    .replace(/\bKPI-\d+(?:\/\d+)*\b,?\s*/g, '')
    .replace(/\s+([,.;])/g, '$1')
    .trim();
}
