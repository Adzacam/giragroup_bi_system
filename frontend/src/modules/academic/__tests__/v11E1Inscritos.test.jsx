// @vitest-environment jsdom
// V1.1-E1: vista de estudiantes inscritos (reconciliación, formato de %, glosario, filtrar por programa, avisos).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { reconciliar, pctDe, textoPctBase, celdaK } from '../inscritos/utilInscritos';
import { terminosInscritos } from '../inscritos/glosarioInscritos';

vi.mock('../../../api/areasApi', () => ({
  default: { academica: { inscritos: vi.fn() }, facetas: vi.fn() },
  limpiar: (o) => o,
}));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));

import areasApi from '../../../api/areasApi';
import EstadoInscritos from '../EstadoInscritos';

const bloque = (filas, base = 100) => ({ base, unidad: 'registros', filas });
const INSCRITOS = {
  unidad: 'registro = fila', programa_definicion: 'programa = dim_estudiante.programa_origen',
  total: { registros: 100, estudiantes: 40 },
  estados: {
    academico: bloque([{ etiqueta: 'Aprobado', q: 76, pct: 76.2, estudiantes: 30 }, { etiqueta: 'Reprobado', q: 10, pct: 10, estudiantes: 8 }, { etiqueta: 'En curso', q: 10, pct: 10, estudiantes: 6 }, { etiqueta: 'Deserción', q: 4, pct: 4, estudiantes: 3 }]),
    arca: bloque([{ etiqueta: 'Titulado', q: 60, pct: 60, estudiantes: 20 }, { etiqueta: 'No Titulado', q: 40, pct: 40, estudiantes: 20 }]),
    tutoria: bloque([{ etiqueta: 'Aprobado', q: 90, pct: 90, estudiantes: 30 }, { etiqueta: 'Abandono', q: 10, pct: 10, estudiantes: 9 }]),
    resultado: bloque([{ etiqueta: 'APROBADO', q: 95, pct: 95, estudiantes: 30 }, { etiqueta: 'Etiqueta Nueva', q: 5, pct: 5, estudiantes: 5 }]),
  },
  por_gestion: { base: 100, filas: [{ etiqueta: '2024', registros: 100, estudiantes: 40, estado_academico: [{ etiqueta: 'Aprobado', q: 76, pct: 76 }, { etiqueta: 'Reprobado', q: 24, pct: 24 }] }] },
  por_programa: { base: 100, filas: [{ etiqueta: 'PROGRAMA DE PRUEBA', registros: 100, estudiantes: 40, estado_academico: [{ etiqueta: 'Aprobado', q: 76, pct: 76 }, { etiqueta: 'Reprobado', q: 24, pct: 24 }] }] },
  por_escuela: { base: 100, filas: [{ etiqueta: 'Salud', registros: 100, estudiantes: 40, estado_academico: [] }] },
  filtros_aplicados: {}, filtros_no_aplicables: [],
};

function montar(data = INSCRITOS, setFiltros = vi.fn()) {
  areasApi.academica.inscritos.mockResolvedValue(data);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><EstadoInscritos filtros={{}} params={{}} setFiltros={setFiltros} activa /></MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...r, setFiltros };
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('E1 lógica pura', () => {
  it('E1.1: Σ q = base = total de registros en los 4 bloques', () => {
    for (const k of ['academico', 'arca', 'tutoria', 'resultado']) expect(reconciliar(INSCRITOS.estados[k], 100).ok).toBe(true);
    expect(reconciliar(bloque([{ etiqueta: 'A', q: 90 }]), 100).ok).toBe(false);
    expect(reconciliar(INSCRITOS.estados.arca, 120).ok).toBe(false);
  });
  it('E1.2: % con un decimal y base visible', () => {
    expect(textoPctBase(76.2, 23773)).toBe('76,2 % de 23.773 registros');
    expect(pctDe(INSCRITOS.estados.academico, 'aprobado')).toBe(76.2);
    expect(pctDe(INSCRITOS.estados.academico, 'Participó')).toBeNull();
    expect(celdaK(3)).toBe('< 5');
  });
  it('una etiqueta desconocida se define como viene de la fuente', () => {
    const t = terminosInscritos({ resultado: ['APROBADO', 'Etiqueta Nueva'] });
    expect(t.find((x) => x.termino === 'Resultado del módulo: Etiqueta Nueva').definicion).toBe('Estado tal como viene de la fuente.');
  });
});

describe('E1 vista', () => {
  it('pinta la pregunta, el contexto, el % con su base y no avisa cuando reconcilia', async () => {
    const { container } = montar();
    await screen.findByText('¿En qué etapa están nuestros estudiantes?');
    expect(screen.getByText(/Cada registro es un estudiante en un módulo/)).toBeTruthy();
    await screen.findByLabelText(/% aprobado \(de 100 registros\): 76,2 %/);
    expect(screen.getAllByText('% de 100 registros').length).toBe(4);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(/KPI-\d\d/.test(container.textContent)).toBe(false);
  });

  it('avisa cuando un bloque no reconcilia', async () => {
    montar({ ...INSCRITOS, estados: { ...INSCRITOS.estados, arca: bloque([{ etiqueta: 'Titulado', q: 60, pct: 60, estudiantes: 20 }]) } });
    const aviso = await screen.findByRole('alert');
    expect(aviso.textContent).toMatch(/Estado ARCA.*no reconcilian/);
  });

  it('clic en un programa llama a setFiltros', async () => {
    const { setFiltros } = montar();
    fireEvent.click(await screen.findByRole('button', { name: 'PROGRAMA DE PRUEBA' }));
    expect(setFiltros).toHaveBeenCalledWith({ programa: 'PROGRAMA DE PRUEBA' });
  });

  it('filtros_no_aplicables (lista) llega como aviso', async () => {
    montar({ ...INSCRITOS, filtros_no_aplicables: [{ filtro: 'mes', motivo: 'La fuente no trae mes de cursada.' }] });
    expect(await screen.findByText(/La fuente no trae mes de cursada/)).toBeTruthy();
  });
});
