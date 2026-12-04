// @vitest-environment jsdom
// V1.1-D7: base compartida del Área Financiera (filtros → API, fuente sin códigos KPI, pestañas con filtros conservados).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { aParams, textoFuente } from '../area/consultas';
import { semaforo, filasMensuales } from '../metas/utilMetas';

vi.mock('../../../api/areasApi', () => ({
  default: { facetas: vi.fn(async () => ({ facetas: { gestion: [{ valor: 2025 }, { valor: 2026 }], mes: [], escuela: [], tipo: [], programa: [] } })), financiera: {} },
  limpiar: (p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '' && v != null)),
}));
// Las vistas se cargan perezosamente; para la navegación basta un marcador por vista.
for (const v of ['MetasGestion', 'RecaudacionCobranzas', 'CarteraMora', 'RentabilidadProgramas', 'ProyeccionFinanciera']) {
  vi.doMock(`../${v}`, () => ({ default: () => <div data-testid={`vista-${v}`}>{v}</div> }));
}

afterEach(cleanup);

describe('consultas del área', () => {
  it('aParams convierte gestión y mes a número y descarta vacíos', () => {
    expect(aParams({ gestion: '2025', mes: '3', escuela: '', tipo: 'Curso', programa: '' })).toEqual({ gestion: 2025, mes: 3, tipo: 'Curso' });
    expect(aParams({})).toEqual({});
  });

  it('textoFuente quita los códigos KPI (D-M1) y deja el resto de la fuente', () => {
    const f = 'fact_rentabilidad (categorías INGRESO), misma lógica que bi.vw_cmi_valores (KPI-03, KPI-12, KPI-13)';
    expect(textoFuente(f)).toBe('fact_rentabilidad (categorías INGRESO), misma lógica que bi.vw_cmi_valores');
    expect(textoFuente('fact_situacion_financiera (PAGO_MES = cobrado)')).toBe('fact_situacion_financiera (PAGO_MES = cobrado)');
    expect(textoFuente(null)).toBe('');
  });
});

describe('semáforo de metas', () => {
  it('un mes en curso no se juzga como retraso', () => {
    const [m] = filasMensuales([{ mes: 5, ejecutado: 10, meta_mensual: 100, cumplimiento_pct: 10, cerrado: false }]).filter((f) => f.mes === 5);
    expect(m.semaforo.clave).toBe('curso');
    expect(semaforo(10).clave).toBe('bad');
  });
});

describe('AreaFinanciera (D7)', () => {
  const montar = async (url) => {
    const { default: AreaFinanciera } = await import('../area/AreaFinanciera');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}>
          <Routes><Route path="/financiero/:vista" element={<AreaFinanciera />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it('las pestañas llevan los filtros de la URL a la otra vista', async () => {
    await montar('/financiero/metas?gestion=2025&escuela=Salud');
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Metas', 'Recaudación', 'Cartera y mora', 'Rentabilidad', 'Proyección']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    for (const t of tabs) expect(t.getAttribute('href')).toMatch(/\?gestion=2025&escuela=Salud$/);
    expect(await screen.findByTestId('vista-MetasGestion')).toBeTruthy();
  });

  it('una vista desconocida redirige a metas conservando los filtros', async () => {
    await montar('/financiero/otra?gestion=2025');
    expect(await screen.findByTestId('vista-MetasGestion')).toBeTruthy();
  });
});
