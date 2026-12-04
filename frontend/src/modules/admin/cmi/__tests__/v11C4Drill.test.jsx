// @vitest-environment jsdom
// V1.1-C4: drilldown de KPI en PanelLateral (pestañas, desglose, reconciliación, sin código fuera de la ficha).
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import CmiDetalleKpi from '../CmiDetalleKpi';
import cmiApi from '../../../../api/cmiApi';

vi.mock('../../../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', isDark: false, toggleTheme: vi.fn() }),
}));
vi.mock('react-chartjs-2', () => ({
  Line: ({ data }) => <div data-testid="chart-line">{JSON.stringify(data?.labels || [])}</div>,
}));
vi.mock('../../../../api/cmiApi', () => ({
  default: { getHistorialKpi: vi.fn(), getDesgloseKpi: vi.fn() },
}));

const HISTORIAL = {
  codigo: 'KPI-08', nombre: 'Tasa de aprobación', descripcion: 'Módulos aprobados sobre el total.', unidad: 'PCT', sentido: 'MAX',
  perspectiva: 'APRENDIZAJE', corte_mes_cerrado: true, dimensiones_desglose: ['mes', 'modulo'],
  formula: '100 × aprobados ÷ total', fuente: 'Actas de calificaciones',
  serie: [
    { gestion: 2024, valor: 90, meta: 85, semaforo: 'VERDE' },
    { gestion: 2025, valor: 76.5, meta: 85, semaforo: 'AMBAR' },
  ],
};
const DESGLOSE = {
  codigo: 'KPI-08', gestion: 2025, dimension: 'mes', dimension_nombre: 'Mes', dimensiones: ['mes', 'modulo'],
  aditivo: false, peso: 'calificaciones', nota: null, total: 76.5, total_recalculado: 76.5, reconcilia: true, cobertura_pct: 100, motivo: null,
  filas: [
    { etiqueta: 'Enero', valor: 80, n: 100, aporte_pct: 60 },
    { etiqueta: 'Febrero', valor: 70, n: 66, aporte_pct: 40 },
  ],
};

