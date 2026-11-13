// Ejecutor mínimo de hooks para pruebas en Node sin DOM (F14-R1).
// Sustituye a React solo para los hooks que usan useRevealCampo, useRevealEstudiante,
// useLimpiarAlSalir y useCampoCensurado. Reproduce lo que importa: estado, efectos con
// dependencias, limpieza al cambiar dependencias y al desmontar.
let actual = null;

const cambio = (deps, prev) =>
  !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]));

export const hooks = {
  useState(inicial) {
    const h = actual;
    const i = h.i++;
    if (!h.slots[i]) {
      const slot = { v: typeof inicial === 'function' ? inicial() : inicial };
      slot.set = (nuevo) => {
        slot.v = typeof nuevo === 'function' ? nuevo(slot.v) : nuevo;
        if (h.desmontado) return;
        if (h.renderizando) h.sucio = true;
        else h.renderizar();
      };
      h.slots[i] = slot;
    }
    return [h.slots[i].v, h.slots[i].set];
  },
  useRef(inicial) {
    const h = actual;
    const i = h.i++;
    if (!h.slots[i]) h.slots[i] = { current: inicial };
    return h.slots[i];
  },
  useCallback(fn, deps) {
    const h = actual;
    const i = h.i++;
    if (cambio(deps, h.slots[i])) h.slots[i] = { fn, deps };
    return h.slots[i].fn;
  },
  useMemo(fn, deps) {
    const h = actual;
    const i = h.i++;
    if (cambio(deps, h.slots[i])) h.slots[i] = { v: fn(), deps };
    return h.slots[i].v;
  },
  useEffect(fn, deps) {
    const h = actual;
    h.pendientes.push({ k: h.e++, fn, deps });
  },
  useId() {
    const h = actual;
    const i = h.i++;
    if (!h.slots[i]) h.slots[i] = { id: `id${h.id}-${i}` };
    return h.slots[i].id;
  },
  useSyncExternalStore(_suscribir, leer) {
    actual.i++;
    return leer();
  },
};

let contador = 0;

export function renderHook(fn) {
  const h = {
    id: ++contador, slots: [], efectos: [], i: 0, e: 0, pendientes: [],
    renderizando: false, sucio: false, desmontado: false, resultado: undefined,
  };
  h.renderizar = () => {
    do {
      h.sucio = false;
      h.i = 0; h.e = 0; h.pendientes = [];
      h.renderizando = true;
      const previo = actual;
      actual = h;
      try { h.resultado = fn(); } finally { actual = previo; h.renderizando = false; }
      h.pendientes.forEach(({ k, fn: efecto, deps }) => {
        const prev = h.efectos[k];
        if (!cambio(deps, prev)) return;
        if (prev && typeof prev.limpiar === 'function') prev.limpiar();
        const nuevo = { deps, limpiar: undefined };
        h.efectos[k] = nuevo; // antes de ejecutar: un setState dentro del efecto no debe repetirlo
        nuevo.limpiar = efecto();
      });
    } while (h.sucio && !h.desmontado);
  };
  h.renderizar();
  return {
    get resultado() { return h.resultado; },
    rerender: () => h.renderizar(),
    /** Desmonta: ejecuta las limpiezas de los efectos, como React. */
    desmontar() {
      h.desmontado = true;
      h.efectos.forEach((ef) => { if (ef && typeof ef.limpiar === 'function') ef.limpiar(); });
    },
    /** Vuelve a calcular el resultado con el estado que quedó, sin ejecutar efectos. Sirve para ver si la limpieza borró el valor. */
    inspeccionar() {
      h.i = 0; h.e = 0; h.pendientes = [];
      const previo = actual;
      actual = h;
      try { return fn(); } finally { actual = previo; }
    },
  };
}

/** Deja correr las promesas pendientes. */
export const vaciar = () => new Promise((r) => setTimeout(r, 0));
