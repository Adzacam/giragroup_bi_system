// @vitest-environment jsdom
// V1.1-D5: convenios (cifras = endpoint, institución × gestión, vacío con motivo).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { topInstituciones, comparacionPorGestion } from '../rentabilidad/utilRentabilidad';

vi.mock('../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));
vi.mock('react-chartjs-2', () => ({
  Scatter: () => <canvas />,
  Bar: ({ data }) => <canvas data-testid="bar" data-series={data.datasets.length} data-etiquetas={data.labels.join('|')} />,
  Line: () => <canvas />,
}));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));
vi.mock('../../../api/areasApi', () => ({
  default: { financiera: { rentabilidad: vi.fn(), techos: vi.fn() }, facetas: vi.fn() },
  limpiar: (o) => o,
}));

import areasApi from '../../../api/areasApi';
import RentabilidadProgramas from '../RentabilidadProgramas';

const TECHOS = {
  filtros_no_aplicables: {},
  total: { n_inscritos: 4298, monto_convenio: 1753770.7, n_programas: 188, n_convenios: 204 },
  por_institucion: [
    { institucion: 'ACOBOL', gestion: 2024, n_inscritos: 111, monto_convenio: 168700, n_programas: 1, n_convenios: 1 },
    { institucion: 'CODESING', gestion: 2024, n_inscritos: 92, monto_convenio: 40300, n_programas: 7, n_convenios: 7 },
    { institucion: 'CODESING', gestion: 2025, n_inscritos: 270, monto_convenio: 73670, n_programas: 13, n_convenios: 15 },
  ],
  fuente: 'fuente de convenios',
};

function montar(techos = TECHOS) {
  areasApi.financiera.techos.mockResolvedValue(techos);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/financiero/rentabilidad?sub=convenios']}>
        <RentabilidadProgramas filtros={{}} params={{}} setFiltros={vi.fn()} activa />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('D5', () => {
  it('suma gestiones por institución y arma una serie por gestión', () => {
    expect(topInstituciones(TECHOS.por_institucion, 10)).toEqual([
      { nombre: 'CODESING', valor: 362 }, { nombre: 'ACOBOL', valor: 111 },
    ]);
    const c = comparacionPorGestion(TECHOS.por_institucion, 8);
    expect(c.gestiones).toEqual([2024, 2025]);
    expect(c.series[1].datos).toEqual([270, 0]);
  });

  it('D5.1: las cifras mostradas son las del endpoint (total y una fila)', async () => {
    montar();
    const tiles = await screen.findByLabelText('Indicadores de convenios');
    const txt = tiles.textContent;
    expect(txt).toMatch(/4\.?298/);
    expect(txt).toMatch(/1\.?753\.?771/);
    expect(txt).toMatch(/188/);
    expect(txt).toMatch(/204/);
    const tabla = screen.getByRole('table', { name: 'convenios por institución y gestión' });
    const fila = within(tabla).getAllByRole('row').find((r) => /ACOBOL/.test(r.textContent));
    expect(fila.textContent).toMatch(/2024/);
    expect(fila.textContent).toMatch(/111/);
    expect(fila.textContent).toMatch(/168\.?700/);
    expect(screen.getByTestId('bar').getAttribute('data-series')).toBe('2');
  });

  it('sin convenios muestra el motivo y la acción', async () => {
    montar({ ...TECHOS, por_institucion: [] });
    expect(await screen.findByText('La fuente no trae convenios para estos filtros')).toBeTruthy();
    expect(screen.getByText('Quita filtros o cambia la gestión')).toBeTruthy();
  });
});
