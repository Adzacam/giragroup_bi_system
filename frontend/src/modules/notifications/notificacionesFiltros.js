/** Lógica pura de la página de notificaciones: tipo, fecha, enlace profundo y paginación. */

export const FILAS_POR_PAGINA = 20;

export const PERIODOS = [
  { valor: 'hoy', etiqueta: 'Hoy', dias: 1 },
  { valor: '7d', etiqueta: 'Últimos 7 días', dias: 7 },
  { valor: '30d', etiqueta: 'Últimos 30 días', dias: 30 },
];

/** Etiqueta legible de un tipo (la categoría que trae la API) en sentence case. */
export function etiquetaTipo(categoria) {
  const t = String(categoria ?? '').trim().toLowerCase();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

/** Tipos distintos presentes en los avisos, como opciones de BarraFiltros. */
export function opcionesTipo(notificaciones = []) {
  const vistos = new Map();
  (Array.isArray(notificaciones) ? notificaciones : []).forEach((n) => {
    const clave = String(n?.category ?? '').trim();
    if (clave && !vistos.has(clave)) vistos.set(clave, etiquetaTipo(clave));
  });
  return [...vistos.entries()]
    .map(([valor, etiqueta]) => ({ valor, etiqueta }))
    .sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es'));
}

function fechaDe(n) {
  const d = new Date(n?.created_at || n?.timestamp || '');
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Aplica tipo y período. `ahora` es inyectable para pruebas. */
export function filtrarPorTipoYFecha(notificaciones = [], { tipo = '', periodo = '' } = {}, ahora = new Date()) {
  let lista = Array.isArray(notificaciones) ? notificaciones : [];
  if (tipo) lista = lista.filter((n) => String(n?.category ?? '').trim() === tipo);
  const p = PERIODOS.find((x) => x.valor === periodo);
  if (p) {
    const inicio = new Date(ahora);
    inicio.setHours(0, 0, 0, 0);
    inicio.setDate(inicio.getDate() - (p.dias - 1));
    lista = lista.filter((n) => {
      const d = fechaDe(n);
      return d && d >= inicio;
    });
  }
  return lista;
}

/** Enlace profundo: solo rutas internas ("/algo"), nunca "//host" ni esquemas. */
export function enlaceProfundo(n) {
  const l = typeof n?.link === 'string' ? n.link.trim() : '';
  return l.startsWith('/') && !l.startsWith('//') ? l : null;
}

export function paginar(lista = [], pagina = 1, filas = FILAS_POR_PAGINA) {
  const total = lista.length;
  const totalPaginas = Math.max(1, Math.ceil(total / filas));
  const actual = Math.min(Math.max(1, pagina), totalPaginas);
  return { items: lista.slice((actual - 1) * filas, actual * filas), pagina: actual, totalPaginas, total };
}
