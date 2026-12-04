/**
 * Avisos de GiraGroup BI sobre sileo, en dos zonas.
 *
 * Decision del spike F14-A2 (sileo 0.1.5): la libreria admite `position` por
 * aviso y un solo <Toaster> dibuja una seccion por cada posicion activa. Por
 * eso NO hay pila propia: las dos zonas son posiciones de sileo.
 *   - zona aviso: arriba al centro (resultados, errores, informacion).
 *   - zona carga: abajo a la derecha (tareas en curso).
 * Esta capa solo agrega lo que sileo no trae: tope de 3 por zona (al llegar el
 * 4to sale el mas antiguo), un aviso por id, duraciones por estado (exito 8 s,
 * error y carga hasta cerrar) y la descripcion abierta mientras el aviso vive.
 * La opcion `position` que pasen los llamadores se ignora: manda la zona.
 */
import { createElement } from 'react';
import { sileo } from 'sileo';

export const ZONAS = { aviso: 'top-center', carga: 'bottom-right' };
export const MAX_POR_ZONA = 3;
export const MAX_VISIBLE_TOASTS = MAX_POR_ZONA;
export const DURACION_EXITO_MS = 8000;

// sileo no abre la descripcion si la duracion es 0 o null; un valor muy largo
// (unos 23 dias, por debajo del limite de setTimeout) equivale a "hasta cerrar".
const PERSISTENTE_MS = 2_000_000_000;
const EXPANDIR_MS = 150;
// sileo quita el aviso por id 600 ms despues de cerrarlo; un aviso nuevo con el
// mismo id en ese lapso seria borrado por ese temporizador.
const SALIDA_SILEO_MS = 700;

const DEFAULT_OPTIONS = {
  roundness: 16,
  styles: {
    title: 'sileo-title',
    description: 'sileo-desc',
    badge: 'sileo-badge',
    button: 'sileo-btn',
  },
};

// A7: con prefers-reduced-motion los avisos de sileo no animan (una sola hoja, solo en navegador).
const inyectarMovimientoReducido = () => {
  if (typeof document === 'undefined' || document.getElementById('gira-avisos-movimiento')) return;
  const estilo = document.createElement('style');
  estilo.id = 'gira-avisos-movimiento';
  estilo.textContent = '@media (prefers-reduced-motion: reduce){[data-sileo-toast],[data-sileo-toast] *{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}';
  document.head.appendChild(estilo);
};

let siguienteId = 0;
const activos = { aviso: [], carga: [] }; // ids, del mas antiguo al mas nuevo
const zonaDe = new Map();
const temporizadores = new Map();
const recienCerrados = new Set();
const taskToastMap = new Map(); // tarea_id -> { toastId, type, title, etapa, porcentaje, description }

let bulkDeleteCount = 0;
let bulkDeleteTimer = null;

const iconoCarga = () =>
  createElement(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: 16,
      height: 16,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 2.4,
      strokeLinecap: 'round',
      'aria-hidden': true,
      'data-sileo-icon': 'spin',
    },
    createElement('path', { d: 'M21 12a9 9 0 1 1-6.219-8.56' })
  );

const resolveToastFill = () => {
  if (typeof document === 'undefined') return '#0C1E33';
  const cssFill = getComputedStyle(document.documentElement).getPropertyValue('--color-toast-background').trim();
  if (cssFill) return cssFill;
  return document.documentElement.getAttribute('data-theme') === 'dark' ? '#161920' : '#0C1E33';
};

const quitar = (id) => {
  const timer = temporizadores.get(id);
  if (timer) {
    clearTimeout(timer);
    temporizadores.delete(id);
  }
  const zona = zonaDe.get(id);
  if (zona) {
    const idx = activos[zona].indexOf(id);
    if (idx !== -1) activos[zona].splice(idx, 1);
    zonaDe.delete(id);
  }
  for (const [k, v] of taskToastMap.entries()) {
    if (v.toastId === id) taskToastMap.delete(k);
  }
};

const cerrarEnSileo = (id) => {
  recienCerrados.add(id);
  setTimeout(() => recienCerrados.delete(id), SALIDA_SILEO_MS);
  sileo.dismiss(id);
};

const idLibre = (id) => {
  const base = id || `gira-aviso-${Date.now()}-${++siguienteId}`;
  return recienCerrados.has(base) ? `${base}~${++siguienteId}` : base;
};

