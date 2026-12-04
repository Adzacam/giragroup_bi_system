// V1.1-D3: lógica pura de la vista de recaudación (sin React). Ninguna cifra se inventa ni se estima.
import { MESES_CORTOS } from '../area/consultas';

/** % de cobro = cobrado / facturado × 100 con 1 decimal. null si falta alguno o si facturado es 0. */
export function pctCobro(cobrado, facturado) {
  if (cobrado == null || facturado == null) return null;
  const c = Number(cobrado);
  const f = Number(facturado);
  if (Number.isNaN(c) || Number.isNaN(f) || f === 0) return null;
  return Math.round((c / f) * 1000) / 10;
}

/** «Ene 2025». */
export function etiquetaMes(gestion, mes) {
  const m = MESES_CORTOS[Number(mes) - 1] ?? String(mes ?? '');
  return gestion != null ? `${m} ${gestion}` : m;
}

/** Serie mensual en orden cronológico (gestión, mes). `hayFacturado` solo si algún mes trae el dato. */
export function serieMensual(porMes) {
  const filas = [...(porMes || [])].sort((a, b) => (Number(a.gestion) - Number(b.gestion)) || (Number(a.mes) - Number(b.mes)));
  return {
    etiquetas: filas.map((f) => etiquetaMes(f.gestion, f.mes)),
    cobrado: filas.map((f) => (f.cobrado == null ? null : Number(f.cobrado))),
    deuda: filas.map((f) => (f.deuda == null ? null : Number(f.deuda))),
    facturado: filas.map((f) => (f.facturado == null ? null : Number(f.facturado))),
    hayFacturado: filas.some((f) => f.facturado != null),
  };
}

/** Minúsculas y sin tildes, para comparar texto. */
export const normalizarTexto = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Filtro local por texto del nombre del programa. */
export function filtrarProgramas(filas, texto) {
  const q = normalizarTexto(texto);
  if (!q) return filas || [];
  return (filas || []).filter((f) => normalizarTexto(f.programa).includes(q));
}

/** Programa de la faceta que coincide exactamente (sin tildes ni mayúsculas) con el texto; null si no hay. */
export function programaExacto(programas, texto) {
  const q = normalizarTexto(texto);
  if (!q) return null;
  return (programas || []).find((p) => normalizarTexto(p) === q) ?? null;
}

/**
 * Filas de la tabla por programa. La API no entrega escuela ni tipo por programa: se muestra el del filtro activo o «—».
 */
export function filasTabla(porPrograma, filtros = {}) {
  return (porPrograma || []).map((f, i) => ({
    id: `${f.programa ?? 'sin'}-${i}`,
    gestion: filtros.gestion || 'Todas',
    programa: f.programa ?? 'Sin programa',
    escuela: filtros.escuela || '—',
    tipo: filtros.tipo || '—',
    facturado: f.facturado ?? null,
    cobrado: f.cobrado ?? null,
    deuda: f.deuda ?? null,
    pct: pctCobro(f.cobrado, f.facturado),
  }));
}
