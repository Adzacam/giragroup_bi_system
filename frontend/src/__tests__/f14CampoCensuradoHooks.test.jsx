// F14-R1: comportamiento de revelar y ocultar sin DOM (los hooks corren con un ejecutor mínimo).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { auth, api, toast } = vi.hoisted(() => ({
  auth: { value: { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true } },
  api: { revelarCampo: vi.fn(), revelarEstudianteCampo: vi.fn() },
  toast: { error: vi.fn() },
}));

vi.mock('react', async () => {
  const real = await vi.importActual('react');
  const { hooks } = await import('./helpers/hookRunner.js');
  return { ...real, ...hooks, default: { ...real, ...hooks } };
});
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth.value }));
vi.mock('../api/dataopsApi', () => ({
  dataopsApi: { revelarCampo: (...a) => api.revelarCampo(...a), revelarCi: vi.fn() },
}));
vi.mock('../api/academicApi', () => ({
  academicApi: { revelarEstudianteCampo: (...a) => api.revelarEstudianteCampo(...a) },
}));
vi.mock('../services/sileoToast', () => ({ sileoToast: { error: (...a) => toast.error(...a) } }));

import { renderHook } from './helpers/hookRunner.js';
import { useRevealCampo } from '../modules/dataops/hooks/useRevealCi';
import useRevealEstudiante from '../hooks/useRevealEstudiante';
import { useCampoRegistro, useCampoEstudiante } from '../hooks/useCampoCensurado';
import useOcultarTodo from '../hooks/useOcultarTodo';
import { registroCensura, RAZON_SIN_PERMISO, RAZON_SIN_DATO } from '../utils/censura';

const CI_REAL = '7654321';
const NOMBRE_REAL = 'Maria Fernanda Rojas';