/** Anota el aviso en su zona y expulsa al mas antiguo si ya hay 3. */
const registrar = (id, zona, duracionMs) => {
  quitar(id);
  while (activos[zona].length >= MAX_POR_ZONA) {
    const viejo = activos[zona][0];
    quitar(viejo);
    cerrarEnSileo(viejo);
  }
  activos[zona].push(id);
  zonaDe.set(id, zona);
  if (Number.isFinite(duracionMs)) {
    temporizadores.set(id, setTimeout(() => quitar(id), duracionMs + 100));
  }
};

const resolverZona = (method, opts) => {
  if (opts.zona === 'carga' || opts.zona === 'aviso') return opts.zona;
  return method === 'loading' || opts.type === 'loading' ? 'carga' : 'aviso';
};

/** Duracion en ms para el aviso, o Infinity si permanece hasta cerrar. */
const resolverDuracion = (method, opts, zona) => {
  const pedida = typeof opts.duration === 'number' ? opts.duration : undefined;
  if (method === 'error') return Infinity;
  if (zona === 'carga') return pedida > 0 ? pedida : Infinity;
  if (pedida === 0 || opts.duration === null) return Infinity;
  return pedida ?? DURACION_EXITO_MS;
};

const construirOpciones = (method, opts = {}, zonaForzada) => {
  const { styles, zona: _zona, position: _position, ...rest } = opts;
  const zona = zonaForzada || resolverZona(method, opts);
  const id = idLibre(opts.id);
  const duracion = resolverDuracion(method, opts, zona);
  const persistente = !Number.isFinite(duracion);
  const duration = persistente ? PERSISTENTE_MS : duracion;

  let { button } = opts;
  if (method === 'error') {
    const original = button;
    button = original
      ? { ...original, onClick: () => { try { original.onClick?.(); } finally { sileoToast.dismiss(id); } } }
      : { title: 'Cerrar', onClick: () => sileoToast.dismiss(id) };
  }

  const autopilot =
    opts.autopilot && typeof opts.autopilot === 'object'
      ? opts.autopilot
      : opts.autopilot === false && zona === 'aviso'
        ? false
        : { expand: EXPANDIR_MS, collapse: duration };

  const options = {
    ...DEFAULT_OPTIONS,
    fill: resolveToastFill(),
    ...rest,
    id,
    position: ZONAS[zona],
    duration,
    autopilot,
    styles: { ...DEFAULT_OPTIONS.styles, ...(styles || {}) },
  };
  if (button) options.button = button;
  return { options, id, zona, duracion };
};

const showManaged = (method, opts = {}) => {
  inyectarMovimientoReducido();
  const { options, id, zona, duracion } = construirOpciones(method, opts);
  registrar(id, zona, duracion);
  sileo[method](options);
  return id;
};

const formatTaskDescription = ({ etapa, porcentaje, description }) => {
  const pctNum = porcentaje != null && Number.isFinite(Number(porcentaje)) ? Math.round(Number(porcentaje)) : null;
  const stageText = etapa || '';
  if (pctNum != null && stageText) return `${pctNum} % · ${stageText}`;
  if (pctNum != null) return `${pctNum} % completado`;
  return stageText || description || 'Procesando…';
};

const ESTADOS_FINALES = ['success', 'error', 'warning'];

