// Sonidos de la interfaz sintetizados con Web Audio API (F14-A1).
// Sin archivos de audio ni licencias: cada evento es una secuencia corta de notas.
// Reglas: contexto perezoso, desbloqueo en el primer gesto, antirrebote, un sonido
// a la vez, preferencias en localStorage y no-op silencioso ante cualquier fallo.

export const CLAVE_PREFERENCIAS = 'gira_sonido_v1';
export const VOLUMEN_POR_DEFECTO = 0.4;
export const ANTIRREBOTE_MS = 250;
// Eventos que no se pierden por el antirrebote: un error y el cierre de sesion
// cortan el sonido previo y suenan siempre (F14-A3).
export const EVENTOS_PRIORITARIOS = Object.freeze(['tarea_error', 'logout']);

// Cada nota: f = frecuencia (Hz), t = inicio (s), d = duracion (s), tipo = forma de onda,
// g = ganancia relativa (0..1). La secuencia completa dura <= 0,7 s.
export const SECUENCIAS = Object.freeze({
  // Arpegio ascendente (do-mi-sol-do)
  login: [
    { f: 523.25, t: 0.0, d: 0.16, tipo: 'sine', g: 0.9 },
    { f: 659.25, t: 0.1, d: 0.16, tipo: 'sine', g: 0.9 },
    { f: 783.99, t: 0.2, d: 0.16, tipo: 'sine', g: 0.9 },
    { f: 1046.5, t: 0.3, d: 0.26, tipo: 'sine', g: 0.9 },
  ],
  // Arpegio descendente (sol-mi-do-sol grave), timbre triangular
  logout: [
    { f: 783.99, t: 0.0, d: 0.16, tipo: 'triangle', g: 0.9 },
    { f: 659.25, t: 0.1, d: 0.16, tipo: 'triangle', g: 0.9 },
    { f: 523.25, t: 0.2, d: 0.16, tipo: 'triangle', g: 0.9 },
    { f: 392.0, t: 0.3, d: 0.26, tipo: 'triangle', g: 0.9 },
  ],
  // Una nota breve y suave
  tarea_inicio: [{ f: 698.46, t: 0.0, d: 0.16, tipo: 'triangle', g: 0.7 }],
  // Dos notas ascendentes (quinta justa)
  tarea_ok: [
    { f: 659.25, t: 0.0, d: 0.16, tipo: 'sine', g: 0.9 },
    { f: 987.77, t: 0.12, d: 0.24, tipo: 'sine', g: 0.9 },
  ],
  // Tono grave doble
  tarea_error: [
    { f: 196.0, t: 0.0, d: 0.18, tipo: 'square', g: 0.5 },
    { f: 164.81, t: 0.2, d: 0.26, tipo: 'square', g: 0.5 },
  ],
  // Dos pitidos agudos iguales
  aviso_warning: [
    { f: 880.0, t: 0.0, d: 0.1, tipo: 'sawtooth', g: 0.4 },
    { f: 880.0, t: 0.16, d: 0.14, tipo: 'sawtooth', g: 0.4 },
  ],
  // Campanilla simple y corta
  aviso_info: [{ f: 1174.66, t: 0.0, d: 0.3, tipo: 'sine', g: 0.6 }],
});

export const EVENTOS = Object.freeze(Object.keys(SECUENCIAS));

const GANANCIA_NOTA = 0.3; // techo por nota antes de aplicar el volumen general
const ATAQUE_S = 0.01;

let ctx = null;
let nodoVolumen = null;
let desbloqueado = false;
let escuchasInstaladas = false;
let ultimaReproduccionMs = -Infinity;
let activos = []; // { osc, ganancia } del sonido en curso
let preferencias = null; // se carga de forma perezosa

// ---------- persistencia (todo en try/catch) ----------
const leerAlmacen = () => {
  try {
    return globalThis.localStorage?.getItem(CLAVE_PREFERENCIAS) ?? null;
  } catch {
    return null;
  }
};

const escribirAlmacen = (valor) => {
  try {
    globalThis.localStorage?.setItem(CLAVE_PREFERENCIAS, valor);
  } catch {
    /* sin almacenamiento: la preferencia vive solo en memoria */
  }
};

const acotarVolumen = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return VOLUMEN_POR_DEFECTO;
  return Math.min(1, Math.max(0, n));
};

const obtenerPreferencias = () => {
  if (preferencias) return preferencias;
  preferencias = { silenciado: false, volumen: VOLUMEN_POR_DEFECTO };
  try {
    const crudo = leerAlmacen();
    if (crudo) {
      const guardado = JSON.parse(crudo);
      if (guardado && typeof guardado === 'object') {
        preferencias = {
          silenciado: guardado.silenciado === true,
          volumen: 'volumen' in guardado ? acotarVolumen(guardado.volumen) : VOLUMEN_POR_DEFECTO,
        };
      }
    }
  } catch {
    /* JSON corrupto: se usan los valores por defecto */
  }
  return preferencias;
};

const guardarPreferencias = () => {
  const p = obtenerPreferencias();
  try {
    escribirAlmacen(JSON.stringify({ silenciado: p.silenciado, volumen: p.volumen }));
  } catch {
    /* no-op */
  }
};

export const setSilenciado = (valor) => {
  obtenerPreferencias().silenciado = Boolean(valor);
  if (preferencias.silenciado) detenerActivos();
  guardarPreferencias();
};

