// V1.1-A3: formato numérico en español compartido por la biblioteca de tablero.
// Las tasas (unidad 'porcentaje') se muestran tal cual; esta biblioteca nunca las suma.
const nf = (decimales) => new Intl.NumberFormat('es', { minimumFractionDigits: decimales, maximumFractionDigits: decimales });

export function formatearNumero(valor, { unidad = 'numero', decimales } = {}) {
  if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return 'Sin dato';
  const n = Number(valor);
  const d = decimales ?? (unidad === 'porcentaje' ? 1 : Number.isInteger(n) ? 0 : 1);
  const base = nf(d).format(n);
  if (unidad === 'porcentaje') return `${base} %`;
  if (unidad === 'moneda') return `Bs ${base}`;
  return base;
}

/** Con signo explícito: +1.200 / −800 (el signo menos tipográfico evita confundirlo con un guion). */
export function formatearConSigno(valor, opciones = {}) {
  if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return 'Sin dato';
  const n = Number(valor);
  const texto = formatearNumero(Math.abs(n), opciones);
  if (n > 0) return `+${texto}`;
  if (n < 0) return `\u2212${texto}`;
  return texto;
}

/** Colores de apoyo: solo variables de v2-tokens.css. */
export const TONO_VAR = {
  ok: 'var(--v2-tab-ok)',
  warn: 'var(--v2-tab-warn)',
  bad: 'var(--v2-tab-bad)',
  neutro: 'var(--v2-tab-text-muted)',
};

export const NAVY = [1, 2, 3, 4, 5].map((n) => `var(--v2-seq-navy-${n})`);
export const CAT = [1, 2, 3, 4, 5, 6].map((n) => `var(--v2-cat-${n})`);

export function clasePersonalizada(...partes) {
  return partes.filter(Boolean).join(' ');
}