function montar(props = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <CmiDetalleKpi codigo="KPI-08" gestion={2025} onClose={props.onClose || (() => {})} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const irADesglose = async () => {
  await screen.findByRole('tablist');
  fireEvent.click(screen.getByRole('tab', { name: 'Desglose' }));
};

beforeEach(() => {
  cmiApi.getHistorialKpi.mockResolvedValue(HISTORIAL);
  cmiApi.getDesgloseKpi.mockResolvedValue(DESGLOSE);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('CmiDetalleKpi (C4)', () => {
  it('usa el nombre como título del panel y solo con codigo reconstruye la lectura', async () => {
    montar();
    expect(await screen.findByRole('heading', { level: 2, name: 'Tasa de aprobación' })).toBeTruthy();
    expect(await screen.findByText(/bajo la meta/)).toBeTruthy();
  });

  it('las pestañas cambian con las flechas, Inicio y Fin', async () => {
    montar();
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Resumen', 'Evolución', 'Desglose', 'Ficha']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Evolución' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByTestId('chart-line')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Evolución' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Ficha' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Ficha' }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Resumen' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Resumen' }), { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Ficha' }).getAttribute('aria-selected')).toBe('true');
  });

  it('Esc llama a onClose', async () => {
    const onClose = vi.fn();
    montar({ onClose });
    await screen.findByRole('tablist');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('el código solo aparece como «Identificador» en la Ficha', async () => {
    montar();
    await screen.findByRole('tablist');
    const dialogo = screen.getByRole('dialog');
    const sinCodigo = () => !/KPI-\d\d/.test(dialogo.textContent) && !/KPI-\d\d/.test(dialogo.innerHTML.replace(/id="[^"]*"/g, ''));
    for (const t of ['Resumen', 'Evolución', 'Desglose']) {
      fireEvent.click(screen.getByRole('tab', { name: t }));
      if (t === 'Desglose') await screen.findByText('Enero');
      expect(sinCodigo()).toBe(true);
    }
    expect(dialogo.getAttribute('aria-label') || '').not.toMatch(/KPI-/);
    fireEvent.click(screen.getByRole('tab', { name: 'Ficha' }));
    const dt = screen.getByText('Identificador');
    expect(dt.nextElementSibling.textContent).toBe('KPI-08');
    expect(screen.getByText(/Calculado hasta/)).toBeTruthy();
  });

  it('el desglose muestra todas las dimensiones, el peso y el clic en fila filtra; Esc limpia antes de cerrar', async () => {
    const onClose = vi.fn();
    montar({ onClose });
    await irADesglose();
    const sel = await screen.findByLabelText('Desglosar por');
    expect([...sel.querySelectorAll('option')].map((o) => o.value)).toEqual(['mes', 'modulo']);
    expect(screen.getByRole('columnheader', { name: /Peso/ })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: /Aporte %/ })).toBeTruthy();
    expect(screen.getByText('Febrero')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Enero' }));
    expect(screen.queryByText('Febrero')).toBeNull();
    expect(screen.getByText('Fila: Enero')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Febrero')).toBeTruthy();
    expect(screen.queryByText('Fila: Enero')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cambiar de dimensión vuelve a pedir el desglose con dim', async () => {
    montar();
    await irADesglose();
    const sel = await screen.findByLabelText('Desglosar por');
    fireEvent.change(sel, { target: { value: 'modulo' } });
    await waitFor(() => expect(cmiApi.getDesgloseKpi).toHaveBeenCalledWith('KPI-08', { dim: 'modulo', gestion: 2025 }));
  });

  it('reconcilia=false muestra un aviso visible', async () => {
    cmiApi.getDesgloseKpi.mockResolvedValue({ ...DESGLOSE, reconcilia: false, total_recalculado: 70.1 });
    montar();
    await irADesglose();
    const aviso = await screen.findByRole('alert');
    expect(aviso.textContent).toMatch(/no reconcilia/);
  });

  it('un KPI sin desglose muestra EstadoVacio con el motivo', async () => {
    cmiApi.getDesgloseKpi.mockResolvedValue({
      codigo: 'KPI-18', gestion: 2025, dimension: null, dimensiones: [], filas: [], total: null, reconcilia: null,
      motivo: 'No tienen programa ni mes asociados.',
    });
    montar();
    await irADesglose();
    expect(await screen.findByText('No tienen programa ni mes asociados.')).toBeTruthy();
    expect(screen.getByText('Este indicador no tiene desglose')).toBeTruthy();
    expect(screen.queryByLabelText('Desglosar por')).toBeNull();
  });

  it('con el kpi del scorecard usa sus datos y la fila de la lectura menciona la gestión anterior', async () => {
    montar({
      kpi: { ...HISTORIAL, valor: 76.5, meta: 85, sentido: 'MAX', unidad: 'PCT', semaforo: 'AMBAR', delta: -13.5, tendencia: 'EMPEORA', valor_anterior: 90, umbral_verde: 85, umbral_ambar: 70 },
    });
    expect(await screen.findByText(/empeoró frente a 2024/)).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByRole('img', { name: /Medidor/ })).toBeTruthy();
  });

  it('funciona sin router (la dimensión queda en estado local)', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><CmiDetalleKpi codigo="KPI-08" gestion={2025} onClose={() => {}} /></QueryClientProvider>);
    await irADesglose();
    const sel = await screen.findByLabelText('Desglosar por');
    fireEvent.change(sel, { target: { value: 'modulo' } });
    await waitFor(() => expect(cmiApi.getDesgloseKpi).toHaveBeenCalledWith('KPI-08', { dim: 'modulo', gestion: 2025 }));
  });

  it('error del historial sin kpi muestra mensaje y reintento', async () => {
    cmiApi.getHistorialKpi.mockRejectedValue(new Error('x'));
    montar();
    expect(await screen.findByText(/No se pudo cargar el detalle/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });
});
