// @vitest-environment jsdom
// V1.1 C1 (sin buscador), C2 (sin «KPI-NN» en el DOM) y C6 (vista general, 1 clic al drilldown).
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../../../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }),
}));
vi.mock('react-chartjs-2', () => ({
  Bar: ({ data }) => <div data-testid="chart-bar">{(data?.labels || []).join('|')}</div>,
  Line: ({ data }) => <div data-testid="chart-line">{(data?.labels || []).join('|')}</div>,
}));
vi.mock('../../../../api/glosarioApi', () => ({ default: { obtener: vi.fn().mockResolvedValue([]) } }));
vi.mock('../CmiDetalleKpi', () => ({
  default: ({ codigo, gestion, kpi }) => (
    <div data-testid="detalle" data-codigo={codigo} data-gestion={gestion} data-nombre={kpi?.nombre || ''} />
  ),
}));
vi.mock('../../../../api/cmiApi', () => ({
  default: { getScorecard: vi.fn(), getResumen: vi.fn() },
}));

import cmiApi from '../../../../api/cmiApi';
import VistaGeneralCmi from '../scorecard/VistaGeneralCmi';
import TarjetaKpi from '../scorecard/TarjetaKpi';
import CmiScorecard from '../scorecard/CmiScorecard';

const KPI = (o) => ({
  descripcion: 'Descripción', unidad: 'PCT', sentido: 'MAX', valor: 50, valor_anterior: 55,
  delta: -5, meta: 80, semaforo: 'ROJO', tendencia: 'EMPEORA', motivo_sin_dato: null, ...o,
});

const SCORECARD = {
  gestion: 2026,
  gestiones: [2025, 2026],
  global: { indice: 70, verdes: 1, ambar: 1, rojos: 1, sin_evaluar: 2, indicadores: 5 },
  perspectivas: [
    {
      codigo: 'FINANCIERA', nombre: 'Financiera', objetivo: 'Sostenibilidad', peso: 50, orden: 1,
      indicadores: 3, verdes: 1, ambar: 1, rojos: 1, indice: 70,
      kpis: [
        KPI({ codigo: 'KPI-03', orden: 2, nombre: 'Morosidad', semaforo: 'AMBAR', sentido: 'MIN', valor: 10, meta: 8, delta: 1 }),
        KPI({ codigo: 'KPI-01', orden: 1, nombre: 'Margen neto', semaforo: 'VERDE', valor: 25, meta: 20, delta: 2, tendencia: 'MEJORA' }),
        KPI({ codigo: 'KPI-08', orden: 3, nombre: 'Ejecución presupuestaria', semaforo: 'ROJO', valor: 40, meta: 80 }),
      ],
    },
    {
      codigo: 'CLIENTES', nombre: 'Estudiantes y mercado', objetivo: 'Captación', peso: 50, orden: 2,
      indicadores: 2, verdes: 0, ambar: 0, rojos: 0, indice: null,
      kpis: [
        KPI({ codigo: 'KPI-12', orden: 1, nombre: 'Retención', valor: null, semaforo: 'SIN_UMBRAL', meta: null, motivo_sin_dato: 'Falta el corte de matrícula.' }),
        KPI({ codigo: 'KPI-13', orden: 2, nombre: 'Satisfacción', valor: 70, semaforo: 'SIN_UMBRAL', meta: null, delta: null, tendencia: null }),
      ],
    },
  ],
};
const RESUMEN = { gestiones: [2025, 2026], global_por_gestion: [], perspectivas_por_gestion: [] };

const conQuery = (ui) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
};

function atributosAccesibles(root) {
  return [...root.querySelectorAll('[title],[aria-label]')]
    .flatMap((el) => [el.getAttribute('title'), el.getAttribute('aria-label')])
    .filter(Boolean);
}
function sinCodigos(root = document.body) {
  expect(root.textContent).not.toMatch(/KPI-\d\d/);
  atributosAccesibles(root).forEach((a) => expect(a).not.toMatch(/KPI-\d\d/));
}

afterEach(() => { cleanup(); vi.clearAllMocks(); document.documentElement.removeAttribute('data-ui-version'); });

