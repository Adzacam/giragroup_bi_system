// V1.1-C5: funciones puras de la vista por perspectiva (sin React, fáciles de probar).

export const UNIDAD_TILE = { PCT: 'porcentaje', BS: 'moneda' };
export const unidadTile = (u) => UNIDAD_TILE[u] || 'numero';
export const sentidoTile = (s) => (s === 'MIN' ? 'baja' : 'sube');

/** Parte un nombre largo en líneas de ≤ `max` caracteres (etiquetas multilínea de Chart.js). */
export function etiquetaMultilinea(nombre, max = 18, maxLineas = 3) {
  const palabras = String(nombre ?? '').split(/\s+/).filter(Boolean);
  const lineas = [];
  let actual = '';
  palabras.forEach((p) => {
    if (!actual) actual = p;
    else if ((`${actual} ${p}`).length <= max) actual = `${actual} ${p}`;
    else { lineas.push(actual); actual = p; }
  });
  if (actual) lineas.push(actual);
  const corto = lineas.map((l) => (l.length > max ? `${l.slice(0, max - 1)}…` : l));
  if (corto.length <= maxLineas) return corto;
  const rec = corto.slice(0, maxLineas);
  rec[maxLineas - 1] = `${rec[maxLineas - 1].replace(/…$/, '').slice(0, max - 1)}…`;
  return rec;
}

const suma = (xs) => xs.reduce((s, x) => s + (Number(x) || 0), 0);

/**
 * Meta vs. ejecutado por mes (suma de categorías) y % de avance acumulado.
 * El acumulado solo cuenta meses con ejecución (los meses sin dato no se tratan como cero).
 * Devuelve null si no hay ninguna meta ni ejecución.
 */
export function metaEjecutadoMensual(filas) {
  const porMes = new Map();
  (filas || []).forEach((r) => {
    const m = porMes.get(r.mes) || { mes: r.mes, nombre: r.nombre_mes || `M${r.mes}`, metas: [], ejec: [] };
    if (r.meta != null) m.metas.push(r.meta);
    if (r.ejecutado != null) m.ejec.push(r.ejecutado);
    porMes.set(r.mes, m);
  });
  const meses = [...porMes.values()].sort((a, b) => a.mes - b.mes).map((m) => ({
    mes: m.mes,
    nombre: m.nombre,
    meta: m.metas.length ? suma(m.metas) : null,
    ejecutado: m.ejec.length ? suma(m.ejec) : null,
  }));
  if (!meses.some((m) => m.meta != null || m.ejecutado != null)) return null;
  let am = 0; let ae = 0;
  meses.forEach((m) => {
    if (m.ejecutado != null) {
      am += m.meta ?? 0; ae += m.ejecutado;
      m.acumPct = am > 0 ? (ae / am) * 100 : null;
    } else m.acumPct = null;
  });
  return meses;
}

/** Totales del embudo de captación; null si no hay interesados registrados (todos 0). */
export function embudoCaptacion(filas) {
  const leads = suma((filas || []).map((r) => r.leads));
  const inscritos = suma((filas || []).map((r) => r.inscritos));
  return { leads, inscritos, hayLeads: leads > 0, conversion: leads > 0 ? (inscritos / leads) * 100 : null };
}

/** Quita la numeración inicial de una pregunta de encuesta («1. …»). */
export const sinNumeracion = (t) => String(t ?? '').replace(/^\s*\d+\s*[.)]\s*/, '').trim();

/** Primera letra en mayúscula y el resto en minúscula (los textos de encuesta vienen en versales). */
export function frase(t) {
  const s = String(t ?? '').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Ordena las preguntas por satisfacción ascendente y toma las `n` más bajas, con nombres únicos. */
export function peoresPreguntas(filas, n = 8) {
  const vistos = new Map();
  return [...(filas || [])]
    .filter((r) => r.pct_satisfaccion != null && !r.muestra_insuficiente)
    .sort((a, b) => a.pct_satisfaccion - b.pct_satisfaccion)
    .slice(0, n)
    .map((r) => {
      const base = frase(sinNumeracion(r.pregunta)) || 'Pregunta sin texto';
      const veces = (vistos.get(base) || 0) + 1;
      vistos.set(base, veces);
      return { nombre: veces > 1 ? `${base} (${veces})` : base, valor: r.pct_satisfaccion };
    });
}
