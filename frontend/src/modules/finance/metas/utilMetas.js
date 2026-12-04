// V1.1-D1: lógica pura de la vista de metas (sin React). Todo número sale del endpoint /areas/financiera/resumen.
import { MESES, MESES_CORTOS } from '../area/consultas';

export const UMBRAL_CUMPLE = 100;
export const UMBRAL_CERCA = 85;

const esNum = (v) => v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v));

/** Semáforo de un % ejecutado: ≥ 100 cumple, ≥ 85 cerca, menos retraso. Siempre con texto además del color. */
export function semaforo(pct) {
  if (!esNum(pct)) return { clave: 'sin', texto: '—', icono: '' };
  const n = Number(pct);
  if (n >= UMBRAL_CUMPLE) return { clave: 'ok', texto: 'Cumple', icono: '✔' };
  if (n >= UMBRAL_CERCA) return { clave: 'warn', texto: 'Cerca', icono: '●' };
  return { clave: 'bad', texto: 'Retraso', icono: '▲' };
}

export const SEM_EN_CURSO = { clave: 'curso', texto: 'Parcial', icono: '◌' };

/** Los 12 meses ordenados; si el endpoint trajera menos, se completan con filas vacías (nunca con ceros). */
export function normalizarMeses(meses) {
  const porMes = new Map((Array.isArray(meses) ? meses : []).map((m) => [Number(m.mes), m]));
  return Array.from({ length: 12 }, (_, i) => {
    const m = porMes.get(i + 1) || {};
    return {
      mes: i + 1,
      ejecutado: esNum(m.ejecutado) ? Number(m.ejecutado) : null,
      meta_mensual: esNum(m.meta_mensual) ? Number(m.meta_mensual) : null,
      cumplimiento_pct: esNum(m.cumplimiento_pct) ? Number(m.cumplimiento_pct) : null,
      cerrado: Boolean(m.cerrado),
      ejecutado_anio_anterior: esNum(m.ejecutado_anio_anterior) ? Number(m.ejecutado_anio_anterior) : null,
    };
  });
}

/** Suma corrida de una serie: los meses sin dato quedan en null (no se dibujan) y no cortan la suma. */
export function acumular(valores) {
  let total = 0;
  return valores.map((v) => {
    if (!esNum(v)) return null;
    total += Number(v);
    return total;
  });
}

/** Series acumuladas de la gráfica principal. La meta se acumula con sus 12 meses; el resto solo donde hay dato. */
export function seriesAcumuladas(meses) {
  const m = normalizarMeses(meses);
  return {
    etiquetas: MESES,
    ejecutado: acumular(m.map((x) => x.ejecutado)),
    meta: acumular(m.map((x) => x.meta_mensual)),
    anterior: acumular(m.map((x) => x.ejecutado_anio_anterior)),
  };
}

/** Filas de la tabla mensual: exactamente 12. */
export function filasMensuales(meses, mesSeleccionado) {
  const sel = mesSeleccionado ? Number(mesSeleccionado) : null;
  return normalizarMeses(meses).map((m) => ({
    ...m,
    nombre: MESES[m.mes - 1],
    seleccionado: sel === m.mes,
    enCurso: !m.cerrado && m.ejecutado !== null,
    // Un mes en curso todavía no se juzga: su % parcial no es retraso.
    semaforo: !m.cerrado && m.ejecutado !== null ? SEM_EN_CURSO : semaforo(m.cumplimiento_pct),
  }));
}

/** «ene–abr» para meses consecutivos, «ene, mar» si no lo son, «ene» si es uno; null si no hay. */
export function rangoMeses(lista) {
  const ms = (Array.isArray(lista) ? lista : []).map(Number).filter((n) => n >= 1 && n <= 12).sort((a, b) => a - b);
  if (!ms.length) return null;
  const corto = (n) => MESES_CORTOS[n - 1].toLowerCase();
  if (ms.length === 1) return corto(ms[0]);
  const consecutivos = ms.every((n, i) => i === 0 || n === ms[i - 1] + 1);
  return consecutivos ? `${corto(ms[0])}–${corto(ms[ms.length - 1])}` : ms.map(corto).join(', ');
}

/** Mes cuyo avance muestra el tile: el seleccionado o, si no hay, el último cerrado. */
export function mesDeAvance(data) {
  const sel = data?.mes_seleccionado ?? null;
  const mes = sel ?? data?.ultimo_mes_cerrado ?? null;
  if (mes === null) return { mes: null, pct: null };
  const fila = normalizarMeses(data?.meses)[Number(mes) - 1];
  return { mes: Number(mes), pct: fila?.cumplimiento_pct ?? null };
}
