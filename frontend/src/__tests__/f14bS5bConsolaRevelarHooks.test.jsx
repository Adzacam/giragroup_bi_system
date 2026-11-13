// F14B-S5b: el estado de lo revelado en la consola de BETO (hooks sin DOM, con el ejecutor mínimo de hooks).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { auth, api } = vi.hoisted(() => ({
  auth: { value: { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true } },
  api: { revelarCampo: vi.fn() },
}));

vi.mock('react', async () => {
  const real = await vi.importActual('react');
  const { hooks } = await import('./helpers/hookRunner.js');
  return { ...real, ...hooks, default: { ...real, ...hooks } };
});
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth.value }));
vi.mock('../api/dataopsApi', () => ({
  dataopsApi: { revelarCampo: (...a) => api.revelarCampo(...a), revelarCi: vi.fn(), getEventosTarea: vi.fn() },
}));
vi.mock('../api/academicApi', () => ({ academicApi: { revelarEstudianteCampo: vi.fn() } }));
vi.mock('../services/sileoToast', () => ({ sileoToast: { error: vi.fn() } }));

import { renderHook, vaciar } from './helpers/hookRunner.js';
import { clavesSinLinea, useRevelacionConsola, textoVisible } from '../modules/dataops/components/ConsolaBeto';
import { registroCensura } from '../utils/censura';

const FILA = (n) => `ESTUDIANTE: Rodrigo Mamani Quispe | CI: 4892019 LP | NOTA: ${n}`;
const linea = (n) => ({
  n, clave: `e-${n}`, clase: 'evento', id_registro: `REG_12_${n}`, archivo: 'acta.xlsx', fila: n,
  texto: 'ESTUDIANTE: •••• | CI: ••••019 LP', etapa: 'CI_EXACTA', banda: 'ALTA', decision: 'AUTOMATICO', indice: 90, entidades: [],
});
const rango = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => linea(a + i));

let props;
const montar = (extra = {}) => {
  props = { tareaId: 7, abierta: true, lineas: rango(1, 5), ...extra };
  const r = renderHook(() => useRevelacionConsola(props));
  return {
    r,
    get v() { return r.resultado; },
    cambiar(nuevo) { props = { ...props, ...nuevo }; r.rerender(); },
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  auth.value = { role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true };
  api.revelarCampo.mockImplementation(async (id, campo) => ({ valor: FILA(id.split('_')[2]), campo, auditado: true }));
  registroCensura._reiniciar();
});

describe('F14B-S5b · revelar y ocultar una línea', () => {
  it('Ver llama una vez al endpoint auditado con REG_n_m y campo raw; Ocultar no vuelve a llamarlo', async () => {
    const m = montar();
    await m.v.revelador.toggle('REG_12_3', 'raw');
    expect(api.revelarCampo).toHaveBeenCalledTimes(1);
    expect(api.revelarCampo).toHaveBeenCalledWith('REG_12_3', 'raw');
    expect(m.v.revelador.getValor('REG_12_3', 'raw')).toBe(FILA('3'));
    expect(m.v.revelados).toBe(1);
    expect(m.v.revelador.getValor('REG_12_4', 'raw')).toBeNull();     // las otras líneas siguen enmascaradas

    await m.v.revelador.toggle('REG_12_3', 'raw');
    expect(m.v.revelador.getValor('REG_12_3', 'raw')).toBeNull();
    expect(m.v.revelados).toBe(0);
    expect(api.revelarCampo).toHaveBeenCalledTimes(1);
  });

  it('cada fila revelada es una revelación aparte (una fila de bitácora por línea)', async () => {
    const m = montar();
    await m.v.revelador.toggle('REG_12_1', 'raw');
    await m.v.revelador.toggle('REG_12_2', 'raw');
    expect(api.revelarCampo).toHaveBeenCalledTimes(2);
    expect(m.v.revelados).toBe(2);
  });

  it('lo revelado sigue en su línea cuando llegan eventos nuevos y las posiciones cambian', async () => {
    const m = montar();
    await m.v.revelador.toggle('REG_12_4', 'raw');
    m.cambiar({ lineas: rango(1, 9) });                         // llegan eventos
    expect(m.v.revelador.getValor('REG_12_4', 'raw')).toBe(FILA('4'));
    m.cambiar({ lineas: rango(3, 12) });                        // las dos primeras salen del tope; la 4 cambia de índice
    expect(m.v.revelador.getValor('REG_12_4', 'raw')).toBe(FILA('4'));
    expect(m.v.revelados).toBe(1);
    expect(api.revelarCampo).toHaveBeenCalledTimes(1);          // no se vuelve a pedir
  });

  it('una línea revelada que sale del tope de 500 pierde lo revelado', async () => {
    const m = montar({ lineas: rango(1, 500) });
    await m.v.revelador.toggle('REG_12_1', 'raw');
    await m.v.revelador.toggle('REG_12_250', 'raw');
    m.cambiar({ lineas: rango(2, 501) });                        // la 1 salió
    expect(m.v.revelador.getValor('REG_12_1', 'raw')).toBeNull();
    expect(m.v.revelador.getValor('REG_12_250', 'raw')).toBe(FILA('250'));
    expect(m.v.revelados).toBe(1);
  });

  it('el revelador no cambia de identidad con cada consulta (las líneas memorizadas no se redibujan)', async () => {
    const m = montar();
    const antes = m.v.revelador;
    m.cambiar({ lineas: [...props.lineas, linea(6)] });
    m.cambiar({ lineas: [...props.lineas, linea(7)] });
    expect(m.v.revelador).toBe(antes);
    await m.v.revelador.toggle('REG_12_2', 'raw');
    expect(m.v.revelador).not.toBe(antes);                       // solo al cambiar lo revelado
  });
});

