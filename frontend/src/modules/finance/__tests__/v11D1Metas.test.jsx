// @vitest-environment jsdom
// V1.1-D1: metas de gestión (D1.1 cifras = endpoint, D1.2 12 meses con «—» en los sin dato).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { acumular, semaforo, filasMensuales, seriesAcumuladas, rangoMeses } from '../metas/utilMetas';

vi.mock('../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));
vi.mock('react-chartjs-2', () => ({
  Line: ({ data }) => <div data-testid="chart-line">{JSON.stringify(data.datasets.map((d) => d.data))}</div>,
}));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));
vi.mock('../../../api/areasApi', () => ({
  default: { financiera: { resumen: vi.fn() }, facetas: vi.fn() },
  limpiar: (p) => p,
}));

import areasApi from '../../../api/areasApi';
import MetasGestion from '../MetasGestion';

const mes = (m, ejecutado, meta, extra = {}) => ({
  mes: m, ejecutado, meta_mensual: meta, meta_anual_celda: null,
  cumplimiento_pct: ejecutado == null ? null : (ejecutado / meta) * 100, cerrado: false, ejecutado_anio_anterior: 50, ...extra,
});
const MESES = [
  mes(1, 120, 100, { cerrado: true }), mes(2, 90, 100, { cerrado: true }), mes(3, 85, 100, { cerrado: true }),
  mes(4, 50, 100), ...Array.from({ length: 8 }, (_, i) => mes(i + 5, null, 100)),
];
const RESUMEN = {
  gestion: 2026, ejecutado: 345, meta_anual: 1200, ejecutado_cerrado: 295, meta_a_la_fecha: 300,
  ultimo_mes_cerrado: 3, pct_avance_anual: 28.75, pct_a_la_fecha: 98.33, delta_interanual_pct: 15,
  ejecutado_anio_anterior: 600, ejecutado_anio_anterior_comparable: 200, meses_comparados: [1, 2, 3, 4],
  mes_seleccionado: null, meses: MESES, filtros_no_aplicables: { escuela: 'La meta es institucional.' }, fuente: 'fuente de prueba',
};

function montar(resumen = RESUMEN, setFiltros = vi.fn(), filtros = {}) {
  areasApi.financiera.resumen.mockResolvedValue(resumen);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MetasGestion filtros={filtros} params={{}} setFiltros={setFiltros} activa />
    </QueryClientProvider>,
  );
  return setFiltros;
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('lógica pura', () => {
  it('acumula solo meses con dato y deja null los demás', () => {
    expect(acumular([10, 20, null, 5])).toEqual([10, 30, null, 35]);
    const s = seriesAcumuladas(MESES);
    expect(s.ejecutado.slice(0, 5)).toEqual([120, 210, 295, 345, null]);
    expect(s.meta[11]).toBe(1200);
    expect(s.anterior[11]).toBe(600);
  });
  it('semáforo en los límites', () => {
    expect(semaforo(100).clave).toBe('ok');
    expect(semaforo(99.99).clave).toBe('warn');
    expect(semaforo(85).clave).toBe('warn');
    expect(semaforo(84.99).clave).toBe('bad');
    expect(semaforo(null).clave).toBe('sin');
    expect(semaforo(100).texto).toBe('Cumple');
  });
  it('siempre 12 filas aunque el endpoint traiga menos', () => {
    expect(filasMensuales(MESES, 2)).toHaveLength(12);
    const f = filasMensuales([mes(1, 5, 10)], null);
    expect(f).toHaveLength(12);
    expect(f[5].ejecutado).toBeNull();
  });
  it('rango de meses comparados', () => {
    expect(rangoMeses([1, 2, 3, 4])).toBe('ene–abr');
    expect(rangoMeses([2])).toBe('feb');
    expect(rangoMeses([])).toBeNull();
  });
});

