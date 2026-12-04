// V1.1-D: filtros compartidos del Área Financiera y opciones de react-query por vista.
// Las vistas usan estas mismas opciones, así la precarga al pasar el cursor llena la caché que luego leen.
import areasApi, { limpiar } from '../../../api/areasApi';

/** Claves del filtro en la URL (todas cadenas; vacío = sin filtro). Compartidas entre las 5 vistas. */
export const FILTROS_DEFECTO = { gestion: '', mes: '', escuela: '', tipo: '', programa: '' };

export const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre',
  'Octubre', 'Noviembre', 'Diciembre'];
export const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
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
  facetas: () => ({ queryKey: ['areas', 'facetas', 'financiera'], queryFn: () => areasApi.facetas('financiera'), staleTime: 300_000 }),
  resumen: (params) => ({ queryKey: ['areas', 'fin', 'resumen', params], queryFn: () => areasApi.financiera.resumen(params), ...OPC }),
  cobranza: (params) => ({ queryKey: ['areas', 'fin', 'cobranza', params], queryFn: () => areasApi.financiera.cobranza(params), ...OPC }),
  cartera: (params) => ({ queryKey: ['areas', 'fin', 'cartera', params], queryFn: () => areasApi.financiera.cartera(params), ...OPC }),
  rentabilidad: (params) => ({ queryKey: ['areas', 'fin', 'rentabilidad', params], queryFn: () => areasApi.financiera.rentabilidad(params), ...OPC }),
  techos: (params) => ({ queryKey: ['areas', 'fin', 'techos', params], queryFn: () => areasApi.financiera.techos(params), ...OPC }),
};

/** Etiqueta legible de cada filtro (para avisos de «no aplica»). */
export const ETIQUETA_FILTRO = { gestion: 'gestión', mes: 'mes', escuela: 'escuela', tipo: 'tipo de programa', programa: 'programa' };

/** Texto de la fuente para el pie de una vista, sin códigos «KPI-NN» (D-M1: no se muestran en vistas de consulta). */
export const textoFuente = (f) => String(f ?? '')
  .replace(/\s*\((?:KPI-\d+(?:,\s*)?)+\)/g, '')
  .replace(/\bKPI-\d+\b,?\s*/g, '')
  .replace(/\s+([,.;])/g, '$1')
  .trim();
