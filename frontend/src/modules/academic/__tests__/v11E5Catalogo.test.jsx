// @vitest-environment jsdom
// V1.1-E5: catálogo (orden del endpoint, clic que filtra, motivo de modalidad, buscador de módulos).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { itemsInscritos, itemsIngreso, motivoModalidad } from '../catalogo/utilCatalogo';

vi.mock('../../../api/areasApi', () => ({
  default: { academica: { programas: vi.fn() }, facetas: vi.fn() },
  limpiar: (o) => o,
}));
vi.mock('../../../api/catalogApi', () => ({ catalogApi: { getModulos: vi.fn() } }));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));

import areasApi from '../../../api/areasApi';
import { catalogApi } from '../../../api/catalogApi';
import CatalogoCurricular from '../CatalogoCurricular';

const PROG = {
  por_inscritos: { definicion: 'estudiantes distintos por programa (KPI-19)', filas: [
    { programa: 'PROGRAMA UNO', inscritos: 340 }, { programa: 'PROGRAMA DOS', inscritos: 243 }, { programa: 'PROGRAMA TRES', inscritos: 171 },
  ] },
  por_ingreso: { definicion: 'Σ ingreso por módulo', filas: [
    { modulo: 'MODULO ALFA', programa: 'PROGRAMA UNO', ingreso: 3000 }, { modulo: 'MODULO BETA v. II', programa: null, ingreso: 2000 }, { modulo: 'MODULO GAMA', programa: 'PROGRAMA TRES', ingreso: 1000 },
  ] },
  top: 10, filtros_no_aplicables: [],
};
const FAC = {
  facetas: { escuela: [{ valor: 'Salud', n: 360 }, { valor: 'Leyes', n: 46 }], tipo: [{ valor: 'Diplomado', n: 360 }] },
  no_aplicables: { modalidad: 'La modalidad no existe en ninguna tabla del DW (fact_* ni dim_*); no hay valores que ofrecer.' },
};
const MODS = { total: 2, data: [{ id_modulo: 1, pos_code: 'POS-1', nombre_modulo: 'Módulo de prueba', programa: 'P', nombre_institucion: 'Inst' }], gestiones: [2024] };

function montar(setFiltros = vi.fn(), filtros = {}) {
  areasApi.academica.programas.mockResolvedValue(PROG);
  areasApi.facetas.mockResolvedValue(FAC);
  catalogApi.getModulos.mockResolvedValue(MODS);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><CatalogoCurricular filtros={filtros} params={{}} setFiltros={setFiltros} activa /></MemoryRouter>
    </QueryClientProvider>,
  );
  return setFiltros;
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('E5 lógica pura', () => {
  it('E5.1: no reordena (orden = endpoint)', () => {
    expect(itemsInscritos(PROG.por_inscritos).map((i) => i.nombre)).toEqual(PROG.por_inscritos.filas.map((f) => f.programa));
    expect(itemsIngreso(PROG.por_ingreso).map((i) => i.nombre)).toEqual(PROG.por_ingreso.filas.map((f) => f.modulo));
  });
  it('motivo de modalidad en objeto o lista', () => {
    expect(motivoModalidad({ modalidad: 'x' })).toBe('x');
    expect(motivoModalidad([{ filtro: 'modalidad', motivo: 'y' }])).toBe('y');
    expect(motivoModalidad(null)).toBeNull();
  });
});

describe('E5 vista', () => {
  it('E5.1: los dos rankings se muestran en el orden del endpoint', async () => {
    montar();
    const l1 = await screen.findByRole('list', { name: 'Programas con más inscritos' });
    expect(within(l1).getAllByRole('listitem').map((li) => li.getAttribute('aria-label').split(':')[0])).toEqual(['PROGRAMA UNO', 'PROGRAMA DOS', 'PROGRAMA TRES']);
    const l2 = screen.getByRole('list', { name: 'Módulos con más ingreso' });
    expect(within(l2).getAllByRole('listitem').map((li) => li.getAttribute('aria-label').split(':')[0])).toEqual(['MODULO ALFA', 'MODULO BETA v. II', 'MODULO GAMA']);
  });

  it('clic en un programa llama setFiltros({ programa }); módulo sin programa no es botón', async () => {
    const setFiltros = montar();
    const l1 = await screen.findByRole('list', { name: 'Programas con más inscritos' });
    fireEvent.click(within(l1).getByRole('button', { name: 'PROGRAMA DOS' }));
    expect(setFiltros).toHaveBeenCalledWith({ programa: 'PROGRAMA DOS' });
    const l2 = screen.getByRole('list', { name: 'Módulos con más ingreso' });
    expect(within(l2).queryByRole('button', { name: 'MODULO BETA v. II' })).toBeNull();
    expect(within(l2).getByText('MODULO BETA v. II')).toBeTruthy();
  });

  it('la modalidad muestra el motivo literal del endpoint', async () => {
    montar();
    expect(await screen.findByText(FAC.no_aplicables.modalidad)).toBeTruthy();
    expect(screen.getAllByText(/ni un conteo de programas/).length).toBeGreaterThan(0);
  });

  it('el buscador de módulos llama a catalogApi.getModulos con q y la gestión del filtro', async () => {
    montar(vi.fn(), { gestion: '2024' });
    await screen.findByText('Módulo de prueba');
    fireEvent.change(screen.getByLabelText('Buscar módulo, código POS o programa'), { target: { value: 'estética' } });
    await waitFor(() => expect(catalogApi.getModulos).toHaveBeenCalledWith(expect.objectContaining({ q: 'estética', gestion: 2024 })), { timeout: 2000 });
  });

  it('sin códigos KPI en el DOM', async () => {
    montar();
    await screen.findByRole('list', { name: 'Programas con más inscritos' });
    expect(document.body.textContent).not.toMatch(/KPI-\d+/);
  });
});