export const sileoToast = {
  success: ({ title, description, ...opts } = {}) => showManaged('success', { title, description, ...opts }),
  error: ({ title, description, ...opts } = {}) => showManaged('error', { title, description, ...opts }),
  warning: ({ title, description, ...opts } = {}) => showManaged('warning', { title, description, ...opts }),
  info: ({ title, description, ...opts } = {}) => showManaged('info', { title, description, ...opts }),
  action: ({ title, description, button, ...opts } = {}) => showManaged('action', { title, description, button, ...opts }),
  icon: ({ title, description, icon, ...opts } = {}) => showManaged('show', { title, description, icon, ...opts }),

  /**
   * Un unico aviso por `tarea_id`. En curso vive en la zona carga (abajo a la
   * derecha) y se actualiza en su sitio; al terminar pasa a la zona aviso.
   */
  upsertTask: (tareaId, { type = 'show', title, etapa, porcentaje, description, ...opts } = {}) => {
    const key = String(tareaId);
    const resolvedDesc = description ?? formatTaskDescription({ etapa, porcentaje });
    const final = ESTADOS_FINALES.includes(type);
    // Si el aviso de la tarea sigue activo se reutiliza su id (aunque haya llevado sufijo tras un cierre).
    const previo = taskToastMap.get(key)?.toastId;
    const id = previo && zonaDe.has(previo) ? previo : `dataops-tarea-${key}`;
    const base = { id, title, description: resolvedDesc, ...opts };

    const toastId = final
      ? showManaged(type, { ...base, zona: opts.zona || 'aviso' })
      : showManaged('show', {
          type: 'action',
          icon: opts.icon ?? iconoCarga(),
          ...base,
          zona: opts.zona || 'carga',
        });

    if (final) {
      taskToastMap.delete(key);
    } else {
      taskToastMap.set(key, { toastId, type, title, etapa, porcentaje, description: resolvedDesc });
    }
    return toastId;
  },

  /** Resume eliminaciones en bloque en un solo aviso ("N lotes eliminados"). */
  bulkDeleteSummary: (count, { entity = 'lote', plural = 'lotes', description = 'El historial se ha actualizado.', ...opts } = {}) => {
    const n = Math.max(1, Number(count) || 1);
    const label = n === 1 ? `${n} ${entity} eliminado` : `${n} ${plural} eliminados`;
    return showManaged('success', { title: label, description, ...opts });
  },

  queueBulkDelete: (opts = {}) => {
    bulkDeleteCount += 1;
    if (bulkDeleteTimer) clearTimeout(bulkDeleteTimer);
    bulkDeleteTimer = setTimeout(() => {
      const total = bulkDeleteCount;
      bulkDeleteCount = 0;
      bulkDeleteTimer = null;
      sileoToast.bulkDeleteSummary(total, opts);
    }, 50);
  },

  /** La carga va abajo a la derecha; el resultado pasa arriba al centro. */
  promise: (promise, { loading, success, error, action, ...opts } = {}) => {
    const cargando = construirOpciones('loading', { ...loading, type: 'loading', zona: 'carga' }, 'carga');
    registrar(cargando.id, 'carga', Infinity);

    const envolver = (method, target) => {
      if (!target) return target;
      const armar = (datos) => construirOpciones(method, { ...datos, id: cargando.id }, 'aviso').options;
      return typeof target === 'function' ? (data) => armar(target(data)) : armar(target);
    };

    const p = sileo.promise(promise, {
      ...opts,
      position: ZONAS.carga,
      loading: cargando.options,
      success: envolver('success', success),
      error: envolver('error', error),
      ...(action ? { action: envolver('action', action) } : {}),
    });

    // Al terminar sileo mueve el aviso a la zona aviso; aqui se mueve la cuenta.
    const mover = (exito) => () => {
      if (zonaDe.get(cargando.id) === 'carga') registrar(cargando.id, 'aviso', exito ? DURACION_EXITO_MS : Infinity);
    };
    Promise.resolve(p).then(mover(true), mover(false));
    return p;
  },

  dismiss: (id) => {
    if (!id) return;
    quitar(id);
    cerrarEnSileo(id);
  },

  clear: (position) => {
    for (const zona of Object.keys(activos)) {
      if (position && ZONAS[zona] !== position) continue;
      for (const id of [...activos[zona]]) quitar(id);
    }
    if (!position) {
      for (const timer of temporizadores.values()) clearTimeout(timer);
      temporizadores.clear();
      taskToastMap.clear();
      if (bulkDeleteTimer) {
        clearTimeout(bulkDeleteTimer);
        bulkDeleteTimer = null;
      }
      bulkDeleteCount = 0;
    }
    sileo.clear(position);
  },

  getActiveToastsState: () => ({
    visibleCount: activos.aviso.length + activos.carga.length,
    overflowCount: 0,
    zonas: { aviso: activos.aviso.length, carga: activos.carga.length },
    ids: { aviso: [...activos.aviso], carga: [...activos.carga] },
    taskCount: taskToastMap.size,
    tasks: Array.from(taskToastMap.entries()).map(([id, v]) => ({ tarea_id: id, ...v })),
  }),
};

export const confirmar = ({ title, description, confirmText = 'Confirmar' } = {}) =>
  new Promise((resolve) => {
    let resuelto = false;
    const fin = (v) => { if (!resuelto) { resuelto = true; resolve(v); } };
    const id = idLibre(`gira-confirmar-${++siguienteId}`);
    showManaged('action', {
      id, title, description, duration: 15000,
      button: { title: confirmText, onClick: () => { fin(true); sileoToast.dismiss(id); } },
    });
    setTimeout(() => fin(false), 15500);
  });

export { sileo };
export default sileoToast;
