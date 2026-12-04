// V1.1-D6: lógica pura de la proyección financiera. Ninguna cifra se recalcula salvo la suma del horizonte.
const MES_CORTO = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

// La API acota el horizonte a 1–6 meses (forecast router, le=6): no se ofrece más.
export const HORIZONTES = [3, 6];
export const GRANULARIDADES = [{ id: 'MENSUAL', texto: 'Mensual' }, { id: 'ANUAL', texto: 'Anual' }];

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** 'YYYY-MM' -> 'Ene 27' (mismo formato que meses_etiquetas). Otro formato vuelve igual. */
export function etiquetaPeriodo(periodo) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(periodo ?? ''));
  if (!m) return String(periodo ?? '');
  return `${MES_CORTO[Number(m[2]) - 1] ?? m[2]} ${m[1].slice(2)}`;
}

/** Suma de los montos proyectados que entrega la API. null si no hay ninguno. */
export function sumaProyectada(proyecciones) {
  const v = (proyecciones || []).map((p) => num(p?.monto_proyectado_bs)).filter((x) => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}

/** Filtros activos que la proyección no admite (el pronóstico es institucional). */
export const MOTIVO_NO_APLICA = 'Los endpoints de pronóstico no aceptan este filtro; la proyección es institucional.';
export function filtrosNoAplicables(filtros) {
  const out = {};
  ['escuela', 'tipo', 'programa', 'gestion', 'mes'].forEach((k) => {
    const v = filtros?.[k];
    if (v !== null && v !== undefined && v !== '') out[k] = MOTIVO_NO_APLICA;
  });
  return out;
}

/** Series alineadas para la gráfica mensual: histórico + proyectados con sus bandas. */
export function seriesMensuales(c3) {
  if (!c3) return null;
  const etiquetas = c3.meses_etiquetas || [];
  const proy = c3.proyecciones_hw || [];
  const n = etiquetas.length;
  const pad = (arr, len, izq = true) => {
    const rel = Array(len).fill(null);
    return izq ? [...arr, ...rel] : [...rel, ...arr];
  };
  const hist = (c3.ejecutado_real_bs || []).map(num);
  const meta = (c3.meta_catalogo_bs || []).map(num);
  const campo = (k) => pad(proy.map((p) => num(p?.[k])), n, false);
  return {
    etiquetas: [...etiquetas, ...proy.map((p) => etiquetaPeriodo(p.periodo))],
    ejecutado: pad(hist, proy.length),
    meta: pad(meta, proy.length),
    proyectado: campo('monto_proyectado_bs'),
    ic95Lower: campo('ic95_lower'), ic95Upper: campo('ic95_upper'),
    ic80Lower: campo('ic80_lower'), ic80Upper: campo('ic80_upper'),
    hayIc80: proy.some((p) => num(p?.ic80_lower) !== null && num(p?.ic80_upper) !== null),
    hayIc95: proy.some((p) => num(p?.ic95_lower) !== null && num(p?.ic95_upper) !== null),
  };
}

/** Filas de la tabla de proyección mensual (valores tal cual de la API). */
export function filasProyeccion(proyecciones) {
  return (proyecciones || []).map((p) => ({
    periodo: p.periodo, etiqueta: etiquetaPeriodo(p.periodo),
    proyectado: num(p.monto_proyectado_bs),
    ic80Lower: num(p.ic80_lower), ic80Upper: num(p.ic80_upper),
    ic95Lower: num(p.ic95_lower), ic95Upper: num(p.ic95_upper),
  }));
}

/** Series de la gráfica anual OLS: histórico del caso 4 y proyección OLS de la API. */
export function seriesAnuales(c4, metas) {
  const anios = (c4?.anios_historicos || []).map(String);
  const hist = (c4?.valores_historicos_bs || []).map(num);
  const proy = (metas?.proyecciones?.length ? metas.proyecciones : c4?.proyecciones_ols) || [];
  if (!anios.length && !proy.length) return null;
  return {
    etiquetas: [...anios, ...proy.map((p) => String(p.periodo))],
    historico: [...hist, ...Array(proy.length).fill(null)],
    ols: [...Array(anios.length).fill(null), ...proy.map((p) => num(p.monto_proyectado_bs))],
  };
}

/** Frase de comparación con la meta del mes; usa solo lo que entrega mes_actual. */
export function fraseCumplimiento(mes) {
  const p = num(mes?.cumplimiento_proyectado_pct);
  if (p === null || !mes?.periodo) return null;
  const pct = String(p).replace('.', ',');
  if (p > 100) return { tono: 'sobre', texto: `Para ${mes.periodo} la proyección supera la meta del mes: cumplimiento proyectado de ${pct} %.` };
  if (p < 100) return { tono: 'bajo', texto: `Para ${mes.periodo} la proyección queda por debajo de la meta del mes: cumplimiento proyectado de ${pct} %.` };
  return { tono: 'igual', texto: `Para ${mes.periodo} la proyección iguala la meta del mes (cumplimiento proyectado de ${pct} %).` };
}
