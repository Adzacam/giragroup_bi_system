// F14-A3: conexion de los sonidos (tareas en segundo plano, sesion, campana, ajustes y barra).
// El entorno de pruebas es Node sin DOM: los componentes se dibujan con renderToStaticMarkup
// y los efectos de TareasSegundoPlano se ejecutan a mano capturando useEffect.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';

const { efectos, sileoMock, sonidosMock, sobrescribir } = vi.hoisted(() => {
  let seq = 0;
  return {
    efectos: [],
    sobrescribir: { auth: null, notificaciones: null },
    sileoMock: {
      show: vi.fn(() => `toast-${++seq}`),
      success: vi.fn(() => `toast-${++seq}`),
      error: vi.fn(() => `toast-${++seq}`),
      warning: vi.fn(() => `toast-${++seq}`),
      info: vi.fn(() => `toast-${++seq}`),
      action: vi.fn(() => `toast-${++seq}`),
      promise: vi.fn(),
      dismiss: vi.fn(),
      clear: vi.fn(),
    },
    sonidosMock: {
      reproducir: vi.fn(() => true),
      desbloquear: vi.fn(() => true),
      getSilenciado: vi.fn(() => false),
      setSilenciado: vi.fn(),
      getVolumen: vi.fn(() => 0.4),
      setVolumen: vi.fn(),
    },
  };
});

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal();
  const useEffect = (fn, deps) => { efectos.push({ fn, deps }); };
  return { ...real, useEffect, default: { ...real, useEffect } };
});
vi.mock('sileo', () => ({ sileo: sileoMock }));
vi.mock('../services/sonidos', () => sonidosMock);
vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/dataops' }),
  useNavigate: () => vi.fn(),
}));
vi.mock('../api/queryClient', () => ({
  queryClient: { invalidateQueries: vi.fn(), clear: vi.fn() },
  DATAOPS_QUERY_KEY: ['dataops'],
}));
vi.mock('../api/dataopsApi', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    invalidateDataopsCache: vi.fn(),
    dataopsApi: { ...real.dataopsApi, getTareasActivas: vi.fn(), purgeStagingCache: vi.fn() },
  };
});
vi.mock('../api/kpiApi', async (importOriginal) => ({ ...(await importOriginal()), clearKpiMemoryCache: vi.fn() }));
vi.mock('../services/pwa', async (importOriginal) => ({ ...(await importOriginal()), limpiarCacheApi: vi.fn() }));
vi.mock('../context/AuthContext', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, useAuth: (...a) => sobrescribir.auth ?? real.useAuth(...a) };
});
vi.mock('../context/NotificationContext', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, useNotifications: (...a) => sobrescribir.notificaciones ?? real.useNotifications(...a) };
});
vi.mock('../services/notificationService', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, notificationService: { ...real.notificationService, fetchNotifications: vi.fn() } };
});
vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: 'light', toggleTheme: vi.fn(), setTheme: vi.fn(), canvasEnabled: true,
    toggleCanvas: vi.fn(), autoRefresh: 'manual', setAutoRefresh: vi.fn(),
  }),
}));
vi.mock('../hooks/useKineticScroll', () => ({ default: () => {} }));
vi.mock('../components/notifications/NotificationBell', () => ({ default: () => null }));
vi.mock('../components/layout/UserProfileDropdown', () => ({ default: () => null }));
vi.mock('../v2/components/GiraAnimatedLogoButton', () => ({ default: () => null }));

import { AuthProvider, useAuth } from '../context/AuthContext';
import { NotificationProvider, useNotifications } from '../context/NotificationContext';
import { notificationService } from '../services/notificationService';
import { sileoToast } from '../services/sileoToast';
import { dataopsApi } from '../api/dataopsApi';
import TareasSegundoPlano from '../components/shared/TareasSegundoPlano';
import useSonidoPreferencias from '../hooks/useSonidoPreferencias';
import NavbarV2 from '../v2/layout/NavbarV2';
import AjustesSistema from '../modules/settings/AjustesSistema';

const reproducciones = () => sonidosMock.reproducir.mock.calls.map((c) => c[0]);

const crearAlmacen = (inicial = {}) => {
  const datos = new Map(Object.entries(inicial));
  return {
    getItem: (k) => (datos.has(k) ? datos.get(k) : null),
    setItem: (k, v) => { datos.set(k, String(v)); },
    removeItem: (k) => { datos.delete(k); },
    clear: () => datos.clear(),
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  efectos.length = 0;
  sobrescribir.auth = null;
  sobrescribir.notificaciones = null;
  sonidosMock.getSilenciado.mockReturnValue(false);
  sonidosMock.getVolumen.mockReturnValue(0.4);
  globalThis.localStorage = crearAlmacen({ gira_token: 'tok-1' });
  globalThis.sessionStorage = crearAlmacen();
  globalThis.window = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };
  sileoToast.clear();
});