describe('F14B-S5b · lo revelado se borra', () => {
  it('cerrar la consola borra lo revelado y una respuesta tardía no lo vuelve a mostrar', async () => {
    const m = montar();
    await m.v.revelador.toggle('REG_12_2', 'raw');
    m.cambiar({ abierta: false });
    expect(m.v.revelados).toBe(0);
    expect(m.v.revelador.getValor('REG_12_2', 'raw')).toBeNull();

    // Ver pulsado justo antes de cerrar: la respuesta llega después del cierre
    m.cambiar({ abierta: true });
    let soltar;
    api.revelarCampo.mockImplementationOnce(() => new Promise((res) => { soltar = () => res({ valor: FILA('3') }); }));
    const pendiente = m.v.revelador.toggle('REG_12_3', 'raw');
    m.cambiar({ abierta: false });
    soltar();
    await pendiente;
    await vaciar();
    expect(m.v.revelados).toBe(0);
    expect(m.v.revelador.getValor('REG_12_3', 'raw')).toBeNull();
  });

  it('reabrir la consola no devuelve lo que estaba revelado', async () => {
    const m = montar();
    await m.v.revelador.toggle('REG_12_2', 'raw');
    m.cambiar({ abierta: false });
    m.cambiar({ abierta: true });
    expect(m.v.revelador.getValor('REG_12_2', 'raw')).toBeNull();
  });

  it('cambiar de tarea borra lo revelado', async () => {
    const m = montar();
    await m.v.revelador.toggle('REG_12_2', 'raw');
    await m.v.revelador.toggle('REG_12_5', 'raw');
    expect(m.v.revelados).toBe(2);
    m.cambiar({ tareaId: 8 });   // mismas líneas: aísla la regla de cambio de tarea de la poda por tope
    expect(m.v.revelados).toBe(0);
    expect(m.v.revelador.getValor('REG_12_2', 'raw')).toBeNull();
  });

  it('Ocultar todo borra todo lo revelado sin llamar de nuevo al servidor', async () => {
    const m = montar();
    await m.v.revelador.toggle('REG_12_1', 'raw');
    await m.v.revelador.toggle('REG_12_2', 'raw');
    m.v.ocultarTodo();
    expect(m.v.revelados).toBe(0);
    expect(api.revelarCampo).toHaveBeenCalledTimes(2);
  });

  it('salir de la pantalla (desmontar) borra lo revelado', async () => {
    const m = montar();
    await m.v.revelador.toggle('REG_12_2', 'raw');
    m.r.desmontar();
    expect(m.r.inspeccionar().revelados).toBe(0);
  });

  it('un 403 no revela nada y no deja estado', async () => {
    api.revelarCampo.mockRejectedValueOnce({ response: { status: 403 } });
    const m = montar();
    await m.v.revelador.toggle('REG_12_2', 'raw');
    expect(m.v.revelados).toBe(0);
  });
});

describe('F14B-S5b · el copiado y las claves huérfanas', () => {
  it('Copiar sale de las líneas enmascaradas: lo revelado no entra', async () => {
    const m = montar();
    await m.v.revelador.toggle('REG_12_2', 'raw');
    expect(m.v.revelador.getValor('REG_12_2', 'raw')).toContain('4892019');
    const copiado = textoVisible(props.lineas);
    expect(copiado).not.toContain('Rodrigo');
    expect(copiado).not.toMatch(/\d{7,}/);
  });

  it('clavesSinLinea devuelve solo las claves cuya línea ya no existe', () => {
    expect(clavesSinLinea({}, rango(1, 3))).toEqual([]);
    expect(clavesSinLinea({ 'REG_12_1:raw': 'x', 'REG_12_2:raw': 'y' }, rango(2, 3))).toEqual(['REG_12_1:raw']);
    expect(clavesSinLinea({ 'REG_12_2:raw': 'y' }, [])).toEqual(['REG_12_2:raw']);
    expect(clavesSinLinea({ 'REG_12_2:raw': 'y' }, [{ clave: 's', clase: 'salto' }])).toEqual(['REG_12_2:raw']);
  });
});
