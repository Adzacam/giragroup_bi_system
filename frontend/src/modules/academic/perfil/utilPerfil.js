// V1.1-E2: lógica pura del perfil demográfico. Solo agregados; k-anonimato (k_min del endpoint).
import { formatearNumero } from '../../../components/tablero';

export const K_MIN_DEFECTO = 5;

export const DIMENSIONES = [
  { clave: 'genero', titulo: 'Género' },
  { clave: 'rango_etario', titulo: 'Rango etario' },
  { clave: 'ciudad', titulo: 'Ciudad' },
  { clave: 'nivel_academico', titulo: 'Nivel académico' },
  { clave: 'ocupacion', titulo: 'Ocupación' },
];

export const ACCION_SIN_DATO = 'Se mostrará cuando la fuente traiga este dato';
export const MOTIVO_DEFECTO = 'La fuente no devolvió datos de esta dimensión.';

/** E2.1: una celda con menos de k estudiantes nunca muestra su número: devuelve «< k». */
export function celdaK(n, kMin = K_MIN_DEFECTO) {
  const k = Number(kMin) > 0 ? Number(kMin) : K_MIN_DEFECTO;
  if (n == null || Number.isNaN(Number(n))) return '—';
  if (Number(n) < k) return `< ${k}`;
  return formatearNumero(Number(n), { unidad: 'numero', decimales: 0 });
}

/** ¿La fila debe ocultarse? (n < k o marcada por el endpoint). */
export function esSuprimida(fila, kMin = K_MIN_DEFECTO) {
  if (!fila) return true;
  if (fila.suprimida === true || fila.suprimido === true || fila.oculta === true) return true;
  const k = Number(kMin) > 0 ? Number(kMin) : K_MIN_DEFECTO;
  return Number(fila.n) < k;
}

/** Porcentaje de la fila: el del endpoint si viene; si no, n ÷ con_dato × 100 (1 decimal). */
export function pctFila(fila, conDato) {
  if (fila?.pct != null) return Number(fila.pct);
  if (!conDato) return null;
  return Math.round((Number(fila.n) / Number(conDato)) * 1000) / 10;
}

/** Separa una dimensión en filas visibles (con n y %) y filas suprimidas (solo etiqueta). */
export function prepararDimension(dim, kMin) {
  const k = dim?.k_min ?? kMin ?? K_MIN_DEFECTO;
  const filas = Array.isArray(dim?.filas) ? dim.filas : [];
  const visibles = [];
  const suprimidas = [];
  for (const f of filas) {
    if (esSuprimida(f, k)) suprimidas.push({ nombre: String(f.etiqueta ?? '') });
    else visibles.push({ nombre: String(f.etiqueta ?? ''), valor: Number(f.n), pct: pctFila(f, dim?.con_dato) });
  }
  visibles.sort((a, b) => b.valor - a.valor);
  return { visibles, suprimidas, k, vacia: filas.length === 0, motivo: dim?.motivo || MOTIVO_DEFECTO, conDato: dim?.con_dato ?? 0, base: dim?.base ?? null };
}

export const dimensionesConDato = (dimensiones) => DIMENSIONES.filter((d) => (dimensiones?.[d.clave]?.con_dato ?? 0) > 0).length;
export const ningunaConDatos = (dimensiones) => DIMENSIONES.every((d) => !(dimensiones?.[d.clave]?.filas?.length));

/** Titulado / no titulado desde estados.arca: columna `estudiantes` (estudiantes distintos por estado). */
export function itemsTitulado(arca, kMin) {
  const filas = arca?.filas || [];
  const k = kMin ?? K_MIN_DEFECTO;
  const items = []; const suprimidas = [];
  for (const f of filas) {
    if (Number(f.estudiantes) < k) suprimidas.push({ nombre: String(f.etiqueta) });
    else items.push({ nombre: String(f.etiqueta), valor: Number(f.estudiantes) });
  }
  const suma = filas.reduce((s, f) => s + (Number(f.estudiantes) || 0), 0);
  return { items, suprimidas, suma };
}

/** Un estudiante con módulos en ambos estados se cuenta en los dos: la suma puede superar el total. */
export const sumaSuperaTotal = (suma, total) => total != null && suma > total;
