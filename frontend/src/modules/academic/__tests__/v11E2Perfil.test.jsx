// @vitest-environment jsdom
// V1.1-E2: perfil demográfico (k-anonimato, sin PII, vacíos con motivo, 403).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { celdaK, esSuprimida, itemsTitulado } from '../perfil/utilPerfil';

vi.mock('../../../api/areasApi', () => ({
  default: { academica: { perfil: vi.fn(), inscritos: vi.fn() }, facetas: vi.fn() },
  limpiar: (o) => o,
}));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));

import areasApi from '../../../api/areasApi';
import PerfilDemografico from '../PerfilDemografico';

const dimVacia = (c) => ({ base: 6784, con_dato: 0, filas: [], k_min: 5, motivo: `la fuente no trae ${c}; 0 de 6784 estudiantes con dato` });
const REAL = {
  k_min: 5, estudiantes: 6784,
  dimensiones: { genero: dimVacia('genero'), rango_etario: dimVacia('edad'), ciudad: dimVacia('ciudad'), nivel_academico: dimVacia('nivel_academico'), ocupacion: dimVacia('ocupacion') },
  filtros_aplicados: {}, filtros_no_aplicables: [],
};
const INSCRITOS = {
  total: { registros: 23773, estudiantes: 6784 },
  estados: { arca: { filas: [{ etiqueta: 'Titulado', q: 14379, estudiantes: 4253 }, { etiqueta: 'No Titulado', q: 9394, estudiantes: 2707 }] } },
};
const CON_DATOS = {
  ...REAL,
  dimensiones: { ...REAL.dimensiones, genero: { base: 6784, con_dato: 43, k_min: 5, motivo: null, filas: [{ etiqueta: 'Femenino', n: 40, pct: 93 }, { etiqueta: 'Otro', n: 3, pct: 7 }] } },
};

function montar(perfil, inscritos = INSCRITOS) {
  if (perfil instanceof Error) areasApi.academica.perfil.mockRejectedValue(perfil);
  else areasApi.academica.perfil.mockResolvedValue(perfil);
  areasApi.academica.inscritos.mockResolvedValue(inscritos);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><PerfilDemografico filtros={{}} params={{}} setFiltros={vi.fn()} activa /></MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('E2 lógica pura', () => {
  it('E2.1 celdaK oculta n < k', () => {
    expect(celdaK(3, 5)).toBe('< 5');
    expect(celdaK(4, 5)).toBe('< 5');
    expect(celdaK(5, 5)).not.toMatch(/</);
    expect(celdaK(40, 5)).toBe('40');
    expect(esSuprimida({ n: 3 }, 5)).toBe(true);
    expect(esSuprimida({ n: 40, suprimida: true }, 5)).toBe(true);
  });
  it('titulado usa la columna estudiantes', () => {
    const t = itemsTitulado(INSCRITOS.estados.arca, 5);
    expect(t.items.map((i) => i.valor)).toEqual([4253, 2707]);
    expect(t.suma).toBe(6960);
  });
});

describe('E2 vista', () => {
  it('JSON real: 5 EstadoVacio con su motivo literal y nota de vista vacía', async () => {
    montar(REAL);
    await screen.findByText('¿Quién es nuestro estudiante?');
    await waitFor(() => expect(screen.getAllByText(/Se mostrará cuando la fuente traiga este dato/)).toHaveLength(5));
    for (const m of Object.values(REAL.dimensiones).map((d) => d.motivo)) {
      expect(document.body.textContent).toContain(m);
    }
    expect(screen.getByRole('note').textContent).toMatch(/ninguna dimensión demográfica/);
  });

  it('datos ficticios: n=3 se muestra «< 5» y nunca «3»; n=40 sí', async () => {
    const { container } = montar(CON_DATOS);
    await screen.findAllByText(/Femenino/);
    const texto = container.textContent;
    expect(texto).toContain('< 5');
    expect(screen.getByText('Otro').closest('li').textContent).not.toMatch(/\b3\b/);
    expect(screen.getByText('Otro').closest('li').textContent).not.toMatch(/7,0/);
    expect(document.querySelector('svg[aria-label*="Género"]').getAttribute('aria-label')).not.toMatch(/Otro/);
  });

  it('dona titulado con estudiantes del endpoint y nota de suma mayor al total', async () => {
    montar(REAL);
    await waitFor(() => expect(document.querySelector('svg[aria-label*="Titulado"]')).toBeTruthy());
    const label = document.querySelector('svg[aria-label*="Titulado"]').getAttribute('aria-label');
    expect(label).toMatch(/Titulado 61,1 %/);
    expect(label).toMatch(/No Titulado 38,9 %/);
    expect(document.body.textContent).toMatch(/supera el total/);
  });

  it('E2.2: sin PII en el DOM', async () => {
    montar(CON_DATOS);
    await screen.findAllByText(/Femenino/);
    const t = document.body.textContent;
    expect(t).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(t).not.toMatch(/(?<![\d.,])\d{7,8}(?![\d.,])/);
    expect(document.querySelector('table')).toBeNull();
  });

  it('403: mensaje de permiso', async () => {
    montar(Object.assign(new Error('403'), { response: { status: 403 } }));
    await screen.findByText('Sin permiso');
    expect(document.body.textContent).toContain('Solo dirección académica, marketing y administración (decisión D-E1)');
  });
});
