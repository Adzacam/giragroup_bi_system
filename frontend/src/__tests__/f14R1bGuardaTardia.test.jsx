// F14-R1b: una respuesta que llega después de Ocultar todo no vuelve a mostrar el dato; celular y docente usan el mismo hook.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { auth, api } = vi.hoisted(() => ({
  auth: { value: { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true } },
  api: { revelarCampo: vi.fn(), revelarEstudianteCampo: vi.fn() },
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
vi.mock('../services/sileoToast', () => ({ sileoToast: { error: vi.fn() } }));

import { renderHook, vaciar } from './helpers/hookRunner.js';
import { useRevealCampo } from '../modules/dataops/hooks/useRevealCi';
import useRevealEstudiante from '../hooks/useRevealEstudiante';

const diferida = () => {
  let resolver;
  const promesa = new Promise((r) => { resolver = r; });
  return { promesa, resolver };
};

beforeEach(() => {
  vi.clearAllMocks();
  auth.value = { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true };
});

describe('F14-R1b useRevealCampo: respuesta tardía', () => {
  it('sin Ocultar todo la respuesta se muestra, también para celular', async () => {
    const d = diferida();
    api.revelarCampo.mockReturnValueOnce(d.promesa);
    const r = renderHook(() => useRevealCampo());
    const pendiente = r.resultado.toggle('REG_1_2', 'celular');
    d.resolver({ valor: '71234567' });
    await pendiente;
    expect(api.revelarCampo).toHaveBeenCalledWith('REG_1_2', 'celular');
    expect(r.resultado.getValor('REG_1_2', 'celular')).toBe('71234567');
  });

  it('si se pulsa Ocultar todo mientras llega la respuesta, el dato no aparece y onReveal no se llama', async () => {
    const d = diferida();
    api.revelarCampo.mockReturnValueOnce(d.promesa);
    const onReveal = vi.fn();
    const r = renderHook(() => useRevealCampo(onReveal));
    const pendiente = r.resultado.toggle('REG_1_2', 'docente');
    r.resultado.ocultarTodo();
    d.resolver({ valor: 'Carlos Rojas Vidal' });
    await pendiente;
    await vaciar();
    expect(r.resultado.getValor('REG_1_2', 'docente')).toBeNull();
    expect(onReveal).not.toHaveBeenCalled();
  });

  it('una revelación nueva después de Ocultar todo sí se muestra', async () => {
    const r = renderHook(() => useRevealCampo());
    r.resultado.ocultarTodo();
    api.revelarCampo.mockResolvedValueOnce({ valor: 'Carlos Rojas Vidal' });
    await r.resultado.toggle('REG_1_2', 'docente');
    expect(r.resultado.getValor('REG_1_2', 'docente')).toBe('Carlos Rojas Vidal');
  });

  it('si se sale de la pantalla mientras llega la respuesta, no queda el dato', async () => {
    const d = diferida();
    api.revelarCampo.mockReturnValueOnce(d.promesa);
    const r = renderHook(() => useRevealCampo());
    const pendiente = r.resultado.toggle('REG_1_2', 'celular');
    r.desmontar();
    d.resolver({ valor: '71234567' });
    await pendiente;
    expect(r.inspeccionar().getValor('REG_1_2', 'celular')).toBeNull();
  });
});

describe('F14-R1b useRevealEstudiante: respuesta tardía', () => {
  it('si se pulsa Ocultar todo mientras llega la respuesta, el dato no aparece', async () => {
    const d = diferida();
    api.revelarEstudianteCampo.mockReturnValueOnce(d.promesa);
    const r = renderHook(() => useRevealEstudiante());
    const pendiente = r.resultado.toggle(41, 'ci');
    r.resultado.ocultarTodo();
    d.resolver({ valor: '7654321' });
    await pendiente;
    expect(r.resultado.getValor(41, 'ci')).toBeNull();
  });

  it('sin Ocultar todo la respuesta se muestra', async () => {
    api.revelarEstudianteCampo.mockResolvedValueOnce({ valor: '7654321' });
    const r = renderHook(() => useRevealEstudiante());
    await r.resultado.toggle(41, 'ci');
    expect(r.resultado.getValor(41, 'ci')).toBe('7654321');
  });
});
