// @vitest-environment jsdom
// V1.1-D2: vista de cartera (reconciliación, % de mora, tramos null, censura de alertas).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { deudaEstado, pctMora, reconciliar, itemsEstado } from '../cartera/utilCartera';
import { terminosCartera } from '../cartera/glosarioCartera';

vi.mock('../../../api/areasApi', () => ({
  default: { financiera: { cartera: vi.fn() }, facetas: vi.fn() },
  limpiar: (o) => o,
}));
vi.mock('../../../api/academicApi', () => ({ academicApi: { getAlertasTempranas: vi.fn() } }));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));

import areasApi from '../../../api/areasApi';
import { academicApi } from '../../../api/academicApi';
import CarteraMora from '../CarteraMora';

const CARTERA = {
  filtros_no_aplicables: {},
  total: { n_estudiantes: 100, deuda: 1000, pagado: 50, cuotas_impagas: 40 },
  por_estado: [
    { estado_cartera: 'Vigente', n_estudiantes: 70, deuda: 600, pagado: 40, cuotas_impagas: 5 },
    { estado_cartera: 'Mora', n_estudiantes: 30, deuda: 400, pagado: 10, cuotas_impagas: 35 },
  ],
  por_escuela: [{ escuela: 'Salud', n_estudiantes: 60, deuda: 700, pagado: 30, cuotas_impagas: 20 }, { escuela: 'Leyes', n_estudiantes: 40, deuda: 300, pagado: 20, cuotas_impagas: 20 }],
  top_programas_deuda: [{ programa: 'PROGRAMA DE PRUEBA LARGO NUMERO UNO', n_estudiantes: 10, deuda: 500, pagado: 0, cuotas_impagas: 7 }],
  deuda_sin_programa: 123.45,
  tramos: null,
  tramos_motivo: 'dias_mora presente en 2,3 % de las filas (< 80 %)',
  fuente: 'fuente de prueba',
};

const ALERTAS = {
  estudiantes: [{
    id_estudiante: 9001, ci: '1234567', nombre_completo: 'Zacarias Ficticio Pruebas', nombre_enmascarado: 'Z••• F••• P•••',
    correo: 'zacarias.ficticio@ejemplo.invalid', celular: '70000000', programa: 'PROGRAMA DE PRUEBA', modulo: 'M1',
    cuotas_mora: 3, deuda_mora_bs: 250, cantidad_reglas: 2, prioridad: 'ALTA',
  }],
};

function montar(cartera = CARTERA, setFiltros = vi.fn()) {
  areasApi.financiera.cartera.mockResolvedValue(cartera);
  academicApi.getAlertasTempranas.mockResolvedValue(ALERTAS);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><CarteraMora filtros={{}} params={{}} setFiltros={setFiltros} activa /></MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...r, setFiltros };
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('D2 lógica pura', () => {
  it('D2.1: la suma de segmentos por estado reconcilia con la cartera total', () => {
    expect(itemsEstado(CARTERA.por_estado)[0].tramos.reduce((s, t) => s + t.valor, 0)).toBe(1000);
    expect(reconciliar(CARTERA.por_estado, 1000).ok).toBe(true);
    expect(reconciliar(CARTERA.por_estado, 1000.005).ok).toBe(true);
    expect(reconciliar(CARTERA.por_estado, 1100).ok).toBe(false);
  });
  it('% de mora = mora / total × 100 con un decimal; null sin dato', () => {
    expect(pctMora(CARTERA.por_estado, 1000)).toBe(40);
    expect(pctMora([{ estado_cartera: 'Mora', deuda: 1 }, { estado_cartera: 'Vigente', deuda: 2 }], 3)).toBe(33.3);
    expect(pctMora([{ estado_cartera: 'Vigente', deuda: 5 }], 5)).toBeNull();
    expect(deudaEstado(CARTERA.por_estado, 'mora')).toBe(400);
  });
  it('el glosario define un estado desconocido como viene de la fuente', () => {
    const t = terminosCartera(['Vigente', 'Mora', 'Castigada']);
    expect(t.find((x) => x.termino === 'Estado Castigada').definicion).toBe('Estado tal como viene de la fuente.');
  });
});

describe('D2 vista', () => {
  it('pinta la pregunta, el % de mora y no avisa cuando reconcilia', async () => {
    const { container } = montar();
    await screen.findByText('¿Qué cartera se está perdiendo?');
    await screen.findByLabelText(/% de cartera en mora: 40,0 %/);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(/KPI-\d\d/.test(container.textContent)).toBe(false);
  });

  it('avisa cuando los estados no reconcilian con el total', async () => {
    montar({ ...CARTERA, total: { ...CARTERA.total, deuda: 1200 } });
    const aviso = await screen.findByRole('alert');
    expect(aviso.textContent).toMatch(/no reconcilian/);
  });

  it('tramos null: EstadoVacio con el motivo literal del endpoint y la acción D-B1', async () => {
    montar();
    expect(await screen.findByText('Sin tramos de antigüedad')).toBeTruthy();
    expect(screen.getByText(CARTERA.tramos_motivo, { exact: false })).toBeTruthy();
    expect(screen.getByText(/Se usa el estado de cartera de la fuente \(decisión D-B1\)/)).toBeTruthy();
  });

  it('muestra la deuda sin programa y filtra al hacer clic en un programa', async () => {
    const { setFiltros } = montar();
    fireEvent.click(await screen.findByRole('button', { name: 'PROGRAMA DE PRUEBA LARGO NUMERO UNO' }));
    expect(setFiltros).toHaveBeenCalledWith({ programa: 'PROGRAMA DE PRUEBA LARGO NUMERO UNO' });
    expect(screen.getByText(/Deuda sin programa asignado: Bs 123,45/)).toBeTruthy();
  });

  it('D2.2: ni nombre, CI, correo ni celular aparecen sin censura', async () => {
    montar();
    await screen.findByText('Alertas tempranas financieras');
    await screen.findByLabelText(/Ver cédula|cédula/i, {}, { timeout: 3000 }).catch(() => {});
    await vi.waitFor(() => expect(document.body.textContent).toContain('PROGRAMA DE PRUEBA'));
    const t = document.body.textContent;
    for (const valor of ['1234567', 'Zacarias', 'Ficticio', 'zacarias.ficticio@ejemplo.invalid', '70000000']) {
      expect(t).not.toContain(valor);
    }
  });
});
