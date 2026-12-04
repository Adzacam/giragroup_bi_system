// V1.1-C4: utilidades puras del drilldown de KPI (sin React).

export const UNIDAD_TABLERO = { PCT: 'porcentaje', BS: 'moneda' };
export const unidadTablero = (u) => UNIDAD_TABLERO[u] || 'numero';
export const sentidoTablero = (s) => (s === 'MIN' ? 'baja' : 'sube');

export const ETIQUETA_DIM = {
  mes: 'Mes',
  modulo: 'Módulo',
  programa_origen: 'Programa del estudiante',
  programa: 'Programa',
  escuela: 'Escuela',
  tipo: 'Tipo de programa',
  categoria: 'Categoría',
  prioridad: 'Prioridad',
  pregunta: 'Pregunta',
  institucion: 'Institución',
};
export const etiquetaDim = (d) => ETIQUETA_DIM[d] || String(d || '').replace(/_/g, ' ');

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** % de cumplimiento: MAX valor/meta, MIN meta/valor. null si falta valor o meta, o el divisor es 0. */
export function avanceCumplimiento({ valor, meta, sentido }) {
  const v = num(valor); const m = num(meta);
  if (v === null || m === null) return null;
  if (sentido === 'MIN') return v <= 0 ? (m >= 0 ? 100 : null) : (m / v) * 100;
  return m === 0 ? null : (v / m) * 100;
}

/**
 * Escala del Gauge de cumplimiento: llega al menos a 120 % para que la banda verde (desde el umbral verde,
 * que en los datos coincide con la meta = 100 %) tenga ancho, y crece de 10 en 10 hasta 200 % si el valor la supera.
 */
export function maxGauge(avance) {
  const a = num(avance) ?? 0;
  return Math.max(120, Math.min(200, Math.ceil(a / 10) * 10));
}

/**
 * Bandas del Gauge (en % de cumplimiento) a partir de los umbrales del KPI (en unidades del KPI).
 * Devuelve undefined cuando no hay umbrales válidos para que el Gauge use sus bandas por defecto
 * (o las por defecto estiradas hasta `max` si se pasa una escala mayor que 100).
 */
export function bandasGauge({ meta, sentido, umbral_verde: uv, umbral_ambar: ua }, max = 100) {
  const porDefecto = max === 100 ? undefined : [
    { hasta: 60, tono: 'bad', texto: 'Crítico' },
    { hasta: 85, tono: 'warn', texto: 'En observación' },
    { hasta: max, tono: 'ok', texto: 'Cumple' },
  ];
  const m = num(meta); const verde = num(uv); const ambar = num(ua);
  if (m === null || verde === null || ambar === null) return porDefecto;
  const pct = (u) => avanceCumplimiento({ valor: u, meta: m, sentido });
  const pv = pct(verde); const pa = pct(ambar);
  if (pv === null || pa === null || !(pa > 0) || !(pa < pv) || pv >= max) return porDefecto;
  return [
    { hasta: pa, tono: 'bad', texto: 'Crítico' },
    { hasta: pv, tono: 'warn', texto: 'En alerta' },
    { hasta: max, tono: 'ok', texto: 'En meta' },
  ];
}

/**
 * Arma el «kpi» efectivo: el que pasa el scorecard, o el reconstruido desde el historial.
 * gestion: la elegida (si no, la última gestión con valor).
 */
export function resolverKpi({ kpi, historial, gestion }) {
  const serie = historial?.serie || [];
  const conValor = serie.filter((s) => s.valor !== null && s.valor !== undefined);
  const g = gestion ?? (kpi ? null : conValor[conValor.length - 1]?.gestion) ?? serie[serie.length - 1]?.gestion ?? null;
  const fila = serie.find((s) => s.gestion === g) || null;
  const previas = serie.filter((s) => g !== null && s.gestion < g && s.valor !== null && s.valor !== undefined);
  const prev = previas[previas.length - 1] || null;
  const meta = { ...(historial || {}) };
  delete meta.serie;
  let efectivo;
  if (kpi) {
    efectivo = { ...meta, ...kpi };
  } else {
    const delta = fila && prev && fila.valor !== null && fila.valor !== undefined ? fila.valor - prev.valor : null;
    let tendencia = null;
    if (delta !== null) {
      const mejora = meta.sentido === 'MIN' ? delta < 0 : delta > 0;
      tendencia = delta === 0 ? 'ESTABLE' : mejora ? 'MEJORA' : 'EMPEORA';
    }
    efectivo = {
      ...meta,
      valor: fila?.valor ?? null,
      meta: fila?.meta ?? null,
      semaforo: fila?.semaforo ?? 'SIN_UMBRAL',
      valor_anterior: prev?.valor ?? null,
      delta,
      tendencia,
      motivo_sin_dato: fila && (fila.valor === null || fila.valor === undefined)
        ? 'No hay dato consolidado para esta gestión.' : null,
    };
  }
  // Los campos descriptivos que falten en el scorecard salen del historial.
  for (const k of ['nombre', 'descripcion', 'formula', 'fuente', 'sentido', 'unidad', 'corte_mes_cerrado', 'dimensiones_desglose']) {
    if (efectivo[k] === undefined || efectivo[k] === null) efectivo[k] = meta[k] ?? efectivo[k];
  }
  return { kpi: efectivo, gestion: g, gestionAnterior: prev?.gestion ?? (g !== null ? g - 1 : null) };
}

/** Color con transparencia a partir de un valor calculado de CSS (#rgb, #rrggbb o rgb[a]()). */
export function conAlfa(color, alfa) {
  const c = String(color || '').trim();
  let m = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) {
    const h = m[1].length === 3 ? m[1].split('').map((x) => x + x).join('') : m[1];
    return `rgba(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}, ${alfa})`;
  }
  m = c.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  if (m) return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alfa})`;
  return 'transparent';
}
