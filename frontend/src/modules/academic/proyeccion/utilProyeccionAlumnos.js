// V1.1-E6: lógica pura de la proyección de alumnos. No recalcula el modelo: solo ordena lo que entrega la API.
import { sinCodigos } from '../area/consultas';

export const HORIZONTES = [3, 6]; // la API acota el horizonte a 1–6
export const AGREGACIONES = [
  { id: 'GLOBAL', texto: 'Toda la institución' },
  { id: 'DIPLOMADO', texto: 'Diplomados' },
  { id: 'CURSO', texto: 'Cursos' },
  { id: 'EXPERTO', texto: 'Expertos' },
];

export const MOTIVO_NO_APLICA = 'Los endpoints de pronóstico no aceptan este filtro; la proyección es institucional o por tipo de programa.';
export const MOTIVO_SIN_MAPE = 'La API no entrega MAPE para esta agregación.';

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** 'YYYY-MM' -> 'Jun 26'; otro formato vuelve igual. */
export function etiquetaPeriodo(periodo) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(periodo ?? ''));
  return m ? `${MESES[Number(m[2]) - 1]} ${m[1].slice(2)}` : String(periodo ?? '');
}

/** Filtros compartidos activos -> { filtro: motivo }. */
export function filtrosNoAplicables(filtros) {
  const out = {};
  ['gestion', 'mes', 'escuela', 'tipo', 'programa'].forEach((k) => {
    const v = filtros?.[k];
    if (v !== null && v !== undefined && v !== '') out[k] = MOTIVO_NO_APLICA;
  });
  return out;
}

/**
 * Serie de la gráfica. GLOBAL: histórico + proyección del caso 1 (y la recta OLS si viene).
 * Por tipo de programa la API no entrega la historia del segmento: solo se dibuja la proyección.
 * Devuelve null si no hay nada que dibujar.
 */
export function construirSerie(c1, especifico, agregacion) {
  const segmentado = agregacion !== 'GLOBAL';
  if (segmentado) {
    const p = especifico?.proyecciones;
    if (!Array.isArray(p) || !p.length) return null;
    return {
      segmentado,
      periodos: p.map((x) => x.periodo),
      etiquetas: p.map((x) => etiquetaPeriodo(x.periodo)),
      historico: p.map(() => null),
      proyectado: p.map((x) => num(x.valor_forecast)),
      icSuperior: p.map((x) => num(x.ic_upper)),
      icInferior: p.map((x) => num(x.ic_lower)),
      ols: null,
      nHist: 0,
    };
  }
  if (!c1?.periodos_historicos?.length || !c1?.periodos_proyectados?.length) return null;
  const h = c1.valores_historicos || [];
  const n = h.length;
  const huecos = Array(Math.max(0, n - 1)).fill(null);
  const ultimo = h[n - 1];
  const nProy = c1.periodos_proyectados.length;
  const periodos = [...c1.periodos_historicos, ...c1.periodos_proyectados];
  return {
    segmentado,
    periodos,
    etiquetas: periodos.map(etiquetaPeriodo),
    historico: [...h, ...Array(nProy).fill(null)],
    proyectado: [...huecos, ultimo, ...(c1.forecast_hw || [])],
    icSuperior: [...huecos, ultimo, ...(c1.ic_upper_95 || [])],
    icInferior: [...huecos, ultimo, ...(c1.ic_lower_95 || [])],
    ols: Array.isArray(c1.recta_ols_full) && c1.recta_ols_full.length ? c1.recta_ols_full : null,
    nHist: n,
  };
}

/** Filas de la tabla: exactamente los valores del endpoint, sin el punto de enlace de la gráfica. */
export function filasProyeccion(c1, especifico, agregacion) {
  if (agregacion !== 'GLOBAL') {
    return (especifico?.proyecciones || []).map((p) => ({
      periodo: p.periodo, etiqueta: etiquetaPeriodo(p.periodo),
      proyectado: num(p.valor_forecast), inferior: num(p.ic_lower), superior: num(p.ic_upper),
    }));
  }
  const per = c1?.periodos_proyectados || [];
  return per.map((periodo, i) => ({
    periodo, etiqueta: etiquetaPeriodo(periodo),
    proyectado: num(c1.forecast_hw?.[i]), inferior: num(c1.ic_lower_95?.[i]), superior: num(c1.ic_upper_95?.[i]),
  }));
}

/** Precisión que corresponde a la agregación elegida; mape null con motivo si la API no lo trae. */
export function precisionDe(c1, especifico, agregacion) {
  if (agregacion === 'GLOBAL') {
    return { mape: num(c1?.mape_pct), rmse: num(c1?.rmse), motivo: num(c1?.mape_pct) === null ? MOTIVO_SIN_MAPE : null };
  }
  const mape = num(especifico?.mape_pct ?? especifico?.mape);
  return { mape, rmse: num(especifico?.rmse), motivo: mape === null ? MOTIVO_SIN_MAPE : null };
}

export function sumaProyectada(filas) {
  const v = (filas || []).map((f) => f.proyectado).filter((x) => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}

/** Tono del dictamen según el color que entrega la API (el texto lleva la información, no solo el color). */
export function tonoDecision(badge) {
  if (badge === 'emerald') return { tono: 'ok', glifo: '✓' };
  if (badge === 'amber') return { tono: 'warn', glifo: '◐' };
  return { tono: 'bad', glifo: '▲' };
}

const quitar = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Búsqueda local por programa o tipo. */
export function filtrarViabilidad(lista, texto) {
  const q = quitar(texto).trim();
  const base = Array.isArray(lista) ? lista : [];
  if (!q) return base;
  return base.filter((p) => quitar(p.programa).includes(q) || quitar(p.tipo).includes(q));
}

export const justificacionSegura = (t) => sinCodigos(t);