afterEach(() => {
  vi.useRealTimers();
  delete globalThis.window;
  delete globalThis.localStorage;
  delete globalThis.sessionStorage;
});

// ---------------------------------------------------------------------------
describe('TareasSegundoPlano: sonido por transicion de estado', () => {
  const tarea = (estado, extra = {}) => ({
    id: 7, tipo: 'INGESTA', id_lote: 3, estado, porcentaje: 40, total: 10, procesados: 4, ...extra,
  });

  // Dibuja el componente, ejecuta su efecto y devuelve una funcion que avanza un sondeo.
  const montar = async (respuestas) => {
    vi.useFakeTimers();
    sobrescribir.auth = { isAuthenticated: true, token: 'tok-1' };
    sobrescribir.notificaciones = { refreshNotifications: vi.fn() };
    dataopsApi.getTareasActivas.mockReset();
    respuestas.forEach((r) => dataopsApi.getTareasActivas.mockResolvedValueOnce(r));
    dataopsApi.getTareasActivas.mockResolvedValue(respuestas.at(-1));
    renderToStaticMarkup(<TareasSegundoPlano role="ADMIN" />);
    const efecto = efectos.at(-1);
    const limpiar = efecto.fn();
    await vi.advanceTimersByTimeAsync(0); // primer sondeo
    const siguiente = async (ms = 2000) => { await vi.advanceTimersByTimeAsync(ms); };
    return { siguiente, limpiar };
  };

  it('3 sondeos con la misma tarea EN_CURSO -> 1 solo sonido (inicio)', async () => {
    const { siguiente, limpiar } = await montar([[], [tarea('EN_CURSO')], [tarea('EN_CURSO')], [tarea('EN_CURSO')]]);
    // el primer sondeo (vacio) no suena
    expect(reproducciones()).toEqual([]);
    await siguiente(15000); // sin tareas el sondeo es cada 15 s; aparece EN_CURSO
    await siguiente();
    await siguiente();
    expect(dataopsApi.getTareasActivas).toHaveBeenCalledTimes(4);
    expect(reproducciones()).toEqual(['tarea_inicio']);
    limpiar();
  });

  it('recarga con la tarea ya EN_CURSO -> 0 sonidos aunque haya varios sondeos', async () => {
    const { siguiente, limpiar } = await montar([[tarea('EN_CURSO')], [tarea('EN_CURSO')], [tarea('EN_CURSO')]]);
    await siguiente();
    await siguiente();
    expect(dataopsApi.getTareasActivas).toHaveBeenCalledTimes(3);
    expect(reproducciones()).toEqual([]);
    limpiar();
  });

  it('paso EN_CURSO -> COMPLETADA -> 1 sonido tarea_ok, y no se repite en sondeos siguientes', async () => {
    const { siguiente, limpiar } = await montar([
      [tarea('EN_CURSO')], [tarea('EN_CURSO')], [tarea('COMPLETADA', { porcentaje: 100 })], [tarea('COMPLETADA', { porcentaje: 100 })],
    ]);
    await siguiente();
    expect(reproducciones()).toEqual([]);
    await siguiente(); // COMPLETADA
    expect(reproducciones()).toEqual(['tarea_ok']);
    await vi.advanceTimersByTimeAsync(15000); // otro sondeo con COMPLETADA
    expect(reproducciones()).toEqual(['tarea_ok']);
    limpiar();
  });

  it.each(['FALLIDA', 'ERROR'])('paso EN_CURSO -> %s -> 1 sonido tarea_error', async (estadoFinal) => {
    const { siguiente, limpiar } = await montar([[tarea('EN_CURSO')], [tarea(estadoFinal)], [tarea(estadoFinal)]]);
    await siguiente();
    expect(reproducciones()).toEqual(['tarea_error']);
    await vi.advanceTimersByTimeAsync(15000);
    expect(reproducciones()).toEqual(['tarea_error']);
    limpiar();
  });

  it('un solo aviso por tarea: al terminar se actualiza en su sitio (sin dismiss previo)', async () => {
    const { siguiente, limpiar } = await montar([[tarea('EN_CURSO')], [tarea('COMPLETADA', { porcentaje: 100 })]]);
    let estado = sileoToast.getActiveToastsState();
    expect(estado.zonas).toEqual({ aviso: 0, carga: 1 });
    const idCarga = estado.ids.carga[0];
    await siguiente();
    estado = sileoToast.getActiveToastsState();
    expect(estado.zonas).toEqual({ aviso: 1, carga: 0 });
    expect(estado.ids.aviso[0]).toBe(idCarga); // mismo id: se actualizo, no se creo otro
    expect(sileoMock.dismiss).not.toHaveBeenCalled();
    expect(reproducciones()).toEqual(['tarea_ok']);
    limpiar();
  });

  it('varias transiciones en un sondeo: un solo sonido y el error tiene prioridad', async () => {
    const a = tarea('EN_CURSO', { id: 1 });
    const b = tarea('EN_CURSO', { id: 2 });
    const { siguiente, limpiar } = await montar([
      [a, b], [{ ...a, estado: 'COMPLETADA' }, { ...b, estado: 'FALLIDA' }],
    ]);
    await siguiente();
    expect(reproducciones()).toEqual(['tarea_error']);
    limpiar();
  });
});