export const getSilenciado = () => obtenerPreferencias().silenciado;

export const setVolumen = (valor) => {
  obtenerPreferencias().volumen = acotarVolumen(valor);
  try {
    if (nodoVolumen?.gain) nodoVolumen.gain.value = preferencias.volumen;
  } catch {
    /* no-op */
  }
  guardarPreferencias();
};

export const getVolumen = () => obtenerPreferencias().volumen;

// ---------- contexto de audio ----------
const obtenerContexto = () => {
  if (ctx) return ctx;
  try {
    const Constructor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (typeof Constructor !== 'function') return null;
    ctx = new Constructor();
    nodoVolumen = ctx.createGain();
    nodoVolumen.gain.value = obtenerPreferencias().volumen;
    nodoVolumen.connect(ctx.destination);
  } catch {
    ctx = null;
    nodoVolumen = null;
  }
  return ctx;
};

const reanudar = (contexto) => {
  try {
    if (contexto.state === 'suspended' && typeof contexto.resume === 'function') {
      const promesa = contexto.resume();
      if (promesa && typeof promesa.catch === 'function') promesa.catch(() => {});
    }
  } catch {
    /* no-op */
  }
};

/** Crea/reanuda el contexto. Se llama solo desde un gesto del usuario. */
export const desbloquear = () => {
  try {
    const contexto = obtenerContexto();
    if (!contexto) return false;
    reanudar(contexto);
    desbloqueado = true;
    return true;
  } catch {
    return false;
  }
};

const alPrimerGesto = () => {
  desbloquear();
  quitarEscuchas();
};

const EVENTOS_GESTO = ['pointerdown', 'keydown'];

function quitarEscuchas() {
  try {
    if (typeof globalThis.removeEventListener !== 'function') return;
    EVENTOS_GESTO.forEach((e) => globalThis.removeEventListener(e, alPrimerGesto, true));
  } catch {
    /* no-op */
  }
}

/** Instala (una sola vez) los escuchas del primer gesto. */
export const instalarDesbloqueo = () => {
  if (escuchasInstaladas) return;
  try {
    if (typeof globalThis.addEventListener !== 'function') return;
    EVENTOS_GESTO.forEach((e) => globalThis.addEventListener(e, alPrimerGesto, true));
    escuchasInstaladas = true;
  } catch {
    /* no-op */
  }
};

// ---------- reproduccion ----------
function liberar({ osc, ganancia }) {
  try {
    osc.disconnect?.();
  } catch {
    /* no-op */
  }
  try {
    ganancia.disconnect?.();
  } catch {
    /* no-op */
  }
}

function detenerActivos() {
  const previos = activos;
  activos = [];
  previos.forEach((nodo) => {
    try {
      nodo.osc.stop();
    } catch {
      /* ya detenido */
    }
    liberar(nodo);
  });
}

const programarNota = (contexto, nota, ahora) => {
  const osc = contexto.createOscillator();
  const ganancia = contexto.createGain();
  const inicio = ahora + nota.t;
  const fin = inicio + nota.d;
  const pico = GANANCIA_NOTA * nota.g;

  osc.type = nota.tipo;
  osc.frequency.setValueAtTime(nota.f, inicio);
  ganancia.gain.setValueAtTime(0.0001, inicio);
  ganancia.gain.linearRampToValueAtTime(pico, inicio + ATAQUE_S);
  ganancia.gain.exponentialRampToValueAtTime(0.0001, fin);

  osc.connect(ganancia);
  ganancia.connect(nodoVolumen);

  const nodo = { osc, ganancia };
  osc.onended = () => {
    activos = activos.filter((n) => n !== nodo);
    liberar(nodo);
  };
  activos.push(nodo);

  osc.start(inicio);
  osc.stop(fin + 0.02);
};

/** Reproduce el evento indicado. Nunca lanza; devuelve true si programo sonido. */
export const reproducir = (evento) => {
  try {
    const secuencia = SECUENCIAS[evento];
    if (!secuencia) return false;
    const p = obtenerPreferencias();
    if (p.silenciado || p.volumen <= 0) return false;

    const ahora = Date.now();
    if (!EVENTOS_PRIORITARIOS.includes(evento) && ahora - ultimaReproduccionMs < ANTIRREBOTE_MS) return false;

    const contexto = obtenerContexto();
    if (!contexto || !nodoVolumen) return false;
    if (contexto.state === 'suspended') {
      reanudar(contexto);
      // Sin gesto previo el navegador mantiene el contexto suspendido: no se encola nada.
      if (!desbloqueado) return false;
    }

    ultimaReproduccionMs = ahora;
    detenerActivos(); // un sonido a la vez
    const base = contexto.currentTime || 0;
    secuencia.forEach((nota) => programarNota(contexto, nota, base));
    return true;
  } catch {
    detenerActivos();
    return false;
  }
};

/** Solo para pruebas: restablece el estado interno del modulo. */
export const _reiniciarParaPruebas = () => {
  quitarEscuchas();
  detenerActivos();
  ctx = null;
  nodoVolumen = null;
  desbloqueado = false;
  escuchasInstaladas = false;
  ultimaReproduccionMs = -Infinity;
  preferencias = null;
};

instalarDesbloqueo();
