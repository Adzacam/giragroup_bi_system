/**
 * A6.1 - instrumentación del cambio de sección (solo en desarrollo).
 * Marca `gira:nav:inicio` al pedir la navegación y `gira:nav:fin` cuando la ruta
 * nueva ya pintó; mide `gira:nav`. Criterio: duration < 300 ms con caché caliente.
 * Leer en consola:  performance.getEntriesByName('gira:nav').map(e => [e.detail?.ruta, e.duration])
 */
const ES_DEV = typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV);
const INICIO = 'gira:nav:inicio';
const FIN = 'gira:nav:fin';
let pendiente = false;

const hayPerf = () => typeof performance !== 'undefined' && typeof performance.mark === 'function';

export function marcarInicioNavegacion(ruta) {
  if (!ES_DEV || !hayPerf()) return;
  performance.clearMarks(INICIO);
  performance.mark(INICIO, { detail: { ruta } });
  pendiente = true;
}

export function marcarFinNavegacion(ruta) {
  if (!ES_DEV || !hayPerf() || !pendiente) return;
  pendiente = false;
  const fin = () => {
    try {
      performance.clearMarks(FIN);
      performance.mark(FIN, { detail: { ruta } });
      performance.measure('gira:nav', { start: INICIO, end: FIN, detail: { ruta } });
    } catch { /* sin soporte: se ignora */ }
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(fin));
  else fin();
}