// ---------------------------------------------------------------------------
describe('AuthContext: sonido y aviso de sesion', () => {
  const capturar = () => {
    let auth = null;
    sobrescribir.auth = null;
    const Sonda = () => { auth = useAuth(); return null; };
    renderToStaticMarkup(<AuthProvider><Sonda /></AuthProvider>);
    return auth;
  };

  it('login -> 1 sonido login, aviso "Sesión iniciada" y desbloqueo del audio', () => {
    const auth = capturar();
    auth.login({ role: 'ADMIN', name: 'Prueba' }, 'tok-nuevo');
    expect(reproducciones()).toEqual(['login']);
    expect(sonidosMock.desbloquear).toHaveBeenCalled();
    expect(sileoMock.info).toHaveBeenCalledTimes(1);
    const opciones = sileoMock.info.mock.calls[0][0];
    expect(opciones.title).toBe('Sesión iniciada');
    expect(opciones.title).not.toMatch(/[()[\]]/);
  });

  it('logout -> 1 sonido logout y aviso "Sesión cerrada"', () => {
    const auth = capturar();
    auth.logout();
    expect(reproducciones()).toEqual(['logout']);
    expect(sonidosMock.desbloquear).toHaveBeenCalled();
    expect(sileoMock.info).toHaveBeenCalledTimes(1);
    const opciones = sileoMock.info.mock.calls[0][0];
    expect(opciones.title).toBe('Sesión cerrada');
    expect(opciones.title).not.toMatch(/[()[\]]/);
  });

  it('si el audio o el aviso fallan, el inicio y el cierre de sesion no se rompen', () => {
    const auth = capturar();
    sonidosMock.reproducir.mockImplementationOnce(() => { throw new Error('sin audio'); });
    expect(() => auth.login({ role: 'ADMIN' }, 'tok')).not.toThrow();
    sonidosMock.desbloquear.mockImplementationOnce(() => { throw new Error('sin audio'); });
    expect(() => auth.logout()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
describe('NotificationContext: sonido de la campana por tanda', () => {
  const n = (id, severity = 'INFO', is_read = false) => ({ id, title: `Aviso ${id}`, severity, is_read });

  const capturar = () => {
    let ctx = null;
    sobrescribir.notificaciones = null;
    const Sonda = () => { ctx = useNotifications(); return null; };
    renderToStaticMarkup(<NotificationProvider><Sonda /></NotificationProvider>);
    return ctx;
  };

  const refrescarCon = async (ctx, lista) => {
    notificationService.fetchNotifications.mockResolvedValueOnce(lista);
    await ctx.refreshNotifications();
  };

  it('una tanda de 3 avisos nuevos -> 1 solo sonido; la primera carga no suena', async () => {
    const ctx = capturar();
    await refrescarCon(ctx, [n(1), n(2)]); // base
    expect(reproducciones()).toEqual([]);
    await refrescarCon(ctx, [n(1), n(2), n(3), n(4, 'WARNING'), n(5)]);
    expect(reproducciones()).toEqual(['aviso_warning']); // severidad mas alta de la tanda
    await refrescarCon(ctx, [n(1), n(2), n(3), n(4, 'WARNING'), n(5)]); // mismo sondeo repetido
    expect(reproducciones()).toEqual(['aviso_warning']);
  });

  it('tanda solo informativa -> aviso_info; los avisos ya leidos no suenan', async () => {
    const ctx = capturar();
    await refrescarCon(ctx, []);
    await refrescarCon(ctx, [n(10), n(11), n(12, 'INFO', true)]);
    expect(reproducciones()).toEqual(['aviso_info']);
    await refrescarCon(ctx, [n(10), n(11), n(12, 'INFO', true), n(13, 'CRITICAL', true)]);
    expect(reproducciones()).toEqual(['aviso_info']);
  });

  it('CRITICAL y ALTA cuentan como aviso fuerte', async () => {
    const ctx = capturar();
    await refrescarCon(ctx, []);
    await refrescarCon(ctx, [n(1, 'CRITICAL'), n(2)]);
    expect(reproducciones()).toEqual(['aviso_warning']);
  });

  it('una sesion nueva (otro token) vuelve a tomar la base sin sonar', async () => {
    const ctx = capturar();
    await refrescarCon(ctx, [n(1)]);
    globalThis.localStorage.setItem('gira_token', 'tok-2');
    await refrescarCon(ctx, [n(1), n(2), n(3)]);
    expect(reproducciones()).toEqual([]);
    await refrescarCon(ctx, [n(1), n(2), n(3), n(4)]);
    expect(reproducciones()).toEqual(['aviso_info']);
  });

  it('el aviso nativo ya no lleva el prefijo [GIRAGROUP]', () => {
    const fuente = fs.readFileSync(path.resolve(__dirname, '../context/NotificationContext.jsx'), 'utf8');
    expect(fuente).not.toContain('GIRAGROUP');
  });
});

// ---------------------------------------------------------------------------
describe('Control de sonido: barra superior, Ajustes y preferencias', () => {
  it('boton de silencio visible, accesible y operable con teclado (activo)', () => {
    const html = renderToStaticMarkup(<NavbarV2 />);
    const m = html.match(/<button[^>]*data-testid="boton-silencio"[^>]*>/);
    expect(m).not.toBeNull();
    const boton = m[0];
    expect(boton).toContain('type="button"'); // boton nativo: Tab, Enter y Espacio
    expect(boton).toContain('aria-label="Silenciar sonidos"');
    expect(boton).toContain('title="Silenciar sonidos"');
    expect(boton).toContain('aria-pressed="false"');
    expect(boton).toContain('v2-pill-icon-btn');
    expect(boton).not.toContain('tabindex="-1"');
  });

  it('boton de silencio con sonidos silenciados', () => {
    sonidosMock.getSilenciado.mockReturnValue(true);
    const html = renderToStaticMarkup(<NavbarV2 />);
    const boton = html.match(/<button[^>]*data-testid="boton-silencio"[^>]*>/)[0];
    expect(boton).toContain('aria-label="Activar sonidos"');
    expect(boton).toContain('title="Activar sonidos"');
    expect(boton).toContain('aria-pressed="true"');
  });

  it('Ajustes: control de activar y volumen 0-100 % con etiqueta accesible', () => {
    sonidosMock.getVolumen.mockReturnValue(0.65);
    const html = renderToStaticMarkup(<AjustesSistema />);
    expect(html).toContain('Sonidos de la interfaz');
    const rango = html.match(/<input[^>]*type="range"[^>]*>/)[0];
    expect(rango).toContain('min="0"');
    expect(rango).toContain('max="100"');
    expect(rango).toContain('value="65"');
    expect(rango).toContain('aria-label="Volumen de los sonidos"');
    expect(html).toMatch(/aria-pressed="true"[^>]*aria-label="Silenciar sonidos"|aria-label="Silenciar sonidos"[^>]*aria-pressed="true"/);
    expect(html).toContain('65 %');
  });

  it('Ajustes silenciado: el volumen se deshabilita y el boton ofrece activar', () => {
    sonidosMock.getSilenciado.mockReturnValue(true);
    const html = renderToStaticMarkup(<AjustesSistema />);
    expect(html.match(/<input[^>]*type="range"[^>]*>/)[0]).toContain('disabled');
    expect(html).toContain('aria-label="Activar sonidos"');
  });

  it('el hook persiste mediante sonidos.js: silencio alterna y volumen se pasa de 0-100 a 0-1', () => {
    let hook = null;
    const Sonda = () => { hook = useSonidoPreferencias(); return null; };
    renderToStaticMarkup(<Sonda />);
    hook.alternarSilencio();
    expect(sonidosMock.desbloquear).toHaveBeenCalled();
    expect(sonidosMock.setSilenciado).toHaveBeenCalledWith(true);
    hook.cambiarVolumen(65);
    expect(sonidosMock.setVolumen).toHaveBeenCalledWith(0.65);
    hook.cambiarVolumen('abc');
    expect(sonidosMock.setVolumen).toHaveBeenLastCalledWith(0);
    hook.probar();
    expect(reproducciones()).toEqual(['aviso_info']);
  });
});

describe('notificationService.notifyTaskProgress: exito 8 s', () => {
  it('el estado final de exito dura 8000 ms', () => {
    const espia = vi.spyOn(sileoToast, 'upsertTask').mockReturnValue('id');
    notificationService.notifyTaskProgress({ tarea_id: 5, estado: 'COMPLETADA' });
    notificationService.notifyTaskProgress({ tarea_id: 5, estado: 'EN_CURSO' });
    expect(espia.mock.calls[0][1].duration).toBe(8000);
    expect(espia.mock.calls[1][1].duration).toBe(0);
    espia.mockRestore();
  });
});
