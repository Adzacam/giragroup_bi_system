// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('react-chartjs-2', () => ({
  Line: ({ data }) => <div data-testid="chart-line">{JSON.stringify(data)}</div>,
  Bar: ({ data }) => <div data-testid="chart-bar">{JSON.stringify(data)}</div>,
}));
vi.mock('../../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('../../../../api/glosarioApi', () => ({ default: { obtener: vi.fn().mockResolvedValue({ terminos: [] }) } }));

import PrediccionPage from '../prediccion/PrediccionPage.jsx';
import { bandaMape } from '../prediccion/bandaPrecision.js';
import { buildCaso1Data, buildCaso3Data, buildCaso4Data } from '../prediccion/chartConfig.js';

afterEach(() => { cleanup(); });

const macro = {
  caso1_demanda_global: {
    n_observaciones: 3,
    periodos_historicos: ['2026-03', '2026-04', '2026-05'],
    valores_historicos: [100, 120, 110],
    periodos_proyectados: ['2026-06', '2026-07'],
    forecast_hw: [419.68, 430.12],
    ic_lower_95: [324.04, 330.5],
    ic_upper_95: [515.33, 530.7],
    recta_ols_full: [1, 2, 3, 4, 5],
    pendiente_ols_mes: 3.5762,
    cagr_historico_pct: 0.09,
    mape_pct: 13.82,
    rmse: 48.8,
  },
  caso2_demanda_programa: {
    matriz_viabilidad: [
      { programa: 'Diplomado Alfa', tipo: 'DIPLOMADO', total_historico: 321, anio_anterior: 2025, anio_actual: 2026, inscritos_anio_anterior: 100, inscritos_anio_actual: 90, cagr_pct: -3.2, proyeccion_6m: 77, tendencia_ols: 1.5, decision_sugerida: 'Continuar', badge_color: 'green', justificacion: 'Demanda estable.' },
      { programa: 'Curso Beta', tipo: 'CURSO', total_historico: 50, anio_anterior: 2025, anio_actual: 2026, inscritos_anio_anterior: 10, inscritos_anio_actual: 20, cagr_pct: 5, proyeccion_6m: 12, tendencia_ols: 0.5, decision_sugerida: 'Reestructurar', badge_color: 'amber', justificacion: 'Revisar.' },
    ],
  },
  caso3_metas_mensuales: {
    meses_etiquetas: ['Oct 26', 'Nov 26'],
    meta_catalogo_bs: [1000, 1100],
    ejecutado_real_bs: [900, 1200],
    proyecciones_hw: [{ periodo: '2027-01', monto_proyectado_bs: 1570695.99, ic95_lower: 1053184.76, ic95_upper: 2058602.28 }],
    mes_actual: { periodo: 'Diciembre 2026', meta_mes_bs: 1165112, cierre_proyectado_hw_bs: 1570695.99, cumplimiento_proyectado_pct: 134.8 },
    rmse: 205502.58,
  },
  caso4_metas_anuales: {
    anios_historicos: [2023, 2024, 2025],
    valores_historicos_bs: [9321214.83, 10000000, 12000000],
    proyecciones_ols: [{ periodo: '2026', monto_proyectado_bs: 16162057.78, ic_lower: 15353954.89, ic_upper: 16970160.67 }],
    gestion_actual: 2026,
    meta_anual_institucional_bs: 17973400,
    recaudado_acumulado_bs: 5695043.78,
    pendiente_anual_bs: 2360251.66,
    cagr_historico_pct: 22.85,
    porcentaje_avance_meta: 31.7,
  },
};

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PrediccionPage
        macroData={macro}
        isLoading={false}
        horizonte={6}
        onHorizonteChange={() => {}}
        onRecalcular={() => {}}
        searchProg=""
        onSearchProgChange={() => {}}
      />
    </QueryClientProvider>,
  );
}
const irA = (nombre) => fireEvent.click(screen.getByRole('tab', { name: nombre }));

