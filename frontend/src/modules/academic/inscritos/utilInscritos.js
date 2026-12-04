// V1.1-E1: lógica pura de la vista de estudiantes inscritos. Ninguna cifra propia: todo sale del endpoint.
export const K_MIN = 5;

export const clave = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

export const sumaQ = (filas = []) => (filas || []).reduce((s, f) => s + (Number(f?.q) || 0), 0);

/** Σ q de un bloque contra su base y contra el total de registros. */
export function reconciliar(bloque, totalRegistros) {
  const suma = sumaQ(bloque?.filas);
  const base = bloque?.base ?? null;
  const ok = base != null && suma === Number(base) && (totalRegistros == null || suma === Number(totalRegistros));
  return { ok, suma, base, total: totalRegistros ?? null };
}

/** Porcentaje de una etiqueta del bloque (el del endpoint; si falta, q ÷ base). null si la etiqueta no viene. */
export function pctDe(bloque, etiqueta) {
  const f = (bloque?.filas || []).find((x) => clave(x.etiqueta) === clave(etiqueta));
  if (!f) return null;
  if (f.pct != null) return Number(f.pct);
  return bloque?.base ? Math.round((f.q / bloque.base) * 1000) / 10 : null;
}

export function pctFila(fila, etiqueta) {
  const e = (fila?.estado_academico || []).find((x) => clave(x.etiqueta) === clave(etiqueta));
  return e && e.pct != null ? Number(e.pct) : null;
}

/** Una sola fila apilada con los estados de un bloque. */
export function itemsBloque(nombre, bloque) {
  const tramos = (bloque?.filas || []).filter((f) => Number(f.q) > 0).map((f) => ({ nombre: f.etiqueta, valor: Number(f.q) }));
  return tramos.length ? [{ nombre, tramos }] : [];
}

/** Una fila apilada por gestión con su estado académico. */
export function itemsGestion(filas = []) {
  return (filas || [])
    .map((g) => ({
      nombre: String(g.etiqueta),
      tramos: (g.estado_academico || []).filter((e) => Number(e.q) > 0).map((e) => ({ nombre: e.etiqueta, valor: Number(e.q) })),
    }))
    .filter((it) => it.tramos.length);
}

export const itemsTop = (filas = []) => (filas || []).map((f) => ({ nombre: f.etiqueta, valor: Number(f.q) || 0 }));

export const itemsDona = (filas = []) => (filas || []).map((f) => ({ nombre: f.etiqueta, valor: Number(f.q) || 0 }));

export function itemsEscuela(filas = [], colorFn) {
  return (filas || []).map((f) => ({ nombre: f.etiqueta, valor: Number(f.registros) || 0, color: colorFn ? colorFn(f.etiqueta) : undefined }));
}

/** Porcentaje con 1 decimal y su base visible: «76,2 % de 23.773 registros». */
export function textoPctBase(pct, base, unidad = 'registros') {
  if (pct == null) return 'Sin dato';
  const p = new Intl.NumberFormat('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(pct);
  const b = base == null ? '' : ` de ${new Intl.NumberFormat('es').format(base)} ${unidad}`;
  return `${p} %${b}`;
}

/** Celdas con n menor al mínimo de agregación se muestran «< 5». */
export const celdaK = (n, fmt = (x) => new Intl.NumberFormat('es').format(x)) => (n == null ? '—' : Number(n) < K_MIN ? `< ${K_MIN}` : fmt(n));

export function etiquetasPorBloque(estados = {}) {
  const r = {};
  for (const k of ['academico', 'arca', 'tutoria', 'resultado']) r[k] = (estados?.[k]?.filas || []).map((f) => f.etiqueta);
  return r;
}