describe('MetasGestion', () => {
  it('D1.1 muestra ejecutado y % de avance tal como los entrega el endpoint', async () => {
    montar();
    const tile = await screen.findByRole('article', { name: /^Ejecutado 2026:/ });
    expect(tile.getAttribute('aria-label')).toContain('Bs 345');
    const avance = screen.getByRole('article', { name: /^% de avance de la meta anual:/ });
    expect(avance.getAttribute('aria-label')).toContain('28,8 %');
    expect(screen.getByRole('heading', { name: '¿Estamos cumpliendo el objetivo de ingresos?' })).toBeTruthy();
    expect(screen.getByText(/meses cerrados hasta marzo/)).toBeTruthy();
    expect(screen.getByText(/meses comparados ene–abr/)).toBeTruthy();
    expect(screen.getByText(/La meta es institucional/)).toBeTruthy();
    expect(screen.getByRole('article', { name: /^Avance de marzo \(último mes cerrado\)/ })).toBeTruthy();
  });

  it('D1.2 la tabla tiene 12 filas y los meses sin dato muestran «—»', async () => {
    montar();
    const tabla = await screen.findByRole('table', { name: 'Detalle mensual de metas' });
    const filas = within(tabla).getAllByRole('row').slice(1);
    expect(filas).toHaveLength(12);
    const dic = within(filas[11]).getAllByRole('cell').map((c) => c.textContent);
    expect(dic.slice(2)).toEqual(['Bs 100', '—', '—'].map((x, i) => (i === 0 ? dic[2] : x)));
    expect(within(filas[11]).queryByText(/Bs 0\b/)).toBeNull();
    expect(within(filas[3]).getByText('en curso')).toBeTruthy();
  });

  it('el semáforo lleva texto además de color', async () => {
    montar();
    const tabla = await screen.findByRole('table', { name: 'Detalle mensual de metas' });
    const filas = within(tabla).getAllByRole('row').slice(1);
    expect(within(filas[0]).getByText('Cumple')).toBeTruthy();
    expect(filas[2].querySelector('[data-semaforo="warn"]')).toBeTruthy();
    expect(within(filas[2]).getByText('Cerca')).toBeTruthy();
    // El mes 4 está en curso: no se juzga (ni «Retraso» ni rojo), se marca «Parcial».
    expect(filas[3].querySelector('[data-semaforo="curso"]')).toBeTruthy();
    expect(within(filas[3]).getByText('Parcial')).toBeTruthy();
    expect(filas[3].querySelector('[data-semaforo="bad"]')).toBeNull();
  });

  it('clic en una fila llama setFiltros con el mes', async () => {
    const setFiltros = montar();
    const tabla = await screen.findByRole('table', { name: 'Detalle mensual de metas' });
    const filas = within(tabla).getAllByRole('row').slice(1);
    fireEvent.click(within(filas[1]).getAllByRole('cell')[3]);
    expect(setFiltros).toHaveBeenCalledWith({ mes: '2' });
    fireEvent.click(within(filas[2]).getByRole('button', { name: 'Marzo' }));
    expect(setFiltros).toHaveBeenLastCalledWith({ mes: '3' });
  });

  it('mes seleccionado: se resalta y el tile usa su avance', async () => {
    montar({ ...RESUMEN, mes_seleccionado: 2 }, vi.fn(), { mes: '2' });
    expect(await screen.findByRole('article', { name: /^Avance de febrero:/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Febrero' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('valores null → «Sin dato»', async () => {
    montar({ ...RESUMEN, meta_anual: null, pct_avance_anual: null, delta_interanual_pct: null });
    const tile = await screen.findByRole('article', { name: /^Meta anual:/ });
    expect(within(tile).getByText('Sin dato')).toBeTruthy();
    expect(screen.getByRole('article', { name: /^Variación interanual:/ }).textContent).toContain('Sin dato');
  });

  it('gestión null → EstadoVacio con el motivo', async () => {
    montar({ gestion: null, motivo: 'No hay gestión cargada.', meses: [] });
    await waitFor(() => expect(screen.getByText(/No hay gestión cargada\./)).toBeTruthy());
    expect(screen.queryByRole('table')).toBeNull();
  });
});
