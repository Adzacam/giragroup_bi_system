// @vitest-environment jsdom
// V1.1-D6: proyección financiera (cifras = endpoint, mismos argumentos de la API, aviso de no aplicables, PrecisionTile).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MACRO from './fixtures/D6_macro_h6.json';
import METAS_ANUAL from './fixtures/D6_metas_anual_h6.json';
import { etiquetaPeriodo, sumaProyectada, filtrosNoAplicables, fraseCumplimiento } from '../proyeccion/utilProyeccion';

vi.mock('../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));
vi.mock('react-chartjs-2', () => ({
  Line: ({ data }) => <div data-testid="chart-line">{JSON.stringify(data.labels)}</div>,
}));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));
vi.mock('../../../api/forecastApi', () => ({
  default: { getAnaliticaPredictivaMacro: vi.fn(), getForecastMetas: vi.fn() },
}));

import forecastApi from '../../../api/forecastApi';
import ProyeccionFinanciera from '../ProyeccionFinanciera';

function montar(filtros = {}) {
  forecastApi.getAnaliticaPredictivaMacro.mockResolvedValue(MACRO);
  forecastApi.getForecastMetas.mockResolvedValue(METAS_ANUAL);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ProyeccionFinanciera filtros={filtros} params={{}} setFiltros={vi.fn()} activa />
    </QueryClientProvider>,
  );
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('D6 proyección financiera', () => {
  it('utilidades: etiqueta, suma y frase', () => {
    expect(etiquetaPeriodo('2027-01')).toBe('Ene 27');
    expect(sumaProyectada([{ monto_proyectado_bs: 1 }, { monto_proyectado_bs: 2 }])).toBe(3);
    expect(sumaProyectada([])).toBeNull();
    expect(Object.keys(filtrosNoAplicables({ escuela: 'X', tipo: '' }))).toEqual(['escuela']);
    expect(fraseCumplimiento({ periodo: 'Diciembre 2026', cumplimiento_proyectado_pct: 134.8 }).texto).toMatch(/supera la meta/);
    expect(fraseCumplimiento({ periodo: 'Enero 2027', cumplimiento_proyectado_pct: 80 }).texto).toMatch(/por debajo/);
  });

  it('D6.1 las cifras son las del endpoint y la API se llama con horizonte y granularidad', async () => {
    montar();
    await screen.findByText('Proyección por mes');
    expect(forecastApi.getAnaliticaPredictivaMacro).toHaveBeenCalledWith(6);
    expect(forecastApi.getForecastMetas).not.toHaveBeenCalled();
    const c3 = MACRO.caso3_metas_mensuales;
    const fmt = (v) => new Intl.NumberFormat('es-BO', { maximumFractionDigits: 0 }).format(v);
    const cuerpo = document.body.textContent.replace(/\s/g, '');
    c3.proyecciones_hw.forEach((p) => expect(cuerpo).toContain(fmt(p.monto_proyectado_bs).replace(/\s/g, '')));
    expect(cuerpo).toContain(fmt(c3.mes_actual.meta_mes_bs).replace(/\s/g, ''));
    expect(cuerpo).toContain('134,8');
    expect(screen.getByText(/la proyección supera la meta del mes/)).toBeTruthy();
    expect(screen.getByTestId('chart-line').textContent).toContain('Ene 27');
  });

  it('aviso de no aplicables con escuela en filtros', async () => {
    montar({ escuela: 'ESC' });
    expect(await screen.findByText(/Sin filtro por escuela/)).toBeTruthy();
    expect(screen.getByText(/la proyección es institucional/)).toBeTruthy();
  });

  it('PrecisionTile muestra «Sin banda» y el RMSE', async () => {
    montar();
    expect(await screen.findByText('Sin banda')).toBeTruthy();
    expect(screen.getByText('Error del modelo (RMSE)')).toBeTruthy();
    expect(screen.getByText(/La API no entrega MAPE/)).toBeTruthy();
  });

  it('granularidad anual: nota metodológica y marca indicativa', async () => {
    montar();
    await screen.findByText('Proyección por mes');
    fireEvent.click(screen.getByRole('button', { name: 'Anual' }));
    await waitFor(() => expect(forecastApi.getForecastMetas).toHaveBeenCalledWith('ANUAL', 6));
    expect(await screen.findByText(/indicativa — solo descriptiva \(N = 3\)/)).toBeTruthy();
    expect(screen.getByText(METAS_ANUAL.data.nota_metodologica)).toBeTruthy();
  });
});
