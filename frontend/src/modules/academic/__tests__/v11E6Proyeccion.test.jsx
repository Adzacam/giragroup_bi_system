// @vitest-environment jsdom
// V1.1-E6: proyección de alumnos (cifras = endpoint, mismos argumentos de la API, PrecisionTile, no aplicables, panel de viabilidad).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MACRO from './fixtures/E6_macro_h6.json';
import GLOBAL from './fixtures/E6_alumnos_GLOBAL.json';
import CURSO from './fixtures/E6_alumnos_CURSO.json';
import { filtrosNoAplicables, filtrarViabilidad, precisionDe, etiquetaPeriodo, construirSerie } from '../proyeccion/utilProyeccionAlumnos';

vi.mock('../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));
vi.mock('react-chartjs-2', () => ({
  Line: ({ data }) => <div data-testid="chart-line">{JSON.stringify(data.labels)}</div>,
}));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));
vi.mock('../../../api/forecastApi', () => ({
  default: { getAnaliticaPredictivaMacro: vi.fn(), getForecastAlumnos: vi.fn(), getViabilidadProgramas: vi.fn() },
}));

import forecastApi from '../../../api/forecastApi';
import ProyeccionAlumnos from '../ProyeccionAlumnos';

function montar(filtros = {}) {
  forecastApi.getAnaliticaPredictivaMacro.mockResolvedValue(MACRO);
  forecastApi.getForecastAlumnos.mockImplementation(async (tipo) => (tipo === 'CURSO' ? CURSO : GLOBAL));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ProyeccionAlumnos filtros={filtros} params={{}} setFiltros={vi.fn()} activa />
    </QueryClientProvider>,
  );
}
const fmt = (v) => new Intl.NumberFormat('es', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v);
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('E6 proyección de alumnos', () => {
  it('utilidades', () => {
    expect(etiquetaPeriodo('2026-06')).toBe('Jun 26');
    expect(Object.keys(filtrosNoAplicables({ escuela: 'X', tipo: '', gestion: 2026 }))).toEqual(['gestion', 'escuela']);
    expect(filtrarViabilidad([{ programa: 'DIPLOMADO EN MEDICINA ESTÉTICA', tipo: 'DIPLOMADO' }], 'estetica')).toHaveLength(1);
    expect(precisionDe(MACRO.caso1_demanda_global, null, 'GLOBAL').mape).toBe(13.82);
    expect(precisionDe(null, CURSO.data, 'CURSO')).toMatchObject({ mape: null, motivo: 'La API no entrega MAPE para esta agregación.' });
    expect(construirSerie(null, CURSO.data, 'CURSO').historico.every((v) => v === null)).toBe(true);
  });

  it('E6.1 cifras = endpoint y la API se llama con los mismos argumentos (defecto y al cambiar agregación)', async () => {
    montar();
    await screen.findByText('Proyección por mes');
    expect(forecastApi.getAnaliticaPredictivaMacro).toHaveBeenCalledWith(6);
    expect(forecastApi.getForecastAlumnos).toHaveBeenCalledWith('GLOBAL', 6);
    const c1 = MACRO.caso1_demanda_global;
    const cuerpo = document.body.textContent.replace(/\s/g, '');
    c1.forecast_hw.forEach((v) => expect(cuerpo).toContain(fmt(v)));
    expect(cuerpo).toContain(`${fmt(c1.ic_lower_95[0])}a${fmt(c1.ic_upper_95[0])}`);
    expect(screen.getByTestId('chart-line').textContent).toContain('Jun 26');

    fireEvent.click(screen.getByRole('button', { name: 'Cursos' }));
    await waitFor(() => expect(forecastApi.getForecastAlumnos).toHaveBeenCalledWith('CURSO', 6));
    expect(forecastApi.getAnaliticaPredictivaMacro).toHaveBeenCalledWith(6);
    await waitFor(() => expect(screen.getByTestId('chart-line').textContent).toContain('Dic 26'));
    expect(screen.getByText(/La API no entrega MAPE para esta agregación/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    await waitFor(() => expect(forecastApi.getForecastAlumnos).toHaveBeenCalledWith('CURSO', 3));
  });

  it('PrecisionTile con el MAPE de GLOBAL y su banda', async () => {
    montar();
    await screen.findByText('Proyección por mes');
    expect(screen.getByText('Error del modelo (MAPE)')).toBeTruthy();
    expect(document.body.textContent).toContain('13,82');
    expect(screen.getByText(/Precisión buena/)).toBeTruthy();
  });

  it('aviso de no aplicables con un filtro activo', async () => {
    montar({ escuela: 'ESC' });
    expect(await screen.findByText(/Sin filtro por escuela/)).toBeTruthy();
    expect(screen.getByText(/la proyección es institucional o por tipo de programa/)).toBeTruthy();
  });

  it('panel de viabilidad abre, busca y cierra con Esc', async () => {
    montar();
    const boton = await screen.findByRole('button', { name: 'Ver viabilidad por programa' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(boton);
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain(MACRO.caso2_demanda_programa.matriz_viabilidad[0].programa);
    fireEvent.change(screen.getByLabelText('Buscar programa'), { target: { value: 'zzzz' } });
    expect(await screen.findByText('Ningún programa coincide')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