describe('C7 proyecciones', () => {
  it('banda de precisión sigue la escala de Lewis del glosario del backend', () => {
    expect(bandaMape(13.82).clave).toBe('buena');
    expect(bandaMape(19.99).clave).toBe('buena');
    expect(bandaMape(20).clave).toBe('aceptable');
    expect(bandaMape(50).clave).toBe('aceptable');
    expect(bandaMape(50.1).clave).toBe('debil');
    expect(bandaMape(null).clave).toBe('sin');
  });

  it('cada caso tiene su botón de glosario', () => {
    montar();
    const casos = [['Demanda', 'la demanda de estudiantes'], ['Programas', 'los programas'], ['Metas mensuales', 'las metas mensuales'], ['Tendencia anual', 'la tendencia anual']];
    for (const [tab, titulo] of casos) {
      irA(tab);
      expect(screen.getByRole('button', { name: `Glosario de ${titulo}` })).toBeTruthy();
    }
  });

  it('Caso 1 muestra el MAPE con banda en texto y los números del servicio', () => {
    montar();
    const banda = document.querySelector('[data-banda="buena"]');
    expect(banda.textContent).toMatch(/buena/i);
    expect(screen.getAllByText(/13,82/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/RMSE: 48.8/).length).toBeGreaterThan(0);
    const datos = JSON.parse(screen.getByTestId('chart-line').textContent);
    expect(datos.datasets[1].data.slice(-2)).toEqual([419.68, 430.12]);
    expect(datos.datasets[2].fill).toBe('+1');
    expect(datos.datasets[2].data.slice(-2)).toEqual([515.33, 530.7]);
    expect(datos.datasets[3].data.slice(-2)).toEqual([324.04, 330.5]);
  });

  it('Caso 2 y Caso 4 indican que no tienen banda de precisión; Caso 3 usa RMSE', () => {
    montar();
    irA('Programas');
    expect(document.querySelector('[data-banda="sin"]').textContent).toMatch(/sin banda/i);
    irA('Metas mensuales');
    const t3 = screen.getByText(/no hay banda de precisión/i);
    expect(t3).toBeTruthy();
    expect(screen.getAllByText(/205[.\s]?503/).length).toBeGreaterThan(0);
    irA('Tendencia anual');
    expect(screen.getByText(/no se evalúa su precisión/i)).toBeTruthy();
  });

  it('bandas sombreadas en Caso 3 y Caso 4 con las cifras del servicio', () => {
    const d3 = buildCaso3Data(macro, false);
    expect(d3.labels.at(-1)).toBe('Ene 27');
    const sup = d3.datasets.find((d) => d.label === 'Banda de confianza 95 %');
    expect(sup.fill).toBe('+1');
    expect(sup.data.at(-1)).toBe(2058602.28);
    const d4 = buildCaso4Data(macro, false);
    const b4 = d4.datasets.find((d) => /Banda indicativa \(solo/.test(d.label));
    expect(b4.data.at(-1)).toBe(16970160.67);
    expect(buildCaso1Data(macro, false).datasets.filter((d) => d.ocultarLeyenda)).toHaveLength(1);
  });

  it('DetallePrediccion abre como PanelLateral y Esc lo cierra', () => {
    montar();
    irA('Programas');
    const fila = screen.getByText('Diplomado Alfa').closest('tr');
    fila.focus();
    fireEvent.click(fila);
    const panel = screen.getByRole('dialog');
    expect(panel.className).toContain('tb-panel');
    expect(within(panel).getByText('Detalle Analítico: Diplomado Alfa')).toBeTruthy();
    expect(within(panel).getByText('Demanda estable.')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('el panel del Caso 1 muestra las cifras del servicio', () => {
    montar();
    fireEvent.click(screen.getByRole('button', { name: /Expandir tabla histórica de Demanda Global/ }));
    const panel = screen.getByRole('dialog');
    expect(within(panel).getByText('419.68 alumnos')).toBeTruthy();
    expect(within(panel).getByText('324.04')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('no se muestran códigos KPI-NN', () => {
    montar();
    for (const tab of ['Demanda', 'Programas', 'Metas mensuales', 'Tendencia anual']) irA(tab);
    expect(document.body.textContent).not.toMatch(/KPI-\d+/);
  });
});
