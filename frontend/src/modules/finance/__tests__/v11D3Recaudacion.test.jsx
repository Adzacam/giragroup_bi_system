// @vitest-environment jsdom
// V1.1-D3: recaudación y cobranzas (sin facturado: no se estima el % de cobro).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { pctCobro, serieMensual, filtrarProgramas, etiquetaMes } from '../recaudacion/utilRecaudacion';

vi.mock('../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));
vi.mock('react-chartjs-2', () => ({
  Bar: ({ data }) => <div data-testid="chart-bar">{JSON.stringify(data?.labels || [])}</div>,
}));
vi.mock('../../../api/areasApi', () => ({
  limpiar: (p = {}) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== '')),
  default: { financiera: { cobranza: vi.fn() }, facetas: vi.fn() },
}));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));

import areasApi from '../../../api/areasApi';
import RecaudacionCobranzas from '../RecaudacionCobranzas';

const MOTIVO = 'Facturado sin fuente: fact_cobranzas_proyectadas tiene 0 filas; no se deriva ni se estima, por lo que el % de cobro no se puede calcular.';
const COBRANZA = {
  filtros_no_aplicables: {}, total: { cobrado: 1000, deuda: 200, facturado: null, pct_cobro: null },
  por_mes: [
    { gestion: 2025, mes: 2, cobrado: 400, deuda: 10, facturado: null },
    { gestion: 2024, mes: 12, cobrado: 300, deuda: 20, facturado: null },
    { gestion: 2025, mes: 1, cobrado: 300, deuda: 30, facturado: null },
  ],
  por_programa: [
    { programa: 'DIPLOMADO EN MEDICINA ESTÉTICA', cobrado: 600, deuda: 100, facturado: null },
    { programa: 'MAESTRÍA EN FINANZAS', cobrado: 400, deuda: 100, facturado: null },
  ],
  por_escuela: [{ escuela: 'Salud', cobrado: 600, deuda: 100 }], por_tipo: [{ tipo: 'Diplomado', cobrado: 1000, deuda: 200 }],
  facturado: null, pct_cobro: null, motivo: MOTIVO, fuente: 'fact_situacion_financiera',
};
const FACETAS = { facetas: { programa: [{ valor: 'DIPLOMADO EN MEDICINA ESTÉTICA', n: 1 }, { valor: 'MAESTRÍA EN FINANZAS', n: 1 }] } };

function montar(props = {}) {
  areasApi.financiera.cobranza.mockResolvedValue(COBRANZA);
  areasApi.facetas.mockResolvedValue(FACETAS);
  const setFiltros = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(
    <QueryClientProvider client={qc}>
      <RecaudacionCobranzas filtros={{}} params={{}} setFiltros={setFiltros} activa {...props} />
    </QueryClientProvider>,
  );
  return { ...r, setFiltros };
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('D3.1 pctCobro', () => {
  it('redondea a 1 decimal y devuelve null si falta o es 0', () => {
    expect(pctCobro(1, 3)).toBe(33.3);
    expect(pctCobro(50, 100)).toBe(50);
    expect(pctCobro(10, null)).toBeNull();
    expect(pctCobro(10, 0)).toBeNull();
    expect(pctCobro(null, 10)).toBeNull();
  });
  it('con facturado null la UI muestra el motivo literal y ningún %', async () => {
    montar();
    expect(await screen.findByText(MOTIVO)).toBeTruthy();
    expect(screen.getByText('Facturado, precio de lista y % de cobro: sin fuente')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '% de cobro' })).toBeNull();
  });
});

describe('D3.2 búsqueda por programa', () => {
  it('elegir un programa exacto llama setFiltros({ programa })', async () => {
    const { setFiltros } = montar();
    await screen.findByText(MOTIVO);
    await screen.findByText('Fuente: fact_situacion_financiera.');
    const q = screen.getByLabelText('Buscar programa');
    await vi.waitFor(() => expect(document.querySelectorAll('datalist option').length).toBe(2));
    fireEvent.change(q, { target: { value: 'diplomado en medicina estetica' } });
    expect(setFiltros).toHaveBeenCalledWith({ programa: 'DIPLOMADO EN MEDICINA ESTÉTICA' });
  });
  it('el texto parcial reduce las filas sin llamar a setFiltros', async () => {
    const { setFiltros } = montar();
    await screen.findByText(MOTIVO);
    const tabla = screen.getByRole('table', { name: 'Recaudación por programa' });
    expect(within(tabla).getAllByRole('row').length).toBe(3);
    fireEvent.change(screen.getByLabelText('Buscar programa'), { target: { value: 'finanz' } });
    expect(within(screen.getByRole('table', { name: 'Recaudación por programa' })).getAllByRole('row').length).toBe(2);
    expect(setFiltros).not.toHaveBeenCalled();
  });
  it('muestra «Quitar programa» solo con filtro activo', async () => {
    const { setFiltros } = montar({ filtros: { programa: 'MAESTRÍA EN FINANZAS' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Quitar programa' }));
    expect(setFiltros).toHaveBeenCalledWith({ programa: '' });
  });
  it('sin filtro no hay botón quitar', async () => {
    montar();
    await screen.findByText(MOTIVO);
    expect(screen.queryByRole('button', { name: 'Quitar programa' })).toBeNull();
  });
});

describe('serie mensual y utilidades', () => {
  it('ordena cronológicamente con etiqueta «Ene 2025»', async () => {
    const s = serieMensual(COBRANZA.por_mes);
    expect(s.etiquetas).toEqual(['Dic 2024', 'Ene 2025', 'Feb 2025']);
    expect(s.cobrado).toEqual([300, 300, 400]);
    expect(s.hayFacturado).toBe(false);
    expect(etiquetaMes(2025, 1)).toBe('Ene 2025');
    montar();
    expect((await screen.findByTestId('chart-bar')).textContent).toBe(JSON.stringify(['Dic 2024', 'Ene 2025', 'Feb 2025']));
  });
  it('filtrarProgramas ignora tildes y mayúsculas', () => {
    expect(filtrarProgramas([{ programa: 'MAESTRÍA' }, { programa: 'CURSO' }], 'maestria')).toHaveLength(1);
  });
});
