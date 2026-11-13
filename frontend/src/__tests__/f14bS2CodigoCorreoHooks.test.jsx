// F14B-S2: revelación auditada del correo de una cuenta y del código de estudiante (hooks sin DOM).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { auth, api } = vi.hoisted(() => ({
  auth: { value: { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true } },
  api: { revelarCorreoUsuario: vi.fn(), revelarEstudianteCampo: vi.fn() },
}));

vi.mock('react', async () => {
  const real = await vi.importActual('react');
  const { hooks } = await import('./helpers/hookRunner.js');
  return { ...real, ...hooks, default: { ...real, ...hooks } };
});
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth.value }));
vi.mock('../api/usersApi', () => ({
  usersApi: { revelarCorreoUsuario: (...a) => api.revelarCorreoUsuario(...a) },
}));
vi.mock('../api/academicApi', () => ({
  academicApi: { revelarEstudianteCampo: (...a) => api.revelarEstudianteCampo(...a) },
}));
vi.mock('../api/dataopsApi', () => ({ dataopsApi: { revelarCampo: vi.fn(), revelarCi: vi.fn() } }));
vi.mock('../services/sileoToast', () => ({ sileoToast: { error: vi.fn() } }));

import { renderHook } from './helpers/hookRunner.js';
import useRevealUsuario from '../hooks/useRevealUsuario';
import { useCampoUsuario, useCampoEstudiante } from '../hooks/useCampoCensurado';
import { registroCensura, RAZON_SIN_PERMISO, ROLES_REVELAR } from '../utils/censura';

const CORREO_REAL = 'luis.soto@giragroup.bo';
const CODIGO_REAL = '48920190';

beforeEach(() => {
  vi.clearAllMocks();
  auth.value = { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true };
  api.revelarCorreoUsuario.mockResolvedValue({ status: 'success', id: 2, campo: 'correo', valor: CORREO_REAL, auditado: true });
  api.revelarEstudianteCampo.mockImplementation(async (id, campo) => ({ valor: campo === 'codigo_estudiante' ? CODIGO_REAL : 'otro' }));
  registroCensura._reiniciar();
});

describe('F14B-S2 useRevealUsuario: correo de una cuenta', () => {
  it('Ver llama al endpoint auditado, Ocultar no vuelve a llamarlo y revelar de nuevo deja otra fila', async () => {
    const r = renderHook(() => useRevealUsuario());
    expect(r.resultado.getValor(2, 'correo')).toBeNull();

    await r.resultado.toggle(2, 'correo');
    expect(api.revelarCorreoUsuario).toHaveBeenCalledTimes(1);
    expect(api.revelarCorreoUsuario).toHaveBeenCalledWith(2);
    expect(r.resultado.getValor(2, 'correo')).toBe(CORREO_REAL);

    await r.resultado.toggle(2, 'correo');
    expect(r.resultado.getValor(2, 'correo')).toBeNull();
    expect(api.revelarCorreoUsuario).toHaveBeenCalledTimes(1);

    await r.resultado.toggle(2, 'correo');
    expect(api.revelarCorreoUsuario).toHaveBeenCalledTimes(2);
  });

  it('cada cuenta se revela por separado y ocultarTodo, desmontar y cerrar sesión borran el valor', async () => {
    const r = renderHook(() => useRevealUsuario());
    await r.resultado.toggle(2, 'correo');
    await r.resultado.toggle(3, 'correo');
    expect(api.revelarCorreoUsuario).toHaveBeenNthCalledWith(2, 3);
    r.resultado.ocultar(2, 'correo');
    expect(r.resultado.getValor(2, 'correo')).toBeNull();
    expect(r.resultado.getValor(3, 'correo')).toBe(CORREO_REAL);
    r.resultado.ocultarTodo();
    expect(r.resultado.getValor(3, 'correo')).toBeNull();

    await r.resultado.toggle(2, 'correo');
    auth.value = { ...auth.value, isAuthenticated: false, role: null };
    r.rerender();
    expect(r.resultado.getValor(2, 'correo')).toBeNull();

    auth.value = { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true };
    const d = renderHook(() => useRevealUsuario());
    await d.resultado.toggle(2, 'correo');
    d.desmontar();
    expect(d.inspeccionar().getValor(2, 'correo')).toBeNull();
  });

  it('una respuesta que llega después de Ocultar todo no se muestra', async () => {
    let soltar;
    api.revelarCorreoUsuario.mockImplementationOnce(() => new Promise((res) => { soltar = () => res({ valor: CORREO_REAL }); }));
    const r = renderHook(() => useRevealUsuario());
    const espera = r.resultado.toggle(2, 'correo');
    r.resultado.ocultarTodo();
    soltar();
    await espera;
    expect(r.resultado.getValor(2, 'correo')).toBeNull();
  });
});

describe('F14B-S2 permisos del correo de usuarios', () => {
  it('solo ADMIN puede revelar el correo; los demás roles quedan deshabilitados sin llamar al servidor', async () => {
    expect(ROLES_REVELAR.usuario).toEqual(['ADMIN']);
    for (const role of ['AUDITOR_CALIDAD', 'DIRECTOR_ACADEMICO', 'ANALISTA_FINANCIERO', 'ANALISTA_MARKETING']) {
      auth.value = { role, isAuthenticated: true };
      const r = renderHook(() => useCampoUsuario({ id: 2, campo: 'correo', etiqueta: 'correo' }));
      expect(r.resultado.deshabilitado).toBe(true);
      expect(r.resultado.razon).toBe(RAZON_SIN_PERMISO);
      await r.resultado.alternar();
    }
    expect(api.revelarCorreoUsuario).not.toHaveBeenCalled();

    auth.value = { role: 'ADMIN', isAuthenticated: true };
    const ok = renderHook(() => useCampoUsuario({ id: 2, campo: 'correo', etiqueta: 'correo' }));
    expect(ok.resultado.deshabilitado).toBe(false);
    await ok.resultado.alternar();
    expect(ok.resultado.valor).toBe(CORREO_REAL);
    expect(ok.resultado.revelado).toBe(true);
  });
});

describe('F14B-S2 código de estudiante por el endpoint auditado de riesgos', () => {
  it('campo codigo_estudiante se pide con el mismo endpoint que la CI y el nombre', async () => {
    const r = renderHook(() => useCampoEstudiante({ id: 41, campo: 'codigo_estudiante', etiqueta: 'código' }));
    expect(r.resultado.deshabilitado).toBe(false);
    await r.resultado.alternar();
    expect(api.revelarEstudianteCampo).toHaveBeenCalledWith(41, 'codigo_estudiante');
    expect(r.resultado.valor).toBe(CODIGO_REAL);
  });

  it('AUDITOR_CALIDAD no puede revelar el código', async () => {
    auth.value = { role: 'AUDITOR_CALIDAD', isAuthenticated: true };
    const r = renderHook(() => useCampoEstudiante({ id: 41, campo: 'codigo_estudiante', etiqueta: 'código' }));
    expect(r.resultado.deshabilitado).toBe(true);
    await r.resultado.alternar();
    expect(api.revelarEstudianteCampo).not.toHaveBeenCalled();
  });
});
