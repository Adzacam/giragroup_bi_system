// F14B-S5: cada campo censurado se revela con su propia llamada auditada y vuelve a ocultarse (hooks sin DOM).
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

import { renderHook } from './helpers/hookRunner.js';
import { useRevealCampo } from '../modules/dataops/hooks/useRevealCi';
import { useCampoRegistro } from '../hooks/useCampoCensurado';
import { registroCensura } from '../utils/censura';

const VALORES = {
  nombre: 'Ana Maria Perez',
  sugerencia: 'Ana Maria Perez Quiroga',
  raw: 'NOMBRE: Ana Maria Perez | CI: 4892019 LP',
  ejemplo: 'CI: 4892019 | NOMBRE: Ana Maria Perez',
  valor: '4892019 LP',
};

beforeEach(() => {
  vi.clearAllMocks();
  auth.value = { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true };
  // Como el servidor de S5: la respuesta de nombre ya no trae la sugerencia ni la línea original.
  api.revelarCampo.mockImplementation(async (_id, campo) => ({ valor: VALORES[campo], campo, auditado: true }));
  registroCensura._reiniciar();
});

describe('F14B-S5 useRevealCampo: un campo, una revelación', () => {
  it.each(Object.keys(VALORES))('Ver %s llama una vez al endpoint auditado con ese campo y Ocultar no vuelve a llamarlo', async (campo) => {
    const r = renderHook(() => useRevealCampo());
    await r.resultado.toggle('55', campo);
    expect(api.revelarCampo).toHaveBeenCalledTimes(1);
    expect(api.revelarCampo).toHaveBeenCalledWith('55', campo);
    expect(r.resultado.getValor('55', campo)).toBe(VALORES[campo]);

    await r.resultado.toggle('55', campo);
    expect(r.resultado.getValor('55', campo)).toBeNull();
    expect(api.revelarCampo).toHaveBeenCalledTimes(1);

    await r.resultado.toggle('55', campo);
    expect(api.revelarCampo).toHaveBeenCalledTimes(2);
  });

  it('revelar el nombre no revela la persona del padrón ni la línea original', async () => {
    const r = renderHook(() => useRevealCampo());
    api.revelarCampo.mockResolvedValueOnce({ valor: VALORES.nombre, sugerencia: VALORES.sugerencia, raw: VALORES.raw });
    await r.resultado.toggle('55', 'nombre');
    expect(r.resultado.getValor('55', 'nombre')).toBe(VALORES.nombre);
    expect(r.resultado.getValor('55', 'sugerencia')).toBeNull();
    expect(r.resultado.getValor('55', 'raw')).toBeNull();
  });

  it('ocultar el nombre no toca los otros campos revelados del mismo caso', async () => {
    const r = renderHook(() => useRevealCampo());
    await r.resultado.toggle('55', 'nombre');
    await r.resultado.toggle('55', 'sugerencia');
    r.resultado.ocultar('55', 'nombre');
    expect(r.resultado.getValor('55', 'nombre')).toBeNull();
    expect(r.resultado.getValor('55', 'sugerencia')).toBe(VALORES.sugerencia);
  });

  it('el valor de un aviso se pide con su id AVISO-n y ocultarTodo lo borra', async () => {
    const r = renderHook(() => useRevealCampo());
    await r.resultado.toggle('AVISO-7', 'valor');
    expect(api.revelarCampo).toHaveBeenCalledWith('AVISO-7', 'valor');
    expect(r.resultado.getValor('AVISO-7', 'valor')).toBe(VALORES.valor);
    r.resultado.ocultarTodo();
    expect(r.resultado.getValor('AVISO-7', 'valor')).toBeNull();
  });

  it('un error 403 no deja valor a la vista', async () => {
    api.revelarCampo.mockRejectedValueOnce({ response: { status: 403 } });
    const r = renderHook(() => useRevealCampo());
    await r.resultado.toggle('55', 'raw');
    expect(r.resultado.getValor('55', 'raw')).toBeNull();
  });
});

describe('F14B-S5 useCampoRegistro con los campos nuevos', () => {
  it.each([['sugerencia', 'nombre del padrón'], ['raw', 'línea original'], ['ejemplo', 'ejemplo del grupo'], ['valor', 'valor recibido']])(
    'campo %s: alterna entre la máscara y el valor, con permiso de ADMIN',
    async (campo, etiqueta) => {
      const r = renderHook(() => useCampoRegistro({ id: 'X-1', campo, etiqueta }));
      expect(r.resultado.revelado).toBe(false);
      expect(r.resultado.deshabilitado).toBe(false);
      await r.resultado.alternar();
      r.rerender();
      expect(r.resultado.revelado).toBe(true);
      expect(r.resultado.valor).toBe(VALORES[campo]);
      await r.resultado.alternar();
      r.rerender();
      expect(r.resultado.revelado).toBe(false);
      expect(api.revelarCampo).toHaveBeenCalledTimes(1);
    },
  );

  it('un rol sin permiso no puede revelar y no llama al servidor', async () => {
    auth.value = { role: 'ANALISTA_FINANCIERO', user: { role: 'ANALISTA_FINANCIERO' }, isAuthenticated: true };
    const r = renderHook(() => useCampoRegistro({ id: 'AVISO-7', campo: 'valor' }));
    expect(r.resultado.deshabilitado).toBe(true);
    await r.resultado.alternar();
    expect(api.revelarCampo).not.toHaveBeenCalled();
  });
});