// Almacenamiento del navegador simulado: cualquier escritura queda registrada.
let almacen;
const crearAlmacen = () => {
  const datos = new Map();
  return {
    datos,
    getItem: vi.fn((k) => (datos.has(k) ? datos.get(k) : null)),
    setItem: vi.fn((k, v) => { datos.set(k, String(v)); }),
    removeItem: vi.fn((k) => { datos.delete(k); }),
    clear: vi.fn(() => datos.clear()),
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  auth.value = { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true };
  api.revelarCampo.mockImplementation(async (id, campo) => ({ valor: campo === 'ci' ? CI_REAL : NOMBRE_REAL }));
  api.revelarEstudianteCampo.mockImplementation(async (id, campo) => ({ valor: campo === 'ci' ? CI_REAL : NOMBRE_REAL }));
  registroCensura._reiniciar();
  almacen = { local: crearAlmacen(), sesion: crearAlmacen() };
  vi.stubGlobal('localStorage', almacen.local);
  vi.stubGlobal('sessionStorage', almacen.sesion);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('F14-R1 useRevealCampo: revelar y ocultar', () => {
  it('Ver revela con una llamada auditada y Ocultar vuelve a ocultar sin llamar al servidor', async () => {
    const r = renderHook(() => useRevealCampo());
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBeNull();

    await r.resultado.toggle('REG_1_2', 'ci');
    expect(api.revelarCampo).toHaveBeenCalledTimes(1);
    expect(api.revelarCampo).toHaveBeenCalledWith('REG_1_2', 'ci');
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBe(CI_REAL);

    await r.resultado.toggle('REG_1_2', 'ci');
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBeNull();
    expect(api.revelarCampo).toHaveBeenCalledTimes(1);

    // Revelar de nuevo vuelve a pasar por el endpoint: cada revelación deja su fila en la bitácora.
    await r.resultado.toggle('REG_1_2', 'ci');
    expect(api.revelarCampo).toHaveBeenCalledTimes(2);
  });

  it('ocultarTodo borra todo lo revelado de la pantalla', async () => {
    const r = renderHook(() => useRevealCampo());
    await r.resultado.toggle('REG_1_2', 'ci');
    await r.resultado.toggle('REG_1_2', 'nombre');
    expect(r.resultado.getValor('REG_1_2', 'nombre')).toBe(NOMBRE_REAL);
    r.resultado.ocultarTodo();
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBeNull();
    expect(r.resultado.getValor('REG_1_2', 'nombre')).toBeNull();
  });

  it('desmontar la pantalla borra el valor de la memoria', async () => {
    const r = renderHook(() => useRevealCampo());
    await r.resultado.toggle('REG_1_2', 'ci');
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBe(CI_REAL);
    r.desmontar();
    expect(r.inspeccionar().getValor('REG_1_2', 'ci')).toBeNull();
  });

  it('cerrar sesión, con isAuthenticated en false, borra el valor', async () => {
    const r = renderHook(() => useRevealCampo());
    await r.resultado.toggle('REG_1_2', 'ci');
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBe(CI_REAL);
    auth.value = { ...auth.value, isAuthenticated: false, role: null };
    r.rerender();
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBeNull();
  });

  it('el evento storage que borra gira_token, cierre de sesión en otra pestaña, borra el valor', async () => {
    let oyente = null;
    vi.stubGlobal('window', {
      addEventListener: (nombre, fn) => { if (nombre === 'storage') oyente = fn; },
      removeEventListener: vi.fn(),
    });
    const r = renderHook(() => useRevealCampo());
    await r.resultado.toggle('REG_1_2', 'ci');
    expect(oyente).toBeTypeOf('function');
    oyente({ key: 'otra_clave', newValue: null });
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBe(CI_REAL);
    oyente({ key: 'gira_token', newValue: null });
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBeNull();
  });

  it('un error del servidor no deja valor y avisa', async () => {
    api.revelarCampo.mockRejectedValueOnce({ response: { status: 403, data: { detail: 'Sin permiso' } } });
    const r = renderHook(() => useRevealCampo());
    await r.resultado.toggle('REG_1_2', 'ci');
    expect(r.resultado.getValor('REG_1_2', 'ci')).toBeNull();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });
});

describe('F14-R1 useRevealEstudiante: revelar y ocultar', () => {
  it('alterna CI y nombre, y desmontar los borra', async () => {
    const r = renderHook(() => useRevealEstudiante());
    await r.resultado.toggle(41, 'ci');
    await r.resultado.toggle(41, 'nombre');
    expect(api.revelarEstudianteCampo).toHaveBeenCalledWith(41, 'ci');
    expect(api.revelarEstudianteCampo).toHaveBeenCalledWith(41, 'nombre');
    expect(r.resultado.getValor(41, 'ci')).toBe(CI_REAL);
    expect(r.resultado.getValor(41, 'nombre')).toBe(NOMBRE_REAL);

    await r.resultado.toggle(41, 'ci');
    expect(r.resultado.getValor(41, 'ci')).toBeNull();
    expect(r.resultado.getValor(41, 'nombre')).toBe(NOMBRE_REAL);

    r.desmontar();
    expect(r.inspeccionar().getValor(41, 'nombre')).toBeNull();
  });

  it('cerrar sesión y ocultarTodo borran lo revelado', async () => {
    const r = renderHook(() => useRevealEstudiante());
    await r.resultado.toggle(41, 'nombre');
    r.resultado.ocultarTodo();
    expect(r.resultado.getValor(41, 'nombre')).toBeNull();
    await r.resultado.toggle(41, 'nombre');
    auth.value = { ...auth.value, isAuthenticated: false };
    r.rerender();
    expect(r.resultado.getValor(41, 'nombre')).toBeNull();
  });
});

describe('F14-R1 campo censurado: permiso por rol', () => {
  it('ADMIN y AUDITOR_CALIDAD pueden revelar en origen registro', async () => {
    for (const role of ['ADMIN', 'AUDITOR_CALIDAD']) {
      auth.value = { role, isAuthenticated: true };
      const r = renderHook(() => useCampoRegistro({ id: 'REG_1_2', campo: 'ci', etiqueta: 'cédula' }));
      expect(r.resultado.deshabilitado).toBe(false);
      await r.resultado.alternar();
      expect(r.resultado.revelado).toBe(true);
      expect(r.resultado.valor).toBe(CI_REAL);
    }
  });

  it('sin permiso el botón queda deshabilitado con la razón y no llama al servidor', async () => {
    auth.value = { role: 'ANALISTA_FINANCIERO', isAuthenticated: true };
    const r = renderHook(() => useCampoRegistro({ id: 'REG_1_2', campo: 'ci', etiqueta: 'cédula' }));
    expect(r.resultado.deshabilitado).toBe(true);
    expect(r.resultado.razon).toBe(RAZON_SIN_PERMISO);
    expect(RAZON_SIN_PERMISO).toBe('Tu rol no puede ver este dato');
    await r.resultado.alternar();
    expect(api.revelarCampo).not.toHaveBeenCalled();
    expect(r.resultado.revelado).toBe(false);
  });

  it('origen estudiante: AUDITOR_CALIDAD no puede, ANALISTA_FINANCIERO y DIRECTOR_ACADEMICO sí', async () => {
    auth.value = { role: 'AUDITOR_CALIDAD', isAuthenticated: true };
    const sin = renderHook(() => useCampoEstudiante({ id: 41, campo: 'ci', etiqueta: 'cédula' }));
    expect(sin.resultado.deshabilitado).toBe(true);
    expect(sin.resultado.razon).toBe(RAZON_SIN_PERMISO);
    await sin.resultado.alternar();
    expect(api.revelarEstudianteCampo).not.toHaveBeenCalled();

    for (const role of ['ANALISTA_FINANCIERO', 'DIRECTOR_ACADEMICO', 'ADMIN']) {
      auth.value = { role, isAuthenticated: true };
      const con = renderHook(() => useCampoEstudiante({ id: 41, campo: 'ci', etiqueta: 'cédula' }));
      expect(con.resultado.deshabilitado).toBe(false);
      await con.resultado.alternar();
      expect(con.resultado.valor).toBe(CI_REAL);
    }
  });

  it('sin dato que revelar queda deshabilitado con su razón', async () => {
    const r = renderHook(() => useCampoRegistro({ id: 'REG_1_2', campo: 'nombre', etiqueta: 'nombre', hayDato: false }));
    expect(r.resultado.deshabilitado).toBe(true);
    expect(r.resultado.razon).toBe(RAZON_SIN_DATO);
    await r.resultado.alternar();
    expect(api.revelarCampo).not.toHaveBeenCalled();
  });

  it('el rol del usuario guardado en el contexto también cuenta cuando no hay role suelto', () => {
    auth.value = { user: { role: 'AUDITOR_CALIDAD' }, isAuthenticated: true };
    const r = renderHook(() => useCampoRegistro({ id: 'REG_1_2', campo: 'ci' }));
    expect(r.resultado.deshabilitado).toBe(false);
  });
});

describe('F14-R1 Ocultar todo de la pantalla', () => {
  it('cuenta campos revelables y revelados, y ocultarTodo los vuelve a ocultar', async () => {
    const a = renderHook(() => useCampoRegistro({ id: 'REG_1_1', campo: 'ci' }));
    const b = renderHook(() => useCampoRegistro({ id: 'REG_1_2', campo: 'nombre' }));
    const panel = renderHook(() => useOcultarTodo());
    expect(registroCensura.leer()).toEqual({ total: 2, revelados: 0 });
    expect(panel.resultado.total).toBe(2);

    await a.resultado.alternar();
    await b.resultado.alternar();
    expect(registroCensura.leer()).toEqual({ total: 2, revelados: 2 });

    panel.resultado.ocultarTodo();
    expect(a.resultado.revelado).toBe(false);
    expect(b.resultado.revelado).toBe(false);
    expect(registroCensura.leer()).toEqual({ total: 2, revelados: 0 });
  });

  it('un campo sin permiso no cuenta como revelable y al desmontar sale del registro', async () => {
    auth.value = { role: 'ANALISTA_FINANCIERO', isAuthenticated: true };
    const sin = renderHook(() => useCampoRegistro({ id: 'REG_1_1', campo: 'ci' }));
    expect(registroCensura.leer().total).toBe(0);
    sin.desmontar();

    auth.value = { role: 'ADMIN', isAuthenticated: true };
    const con = renderHook(() => useCampoRegistro({ id: 'REG_1_1', campo: 'ci' }));
    expect(registroCensura.leer().total).toBe(1);
    con.desmontar();
    expect(registroCensura.leer().total).toBe(0);
  });
});

describe('F14-R1 nada revelado en el almacenamiento del navegador', () => {
  it('revelar, ocultar y cerrar sesión no escriben en localStorage ni sessionStorage', async () => {
    const reg = renderHook(() => useCampoRegistro({ id: 'REG_1_2', campo: 'ci' }));
    const est = renderHook(() => useCampoEstudiante({ id: 41, campo: 'nombre' }));
    await reg.resultado.alternar();
    await est.resultado.alternar();
    expect(reg.resultado.valor).toBe(CI_REAL);
    expect(est.resultado.valor).toBe(NOMBRE_REAL);
    registroCensura.ocultarTodo();
    await reg.resultado.alternar();
    auth.value = { ...auth.value, isAuthenticated: false };
    reg.rerender();
    reg.desmontar();
    est.desmontar();

    for (const a of [almacen.local, almacen.sesion]) {
      expect(a.setItem).not.toHaveBeenCalled();
      const volcado = JSON.stringify([...a.datos.entries()]);
      expect(volcado).not.toContain(CI_REAL);
      expect(volcado).not.toContain(NOMBRE_REAL);
    }
  });
});