describe('C1/C2/C6 VistaGeneralCmi', () => {
  const montar = (onOpenKpi = vi.fn()) => {
    render(conQuery(
      <VistaGeneralCmi scorecard={SCORECARD} resumen={RESUMEN} onOpenKpi={onOpenKpi} onSelectPerspectiva={() => {}} />,
    ));
    return onOpenKpi;
  };

  it('C1.1 no hay input de búsqueda y C2.1 el DOM no contiene KPI-NN (texto, title, aria-label)', () => {
    montar();
    expect(document.querySelectorAll('input[type=search]').length).toBe(0);
    expect(screen.queryByPlaceholderText(/Buscar KPI/i)).toBeNull();
    sinCodigos();
  });

  it('C1 chips de estado filtran el mapa de calor', () => {
    montar();
    const celdas = () => document.querySelectorAll('.cmi-heat-cell');
    expect(celdas().length).toBe(5);
    fireEvent.click(screen.getByRole('button', { name: /^Crítico/ }));
    expect(celdas().length).toBe(1);
    expect(celdas()[0].textContent).toContain('Ejecución presupuestaria');
    fireEvent.click(screen.getByRole('button', { name: /^Sin dato/ }));
    expect(celdas().length).toBe(1);
    expect(celdas()[0].textContent).toContain('Retención');
    fireEvent.click(screen.getByRole('button', { name: /^Todos/ }));
    expect(celdas().length).toBe(5);
  });

  it('C1 el orden por defecto es el campo orden', () => {
    montar();
    const nombres = [...document.querySelectorAll('.cmi-heatmap-row')].find((r) => r.textContent.includes('Margen neto'))
      .querySelectorAll('.cmi-heat-name');
    expect([...nombres].map((n) => n.textContent)).toEqual(['Margen neto', 'Morosidad', 'Ejecución presupuestaria']);
  });

  it('C6.1 cada alerta abre su drilldown en 1 clic, con la brecha en lenguaje claro', () => {
    const onOpenKpi = montar();
    const seccion = document.getElementById('cmi-ov-alertas').closest('section');
    const items = seccion.querySelectorAll('.cmi-alert-item');
    expect(items.length).toBe(2);
    // ROJO primero
    expect(items[0].textContent).toContain('Ejecución presupuestaria');
    expect(items[0].textContent).toMatch(/(pp|%) bajo la meta/);
    expect(items[1].textContent).toContain('Morosidad');
    fireEvent.click(items[0]);
    expect(onOpenKpi).toHaveBeenCalledTimes(1);
    expect(onOpenKpi).toHaveBeenCalledWith('KPI-08');
    fireEvent.click(items[1]);
    expect(onOpenKpi).toHaveBeenLastCalledWith('KPI-03');
  });

  it('C6 cobertura: motivo de cada sin dato y sin umbral, por nombre', () => {
    montar();
    const cob = document.getElementById('cmi-ov-cob').closest('section');
    expect(cob.textContent).toContain('Retención');
    expect(cob.textContent).toContain('Falta el corte de matrícula.');
    expect(cob.textContent).toContain('Satisfacción');
    expect(cob.textContent).toMatch(/meta o umbrales/);
  });
});

describe('C2 TarjetaKpi', () => {
  it('tarjeta clásica no muestra el código', () => {
    render(<TarjetaKpi kpi={{ ...SCORECARD.perspectivas[0].kpis[0] }} onAbrir={() => {}} forceClassicCard />);
    sinCodigos();
    expect(document.body.textContent).toContain('Morosidad');
  });

  it('tarjeta V2 (CardFolderV2) no muestra el código y abre con el código', () => {
    document.documentElement.setAttribute('data-ui-version', 'v2');
    const onAbrir = vi.fn();
    render(<TarjetaKpi kpi={SCORECARD.perspectivas[0].kpis[0]} onAbrir={onAbrir} />);
    sinCodigos();
    fireEvent.click(document.querySelector('.v2-card-folder'));
    expect(onAbrir).toHaveBeenCalledWith('KPI-03');
  });
});

describe('C1/C6 CmiScorecard', () => {
  beforeEach(() => {
    document.documentElement.setAttribute('data-ui-version', 'v2');
    cmiApi.getScorecard.mockResolvedValue(SCORECARD);
    cmiApi.getResumen.mockResolvedValue(RESUMEN);
    window.history.replaceState({}, '', '/cmi');
  });

  it('sin buscador, con la vista general', async () => {
    render(conQuery(<CmiScorecard />));
    await waitFor(() => expect(document.getElementById('cmi-ov-alertas')).not.toBeNull());
    expect(document.querySelectorAll('input[type=search]').length).toBe(0);
    sinCodigos();
  });

  it('abrir una alerta persiste ?kpi= y recargar con ?kpi=KPI-08 reabre el drilldown', async () => {
    const { unmount } = render(conQuery(<CmiScorecard />));
    await waitFor(() => expect(document.getElementById('cmi-ov-alertas')).not.toBeNull());
    fireEvent.click(document.querySelector('.cmi-alert-item'));
    const det = await screen.findByTestId('detalle');
    expect(det.dataset.codigo).toBe('KPI-08');
    expect(det.dataset.gestion).toBe('2026');
    expect(det.dataset.nombre).toBe('Ejecución presupuestaria');
    expect(window.location.search).toContain('kpi=KPI-08');
    unmount();

    window.history.replaceState({}, '', '/cmi?kpi=KPI-08');
    render(conQuery(<CmiScorecard />));
    const det2 = await screen.findByTestId('detalle');
    expect(det2.dataset.codigo).toBe('KPI-08');
  });
});
