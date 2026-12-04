// @vitest-environment jsdom
// V1.1-D4: margen por programa (margen = ingreso − egreso, % con 1 decimal, exclusiones, permisos, menú).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { margenCuadra, filtrarProgramas, puntosDispersion, textoExcluidos } from '../rentabilidad/utilRentabilidad';
import { ROLE_MENUS, ADMIN_OPERATIVE_CLUSTERS } from '../../../v2/navigation/rutasMenu';

vi.mock('../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));
vi.mock('react-chartjs-2', () => ({
  Scatter: ({ data }) => <canvas data-testid="scatter" data-puntos={data.datasets[0].data.length} />,
  Bar: () => <canvas data-testid="bar" />,
  Line: () => <canvas />,
}));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));
vi.mock('../../../api/areasApi', () => ({
  default: { financiera: { rentabilidad: vi.fn(), techos: vi.fn() }, facetas: vi.fn() },
  limpiar: (o) => o,
}));

import areasApi from '../../../api/areasApi';
import RentabilidadProgramas from '../RentabilidadProgramas';

const RENT = {
  filtros_no_aplicables: { gestion: 'El costo es acumulado por programa.' },
  totales: { n_programas: 3, ingreso: 1000, egreso_real: 600, margen: 400, pct_margen: 40 },
  programas: [
    { programa: 'DIPLOMADO EN GESTIÓN', ingreso: 700, egreso_real: 300, margen: 400, pct_margen: 57.1429 },
    { programa: 'MAESTRÍA ÁGIL', ingreso: 200, egreso_real: 250.5, margen: -50.5, pct_margen: -25.25 },
    { programa: 'CURSO BREVE', ingreso: 100, egreso_real: 49.5, margen: 50.5, pct_margen: 50.5 },
  ],
  excluidos: { solo_ingreso: 270, solo_egreso: 7, sin_ingreso_ni_egreso: 293 },
  nota: 'Nota del endpoint.',
  fuente: 'fuente de prueba',
};

function Ubicacion() { const l = useLocation(); return <output data-testid="url">{l.search}</output>; }
function montar({ rent = RENT, rutaInicial = '/financiero/rentabilidad', setFiltros = vi.fn() } = {}) {
  areasApi.financiera.techos.mockResolvedValue({ total: {}, por_institucion: [] });
  areasApi.financiera.rentabilidad.mockImplementation(() => (rent instanceof Error ? Promise.reject(rent) : Promise.resolve(rent)));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[rutaInicial]}>
        <RentabilidadProgramas filtros={{}} params={{}} setFiltros={setFiltros} activa />
        <Ubicacion />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...r, setFiltros };
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('D4 lógica pura', () => {
  it('D4.1: margen = ingreso − egreso en cada fila y en totales (tolerancia 0,01)', () => {
    RENT.programas.forEach((f) => expect(margenCuadra(f)).toBe(true));
    expect(margenCuadra({ ...RENT.totales })).toBe(true);
    expect(margenCuadra({ ingreso: 10, egreso_real: 4, margen: 7 })).toBe(false);
  });
  it('busca sin tildes y arma los puntos (x = egreso, y = % margen)', () => {
    expect(filtrarProgramas(RENT.programas, 'maestria agil')).toHaveLength(1);
    expect(filtrarProgramas(RENT.programas, 'gestion')).toHaveLength(1);
    const p = puntosDispersion(RENT.programas);
    expect(p[1]).toMatchObject({ x: 250.5, y: -25.25 });
  });
  it('redacta los excluidos con las cifras del endpoint', () => {
    expect(textoExcluidos(RENT.excluidos)).toBe('No entran al cálculo: 270 programas solo con ingreso, 7 solo con egreso y 293 sin ninguno de los dos.');
  });
});

describe('D4 vista', () => {
  it('muestra los totales, los excluidos y el aviso de filtro que no aplica', async () => {
    montar();
    await screen.findByLabelText('Indicadores de rentabilidad');
    expect(screen.getByRole('heading', { name: '¿Qué programas dejan margen?' })).toBeTruthy();
    expect(screen.getByLabelText('Indicadores de rentabilidad').textContent).toMatch(/40,0\s*%/);
    expect(screen.getByLabelText('Indicadores de rentabilidad').textContent).toMatch(/Programas con margen calculado/);
    expect(screen.getByText(/270 programas solo con ingreso, 7 solo con egreso y 293 sin ninguno/)).toBeTruthy();
    expect(screen.getByText(/Sin filtro por gestión/)).toBeTruthy();
    expect(screen.getByTestId('scatter').getAttribute('data-puntos')).toBe('3');
  });

  it('la tabla muestra margen = ingreso − egreso y % con un decimal, ordenada por margen', async () => {
    montar();
    const tabla = await screen.findByRole('table', { name: 'margen por programa' });
    const filas = within(tabla).getAllByRole('row').slice(1);
    expect(filas).toHaveLength(3);
    expect(filas[0].textContent).toMatch(/DIPLOMADO EN GESTIÓN/);
    expect(filas[0].textContent).toMatch(/57,1\s*%/);
    expect(filas[1].textContent).toMatch(/CURSO BREVE/);
    expect(filas[2].textContent).toMatch(/-25,3\s*%|−25,3\s*%/);
  });

  it('el clic en un programa filtra y la búsqueda local lo reduce', async () => {
    const { setFiltros } = montar();
    fireEvent.click(await screen.findByRole('button', { name: 'CURSO BREVE' }));
    expect(setFiltros).toHaveBeenCalledWith({ programa: 'CURSO BREVE' });
    fireEvent.change(screen.getByLabelText('Buscar programa'), { target: { value: 'maestria' } });
    expect(screen.queryByRole('button', { name: 'CURSO BREVE' })).toBeNull();
    expect(screen.getByRole('button', { name: 'MAESTRÍA ÁGIL' })).toBeTruthy();
  });

  it('403 muestra la ausencia de permiso con su motivo', async () => {
    const err = Object.assign(new Error('403'), { response: { status: 403 } });
    montar({ rent: err });
    expect(await screen.findByText('Sin permiso para ver la rentabilidad')).toBeTruthy();
    expect(screen.getByText(/Solo analista financiero y administración \(decisión D-D1\)/)).toBeTruthy();
  });

  it('las sub-pestañas son accesibles, escriben sub en la URL y conservan el resto', async () => {
    montar({ rutaInicial: '/financiero/rentabilidad?gestion=2026' });
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    const url = screen.getByTestId('url').textContent;
    expect(url).toContain('sub=convenios');
    expect(url).toContain('gestion=2026');
    expect(screen.getAllByRole('tab')[1].getAttribute('aria-selected')).toBe('true');
  });
});

describe('D4.2 menú', () => {
  it('la entrada de rentabilidad existe en el menú (fuente única del menú v2)', () => {
    const item = ROLE_MENUS.ANALISTA_FINANCIERO.find((i) => i.path === '/financiero/rentabilidad');
    expect(item).toBeTruthy();
    const admin = ADMIN_OPERATIVE_CLUSTERS.flatMap((c) => c.items).find((i) => i.path === '/financiero/rentabilidad');
    expect(admin).toBeTruthy();
  });
});
