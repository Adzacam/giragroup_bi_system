// @vitest-environment jsdom
// V1.1-C5: vista por perspectiva (sin buscador, sin códigos KPI-NN, ≥ 2 bloques por perspectiva, pregunta estratégica).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DesglosePerspectiva from '../scorecard/DesglosePerspectiva';
import { etiquetaMultilinea, metaEjecutadoMensual, embudoCaptacion, peoresPreguntas } from '../perspectiva/util';

vi.mock('../../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));
vi.mock('react-chartjs-2', () => ({
  Bar: ({ data }) => <div data-testid="chart-bar">{JSON.stringify(data?.labels || [])}</div>,
  Line: () => <div data-testid="chart-line" />,
  Doughnut: () => <div data-testid="chart-doughnut" />,
}));
vi.mock('../../../../api/cmiApi', () => ({ default: { getDetallePerspectiva: vi.fn() } }));
vi.mock('../perspectiva/perspectivaApi', () => ({
  default: {
    getEvaluacionDocente: vi.fn(async () => ({
      total: { pct_satisfaccion: 81.5 },
      por_pregunta: [
        { pregunta: '1. EL DOCENTE EXPLICA CLARO', pct_satisfaccion: 70, n: 100 },
        { pregunta: '2. LOS RECURSOS SON ACCESIBLES', pct_satisfaccion: 90, n: 100 },
      ],
    })),
    getAlertasPorRegla: vi.fn(async () => ({ total_casos: 12, reglas_resumen: [{ motivo: 'HOMONIMIA', etiqueta: 'Posible homonimia', n: 12 }] })),
  },
}));
vi.mock('../../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));

import cmiApi from '../../../../api/cmiApi';

const kpi = (n, extra = {}) => ({
  codigo: `KPI-${String(n).padStart(2, '0')}`, nombre: `Indicador número ${n} con nombre bastante largo`, descripcion: 'd',
  unidad: 'PCT', sentido: 'MAX', valor: 50, valor_anterior: 45, delta: 5, meta: 80, semaforo: 'AMBAR', tendencia: 'MEJORA', orden: n, ...extra,
});

const PERSP = (codigo, extra = {}) => ({
  codigo, nombre: `Perspectiva ${codigo}`, objetivo: 'Objetivo X', pregunta: '¿Cómo logramos esto?', peso: 25, orden: 1, indice: 70,
  indicadores: 2, verdes: 0, ambar: 2, rojos: 0, sin_evaluar: 0, kpis: [kpi(2), kpi(1)], ...extra,
});

const SERIES = {
  FINANCIERA: {
    metas_mensual: [{ mes: 1, nombre_mes: 'Enero', categoria: 'PROGRAMAS', ejecutado: 100, meta: 80 }, { mes: 1, nombre_mes: 'Enero', categoria: 'TECHOS_CERRADOS', ejecutado: 10, meta: 0 }],
    cartera_estado: [{ estado_cartera: 'Mora', n_estudiantes: 8, deuda_bs: 300, pagado_bs: 10, cuotas_impagas: 3 }, { estado_cartera: 'Vigente', n_estudiantes: 30, deuda_bs: 90, pagado_bs: 150, cuotas_impagas: 1 }],
  },
  CLIENTES: {
    captacion_mensual: [{ mes: 7, leads: 500, inscritos: 50 }],
    captacion_cobertura: [{ meses_con_dato: 1, meses_gestion: 12, desde: 'julio', hasta: 'julio' }],
    inscritos_programa: [{ programa: 'DIPLOMADO EN UN NOMBRE MUY LARGO QUE NO SE DEBE CORTAR NUNCA', inscritos: 40 }],
  },
  PROCESOS_INTERNOS: { dataops_documento: [{ tipo_fuente: 'ACTA', documentos: 3, registros: 100, confianza_media_pct: 99, consolidado_directo: 90, revision_hitl: 10 }] },
  APRENDIZAJE: { riesgo_estudiante: [{ nivel_prioridad: 'SIN_ALERTA', estudiantes: 10 }, { nivel_prioridad: 'CRITICA', estudiantes: 2 }] },
};

function montar(codigo, series = SERIES[codigo], onAbrirKpi = vi.fn()) {
  cmiApi.getDetallePerspectiva.mockResolvedValue({ codigo, gestion: 2025, series, kpis_personalizados: [], graficos_personalizados: [] });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(
    <QueryClientProvider client={qc}>
      <DesglosePerspectiva perspectiva={PERSP(codigo)} gestion={2025} onVolver={() => {}} onAbrirKpi={onAbrirKpi} />
    </QueryClientProvider>,
  );
  return { ...r, onAbrirKpi };
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('C5 vista por perspectiva', () => {
  it.each(Object.keys(SERIES))('%s: sin buscador, sin KPI-NN y ≥ 2 bloques con datos o EstadoVacio', async (codigo) => {
    const { container } = montar(codigo);
    await screen.findAllByRole('heading', { level: 3 });
    await vi.waitFor(() => expect(container.querySelectorAll('[data-bloque]').length).toBeGreaterThanOrEqual(2));
    expect(container.querySelectorAll('input[type="search"]').length).toBe(0);
    const html = container.innerHTML;
    expect(/KPI-\d\d/.test(container.textContent)).toBe(false);
    [...container.querySelectorAll('[title],[aria-label]')].forEach((el) => {
      expect(/KPI-\d\d/.test(`${el.getAttribute('title') || ''} ${el.getAttribute('aria-label') || ''}`)).toBe(false);
    });
    expect(html).toContain('¿Cómo logramos esto?');
    expect(html).toContain('Pregunta estratégica');
  });

  it('cada bloque trae un gráfico, un listado o un EstadoVacio explicado', async () => {
    const { container } = montar('CLIENTES', { captacion_mensual: [{ mes: 7, leads: 0, inscritos: 5 }], inscritos_programa: [] });
    await vi.waitFor(() => expect(container.textContent).toContain('Sin interesados registrados'));
    expect(container.textContent).toContain('Motivo:');
    expect(container.textContent).toContain('Sin inscripciones por programa');
  });

  it('muestra los nombres completos, sin cortar a 26 caracteres', async () => {
    montar('CLIENTES');
    expect(await screen.findAllByText('DIPLOMADO EN UN NOMBRE MUY LARGO QUE NO SE DEBE CORTAR NUNCA')).not.toHaveLength(0);
  });

  it('una KpiTile por KPI con nombre; abre el detalle con clic y con teclado, en orden de indicador', () => {
    const { container, onAbrirKpi } = montar('FINANCIERA');
    const botones = container.querySelectorAll('.pv-tile__abrir');
    expect(botones).toHaveLength(2);
    expect(botones[0].getAttribute('aria-label')).toContain('Indicador número 1');
    fireEvent.click(botones[0]);
    expect(onAbrirKpi).toHaveBeenCalledWith('KPI-01');
    fireEvent.keyDown(botones[1], { key: 'Enter' });
    expect(onAbrirKpi).toHaveBeenCalledWith('KPI-02');
    fireEvent.keyDown(botones[1], { key: ' ' });
    expect(onAbrirKpi).toHaveBeenCalledTimes(3);
  });

  it('el gráfico de avance rotula con nombres cortos, no con códigos', async () => {
    montar('FINANCIERA');
    const charts = await screen.findAllByTestId('chart-bar');
    const avance = charts.find((c) => c.textContent.includes('Indicador'));
    expect(avance).toBeTruthy();
    expect(avance.textContent).not.toMatch(/KPI-\d\d/);
  });

  it('chips de estado filtran y hay glosario en el título', () => {
    const { container } = montar('FINANCIERA');
    fireEvent.click(screen.getByRole('button', { name: 'En meta' }));
    expect(container.textContent).toContain('Ningún indicador coincide');
    expect(screen.getAllByRole('button', { name: /glosario|\?/i }).length).toBeGreaterThanOrEqual(1);
    expect(within(container).getByRole('combobox', { name: 'Ordenar indicadores' })).toBeTruthy();
    expect(container.textContent).toContain('Orden: Indicador');
  });
});

describe('C5 utilidades', () => {
  it('etiquetaMultilinea parte en líneas ≤ 18 y limita a 3', () => {
    const l = etiquetaMultilinea('Tasa de permanencia de estudiantes activos del programa vigente', 18);
    expect(l.length).toBeLessThanOrEqual(3);
    l.forEach((x) => expect(x.length).toBeLessThanOrEqual(18));
  });
  it('metaEjecutadoMensual acumula solo meses con ejecución', () => {
    const m = metaEjecutadoMensual([
      { mes: 1, meta: 100, ejecutado: 50 }, { mes: 2, meta: 100, ejecutado: null }, { mes: 2, meta: 100, ejecutado: null },
    ]);
    expect(m[0].acumPct).toBe(50);
    expect(m[1].acumPct).toBeNull();
    expect(metaEjecutadoMensual([{ mes: 1, meta: null, ejecutado: null }])).toBeNull();
  });
  it('embudoCaptacion y peoresPreguntas', () => {
    expect(embudoCaptacion([{ leads: 0, inscritos: 3 }]).hayLeads).toBe(false);
    expect(embudoCaptacion([{ leads: 10, inscritos: 2 }]).conversion).toBe(20);
    const p = peoresPreguntas([{ pregunta: '1. A', pct_satisfaccion: 90 }, { pregunta: '2. B', pct_satisfaccion: 60 }], 1);
    expect(p).toEqual([{ nombre: 'B', valor: 60 }]);
  });
});
