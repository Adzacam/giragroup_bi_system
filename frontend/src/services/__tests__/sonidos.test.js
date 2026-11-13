import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as sonidos from '../sonidos.js';

const EVENTOS = ['login', 'logout', 'tarea_inicio', 'tarea_ok', 'tarea_error', 'aviso_warning', 'aviso_info'];

// AudioContext simulado: registra cada oscilador creado.
let osciladores = [];
let contextos = [];

const crearParam = () => ({
  value: 0,
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn(),
});

class AudioContextSimulado {
  constructor() {
    this.state = 'running';
    this.currentTime = 0;
    this.destination = {};
    this.resume = vi.fn(() => Promise.resolve());
    contextos.push(this);
  }
  createGain() {
    return { gain: crearParam(), connect: vi.fn(), disconnect: vi.fn() };
  }
  createOscillator() {
    const osc = {
      type: 'sine',
      frequency: crearParam(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      onended: null,
    };
    osciladores.push(osc);
    return osc;
  }
}

const firma = (lista) =>
  lista.map((o) => `${o.type}:${o.frequency.setValueAtTime.mock.calls[0][0]}`).join('|');

const FECHA_BASE = new Date('2026-11-29T12:00:00Z');
let reloj = 0;
const avanzar = (ms) => {
  reloj += ms;
  vi.setSystemTime(new Date(FECHA_BASE.getTime() + reloj));
};

const almacenSimulado = () => {
  const datos = new Map();
  return {
    getItem: vi.fn((k) => (datos.has(k) ? datos.get(k) : null)),
    setItem: vi.fn((k, v) => datos.set(k, String(v))),
    removeItem: vi.fn((k) => datos.delete(k)),
    datos,
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  reloj = 0;
  vi.setSystemTime(FECHA_BASE);
  osciladores = [];
  contextos = [];
  globalThis.AudioContext = AudioContextSimulado;
  globalThis.localStorage = almacenSimulado();
  sonidos._reiniciarParaPruebas();
});

afterEach(() => {
  vi.useRealTimers();
  delete globalThis.AudioContext;
  delete globalThis.webkitAudioContext;
  delete globalThis.localStorage;
});

describe('sonidos sintetizados (F14-A1)', () => {
  it('expone los 7 eventos y ninguna secuencia supera 700 ms', () => {
    expect([...sonidos.EVENTOS].sort()).toEqual([...EVENTOS].sort());
    for (const evento of EVENTOS) {
      const fin = Math.max(...sonidos.SECUENCIAS[evento].map((n) => n.t + n.d));
      expect(fin).toBeLessThanOrEqual(0.7);
    }
  });

  it('7 eventos producen 7 secuencias distintas (forma de onda y frecuencias)', () => {
    const firmas = new Set();
    for (const evento of EVENTOS) {
      osciladores = [];
      expect(sonidos.reproducir(evento)).toBe(true);
      expect(osciladores.length).toBeGreaterThan(0);
      firmas.add(firma(osciladores));
      avanzar(300);
    }
    expect(firmas.size).toBe(7);
  });

  it('cada oscilador tiene stop() programado y se desconecta al terminar', () => {
    sonidos.reproducir('login');
    expect(osciladores.length).toBe(4);
    for (const osc of osciladores) {
      expect(osc.start).toHaveBeenCalledTimes(1);
      expect(osc.stop).toHaveBeenCalledTimes(1);
      osc.onended();
      expect(osc.disconnect).toHaveBeenCalled();
    }
  });

  it('login asciende, logout desciende, tarea_ok son dos notas ascendentes', () => {
    const freqs = (e) => sonidos.SECUENCIAS[e].map((n) => n.f);
    const asc = (a) => a.every((f, i) => i === 0 || f > a[i - 1]);
    const desc = (a) => a.every((f, i) => i === 0 || f < a[i - 1]);
    expect(asc(freqs('login'))).toBe(true);
    expect(desc(freqs('logout'))).toBe(true);
    expect(freqs('tarea_ok')).toHaveLength(2);
    expect(asc(freqs('tarea_ok'))).toBe(true);
    expect(freqs('tarea_error')).toHaveLength(2);
    expect(Math.max(...freqs('tarea_error'))).toBeLessThan(250);
  });

  it('silenciado -> 0 osciladores y no crea contexto', () => {
    sonidos.setSilenciado(true);
    expect(sonidos.getSilenciado()).toBe(true);
    for (const evento of EVENTOS) {
      expect(sonidos.reproducir(evento)).toBe(false);
      avanzar(300);
    }
    expect(osciladores).toHaveLength(0);
    expect(contextos).toHaveLength(0);
  });

  it('sin AudioContext -> 0 excepciones', () => {
    delete globalThis.AudioContext;
    sonidos._reiniciarParaPruebas();
    expect(() => {
      for (const evento of EVENTOS) {
        expect(sonidos.reproducir(evento)).toBe(false);
        avanzar(300);
      }
      sonidos.desbloquear();
      sonidos.setVolumen(0.7);
      sonidos.setSilenciado(false);
    }).not.toThrow();
    expect(osciladores).toHaveLength(0);
  });

  it('un AudioContext que falla al construirse no lanza', () => {
    globalThis.AudioContext = class {
      constructor() {
        throw new Error('no disponible');
      }
    };
    sonidos._reiniciarParaPruebas();
    expect(() => sonidos.reproducir('login')).not.toThrow();
    expect(sonidos.reproducir('login')).toBe(false);
  });

  it('antirrebote: dos llamadas < 250 ms producen un solo sonido', () => {
    expect(sonidos.reproducir('tarea_ok')).toBe(true);
    const cantidad = osciladores.length;
    avanzar(100);
    expect(sonidos.reproducir('aviso_warning')).toBe(false);
    avanzar(100);
    expect(sonidos.reproducir('tarea_ok')).toBe(false);
    expect(osciladores).toHaveLength(cantidad);
    avanzar(100); // 300 ms desde el primero
    expect(sonidos.reproducir('aviso_warning')).toBe(true);
    expect(osciladores.length).toBeGreaterThan(cantidad);
  });

  it('prioridad (F14-A3): tarea_error y logout no se pierden por el antirrebote y cortan el sonido previo', () => {
    expect(sonidos.EVENTOS_PRIORITARIOS).toEqual(['tarea_error', 'logout']);
    expect(sonidos.reproducir('tarea_ok')).toBe(true);
    const previos = [...osciladores];
    avanzar(50);
    expect(sonidos.reproducir('tarea_error')).toBe(true); // dentro de la ventana de 250 ms
    for (const osc of previos) expect(osc.stop.mock.calls.length).toBeGreaterThanOrEqual(2);
    const trasError = osciladores.length;
    expect(trasError).toBe(previos.length + sonidos.SECUENCIAS.tarea_error.length);
    avanzar(50);
    expect(sonidos.reproducir('logout')).toBe(true); // tambien dentro de la ventana
    expect(osciladores.length).toBe(trasError + sonidos.SECUENCIAS.logout.length);
    avanzar(50);
    expect(sonidos.reproducir('tarea_ok')).toBe(false); // el resto sigue con antirrebote
    expect(sonidos.reproducir('aviso_info')).toBe(false);
  });

  it('un sonido a la vez: el nuevo detiene los osciladores del anterior', () => {
    sonidos.reproducir('login');
    const primeros = [...osciladores];
    avanzar(300);
    sonidos.reproducir('logout');
    // stop() inmediato (ademas del programado) y desconexion de los previos
    for (const osc of primeros) {
      expect(osc.stop.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(osc.disconnect).toHaveBeenCalled();
    }
  });

  it('el contexto suspendido sin gesto previo no encola sonido', () => {
    globalThis.AudioContext = class extends AudioContextSimulado {
      constructor() {
        super();
        this.state = 'suspended';
      }
    };
    sonidos._reiniciarParaPruebas();
    expect(sonidos.reproducir('login')).toBe(false);
    expect(osciladores).toHaveLength(0);
    expect(sonidos.desbloquear()).toBe(true);
    avanzar(300);
    expect(sonidos.reproducir('login')).toBe(true);
    expect(contextos[0].resume).toHaveBeenCalled();
  });

  it('desbloqueo: listeners pointerdown/keydown una sola vez', () => {
    const registrados = {};
    const add = vi.fn((tipo, fn) => {
      registrados[tipo] = fn;
    });
    const remove = vi.fn();
    globalThis.addEventListener = add;
    globalThis.removeEventListener = remove;
    try {
      sonidos._reiniciarParaPruebas();
      remove.mockClear();
      sonidos.instalarDesbloqueo();
      sonidos.instalarDesbloqueo(); // idempotente
      expect(add).toHaveBeenCalledTimes(2);
      expect(Object.keys(registrados).sort()).toEqual(['keydown', 'pointerdown']);
      expect(contextos).toHaveLength(0); // perezoso hasta el primer gesto
      registrados.pointerdown();
      expect(contextos).toHaveLength(1);
      expect(remove).toHaveBeenCalledTimes(2);
    } finally {
      delete globalThis.addEventListener;
      delete globalThis.removeEventListener;
    }
  });

  it('por defecto: activado y volumen 0,4; persiste silencio y volumen', () => {
    expect(sonidos.getSilenciado()).toBe(false);
    expect(sonidos.getVolumen()).toBeCloseTo(0.4);
    sonidos.setVolumen(0.75);
    sonidos.setSilenciado(true);
    const guardado = JSON.parse(globalThis.localStorage.datos.get('gira_sonido_v1') ?? globalThis.localStorage.datos.get(sonidos.CLAVE_PREFERENCIAS));
    expect(guardado).toEqual({ silenciado: true, volumen: 0.75 });
    sonidos._reiniciarParaPruebas(); // simula recarga
    expect(sonidos.getSilenciado()).toBe(true);
    expect(sonidos.getVolumen()).toBeCloseTo(0.75);
  });

  it('el volumen se acota a 0..1', () => {
    sonidos.setVolumen(5);
    expect(sonidos.getVolumen()).toBe(1);
    sonidos.setVolumen(-2);
    expect(sonidos.getVolumen()).toBe(0);
    expect(sonidos.reproducir('login')).toBe(false); // volumen 0 = sin osciladores
    expect(osciladores).toHaveLength(0);
  });

  it('localStorage que lanza -> no rompe y usa valores por defecto', () => {
    globalThis.localStorage = {
      getItem: vi.fn(() => {
        throw new Error('bloqueado');
      }),
      setItem: vi.fn(() => {
        throw new Error('cuota');
      }),
    };
    sonidos._reiniciarParaPruebas();
    expect(() => {
      expect(sonidos.getSilenciado()).toBe(false);
      expect(sonidos.getVolumen()).toBeCloseTo(0.4);
      sonidos.setVolumen(0.6);
      sonidos.setSilenciado(false);
      expect(sonidos.reproducir('aviso_info')).toBe(true);
    }).not.toThrow();
    expect(sonidos.getVolumen()).toBeCloseTo(0.6);
  });

  it('JSON corrupto en localStorage -> valores por defecto', () => {
    globalThis.localStorage.datos.set('gira_sonido_v1', '{no es json');
    sonidos._reiniciarParaPruebas();
    expect(sonidos.getSilenciado()).toBe(false);
    expect(sonidos.getVolumen()).toBeCloseTo(0.4);
  });

  it('evento desconocido -> no-op', () => {
    expect(sonidos.reproducir('inexistente')).toBe(false);
    expect(osciladores).toHaveLength(0);
  });
});
