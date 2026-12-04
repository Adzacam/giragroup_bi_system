// V1.1-D2: lógica pura de la vista de cartera. Ninguna cifra se inventa: todo sale del endpoint.
export const TOLERANCIA = 0.01;

const num = (v) => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** Fila del estado pedido (sin distinguir mayúsculas ni tildes); null si la fuente no lo trae. */
export function filaEstado(porEstado, estado) {
  return (porEstado || []).find((e) => norm(e.estado_cartera) === norm(estado)) || null;
}

/** Deuda del estado, o null si no viene («Sin dato»). */
export const deudaEstado = (porEstado, estado) => num(filaEstado(porEstado, estado)?.deuda);

/** % de la cartera que está en mora (1 decimal); null si falta la mora o el total no es positivo. */
export function pctMora(porEstado, totalDeuda) {
  const mora = deudaEstado(porEstado, 'Mora');
  const total = num(totalDeuda);
  if (mora === null || total === null || total <= 0) return null;
  return Math.round((mora / total) * 1000) / 10;
}

/** Suma de la deuda de los estados y si coincide con el total (tolerancia 0,01). */
export function reconciliar(porEstado, totalDeuda) {
  const suma = (porEstado || []).reduce((s, e) => s + (num(e.deuda) || 0), 0);
  const total = num(totalDeuda);
  const ok = total !== null && Math.abs(suma - total) <= TOLERANCIA;
  return { suma, total, ok, diferencia: total === null ? null : suma - total };
}

/** Datos de BarraApilada100: una fila con un segmento por estado (valor = deuda). */
export function itemsEstado(porEstado, nombre = 'Cartera') {
  const tramos = (porEstado || [])
    .filter((e) => num(e.deuda) !== null)
    .map((e) => ({ nombre: e.estado_cartera, valor: Number(e.deuda) }));
  return tramos.length ? [{ nombre, tramos }] : [];
}

/** Datos de BarraApilada100 por tramos de antigüedad; vacío mientras `tramos` sea null. */
export function itemsTramos(tramos) {
  if (!Array.isArray(tramos) || !tramos.length) return [];
  const t = tramos.map((r) => ({
    nombre: String(r.tramo ?? r.nombre ?? ''),
    valor: Number(r.deuda ?? r.valor ?? 0),
  })).filter((r) => r.nombre);
  return t.length ? [{ nombre: 'Antigüedad de la mora', tramos: t }] : [];
}

/** Filas de TopNBarras por escuela (deuda), con color de escuela. */
export const itemsEscuela = (porEscuela, colorDe) =>
  (porEscuela || []).filter((e) => num(e.deuda) !== null)
    .map((e) => ({ nombre: e.escuela, valor: Number(e.deuda), color: colorDe(e.escuela) }));

/** % del total de la cartera que representa una deuda; null si no hay total. */
export const pctDelTotal = (deuda, total) => {
  const t = num(total); const d = num(deuda);
  return t && t > 0 && d !== null ? (d / t) * 100 : null;
};

/** Máscara local de nombre cuando el servidor no manda `nombre_enmascarado`: nunca muestra el nombre. */
export const mascaraNombre = (nombre) =>
  String(nombre || '').split(/\s+/).filter(Boolean).map((p) => `${p[0]}•••`).join(' ') || 'Sin nombre';
