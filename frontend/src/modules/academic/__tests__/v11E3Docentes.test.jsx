// @vitest-environment jsdom
// V1.1-E3: evaluación docente (% = Σ puntuación / Σ escala_max, bandas del endpoint, muestra insuficiente, comentarios, URL).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { pctSatisfaccion, bandasDe, extremosPreguntas, etiquetaPregunta, bandasGauge, diagnosticoDe } from '../docentes/utilDocentes';
import { terminosDocentes } from '../docentes/glosarioDocentes';

vi.mock('../../../api/areasApi', () => ({
  default: { academica: { docentes: vi.fn(), comentarios: vi.fn() }, facetas: vi.fn() },
  limpiar: (o) => o,
}));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));

import areasApi from '../../../api/areasApi';
import DesempenoDocente from '../DesempenoDocente';

const BANDAS = [
  { desde: 85, diagnostico: 'Fortaleza', descripcion: 'Satisfacción igual o superior a 85 %' },
  { desde: 70, diagnostico: 'Adecuado', descripcion: 'Satisfacción desde 70 % y menor a 85 %' },
  { desde: 0, diagnostico: 'Por mejorar', descripcion: 'Satisfacción menor a 70 %' },
];
const fila = (extra, sp, sm, n, diag) => ({ pct_satisfaccion: Math.round((10000 * sp) / sm) / 100, promedio: Math.round((100 * sp) / n) / 100, n, suma_puntuacion: sp, suma_escala_max: sm, diagnostico: diag, muestra_insuficiente: n < 5, ...extra });

const PREGUNTAS = Array.from({ length: 12 }, (_, i) => fila({ pregunta: `${i + 1}. PREGUNTA NUMERO ${i + 1} DE PRUEBA` }, 60 + i * 3, 100, 20, i > 6 ? 'Adecuado' : 'Por mejorar'));
PREGUNTAS.push(fila({ pregunta: '99. PREGUNTA CON POCAS RESPUESTAS' }, 5, 5, 1, null));

const DATOS = {
  total: fila({}, 1535032, 1868220, 357604, 'Adecuado'),
  bandas: BANDAS,
  criterio_validez: 'puntuacion no nula, escala_max > 0 (igual que KPI-19/20)',
  formula: '% satisfacción = 100 x Σ puntuacion / Σ escala_max',
  por_docente: [
    fila({ id_docente: null, docente: 'Sin docente asignado' }, 80, 100, 50, 'Adecuado'),
    fila({ id_docente: 51, docente: 'Docente Uno de Prueba' }, 90, 100, 30, 'Fortaleza'),
    fila({ id_docente: 52, docente: 'Docente Dos de Prueba' }, 8, 10, 2, null),
  ],
  total_docentes: 353,
  por_modulo: [fila({ id_modulo: 1, modulo: 'MODULO DE PRUEBA' }, 70, 100, 20, 'Adecuado')],
  por_pregunta: PREGUNTAS,
  filtros_no_aplicables: [],
};
const COMENTARIOS = {
  total: 45, limit: 20, offset: 0, enmascarado: 'correo, teléfono y CI',
  filas: [{ id_comentario: 1, id_docente: 7777, modulo: 'Módulo X', gestion: 2024, mes: 11, pregunta: '8. ¿QUE MEJORAR?', comentario: 'todo bien [correo]' }],
};

const filaDe = async (n) => (await screen.findAllByText(n)).map((e) => e.closest('tr')).find(Boolean);

function Sonda() { const l = useLocation(); return <output data-testid="url">{l.search}</output>; }

function montar({ comentarios = COMENTARIOS, ruta = '/academico/docente?gestion=2024' } = {}) {
  areasApi.academica.docentes.mockResolvedValue(DATOS);
  if (comentarios === 403) areasApi.academica.comentarios.mockRejectedValue({ response: { status: 403 } });
  else areasApi.academica.comentarios.mockResolvedValue(comentarios);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[ruta]}>
        <DesempenoDocente filtros={{}} params={{}} setFiltros={vi.fn()} activa />
        <Sonda />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('E3 lógica pura', () => {
  it('E3.1: % = 100 · Σ puntuación / Σ escala_max, 1 decimal', () => {
    const v = pctSatisfaccion(DATOS.total);
    expect(v).toBeCloseTo(100 * 1535032 / 1868220, 10);
    expect(v.toFixed(1)).toBe('82.2');
    expect(pctSatisfaccion({ pct_satisfaccion: 50 })).toBe(50);
    expect(pctSatisfaccion({ suma_puntuacion: 0, suma_escala_max: 0 })).toBeNull();
  });
  it('bandas: diagnóstico por corte y bandas del gauge', () => {
    expect(diagnosticoDe(85, BANDAS)).toBe('Fortaleza');
    expect(diagnosticoDe(84.9, BANDAS)).toBe('Adecuado');
    expect(diagnosticoDe(69.9, BANDAS)).toBe('Por mejorar');
    expect(bandasGauge(BANDAS).map((b) => [b.hasta, b.tono, b.texto])).toEqual([[70, 'bad', 'Por mejorar'], [85, 'warn', 'Adecuado'], [100, 'ok', 'Fortaleza']]);
    expect(bandasDe(undefined)).toHaveLength(3);
  });
  it('extremos: ignora n < 5, no repite y quita la numeración', () => {
    const { mejores, peores } = extremosPreguntas(PREGUNTAS, 10);
    expect(mejores).toHaveLength(10);
    expect(peores).toHaveLength(2);
    expect([...mejores, ...peores].some((p) => p.pregunta.startsWith('99.'))).toBe(false);
    expect(etiquetaPregunta('12. HOLA')).toBe('HOLA');
  });
  it('E3.2: el glosario define las bandas con el texto del endpoint', () => {
    const t = terminosDocentes({ bandas: BANDAS, criterio: DATOS.criterio_validez });
    for (const b of BANDAS) expect(t.find((x) => x.termino === `Diagnóstico ${b.diagnostico}`).definicion).toBe(b.descripcion);
    expect(JSON.stringify(t)).not.toMatch(/KPI-/);
  });
});

describe('E3 vista', () => {
  it('E3.1: el % mostrado coincide con 100·Σ puntuación / Σ escala_max (1 decimal)', async () => {
    montar();
    await screen.findByText('¿Cómo evalúan los estudiantes a sus docentes?');
    expect((await screen.findAllByLabelText(/% de satisfacción: 82,2 %/)).length).toBeGreaterThanOrEqual(2); // tile y medidor
    expect(screen.getByLabelText(/Diagnóstico: Adecuado/)).toBeTruthy();
  });

  it('E3.3: n < 5 se marca «Muestra insuficiente» y no tiene diagnóstico', async () => {
    montar();
    const filaDoc = await filaDe('Docente Dos de Prueba');
    expect(filaDoc.textContent).toContain('Muestra insuficiente');
    expect(filaDoc.textContent).not.toMatch(/Fortaleza|Adecuado|Por mejorar/);
    expect((await filaDe('Docente Uno de Prueba')).textContent).toContain('Fortaleza');
    expect(screen.getByText(/Se muestran los 3 docentes con más respuestas de un total de 353/)).toBeTruthy();
  });

  it('comentarios: se muestran enmascarados, sin id de docente', async () => {
    montar();
    await screen.findByText('todo bien [correo]');
    expect(screen.getByText(/Comentarios enmascarados: correo, teléfono y CI/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('7777');
  });

  it('comentarios 403: el bloque no aparece', async () => {
    montar({ comentarios: 403 });
    await filaDe('Docente Dos de Prueba');
    await waitFor(() => expect(areasApi.academica.comentarios).toHaveBeenCalled());
    expect(screen.queryByText('Comentarios abiertos')).toBeNull();
  });

  it('ningún código KPI- en el DOM', async () => {
    const { container } = montar();
    await filaDe('Docente Dos de Prueba');
    expect(/KPI-/.test(container.textContent)).toBe(false);
  });

  it('el filtro de docente escribe doc en la URL y conserva el resto', async () => {
    montar();
    await filaDe('Docente Dos de Prueba');
    fireEvent.change(screen.getByLabelText('Docente'), { target: { value: '51' } });
    await waitFor(() => expect(screen.getByTestId('url').textContent).toMatch(/doc=51/));
    expect(screen.getByTestId('url').textContent).toMatch(/gestion=2024/);
    fireEvent.change(screen.getByLabelText('Tipo de pregunta'), { target: { value: 'NPS' } });
    await waitFor(() => expect(screen.getByTestId('url').textContent).toMatch(/tp=NPS/));
    await waitFor(() => expect(areasApi.academica.docentes).toHaveBeenCalledWith(expect.objectContaining({ tipo_pregunta: 'NPS', docente: 51 })));
  });

  it('clic en un docente de la tabla filtra por su id', async () => {
    montar();
    fireEvent.click(await screen.findByRole('button', { name: 'Docente Uno de Prueba' }));
    await waitFor(() => expect(screen.getByTestId('url').textContent).toMatch(/doc=51/));
  });

  it('Ver todas abre el panel con todas las preguntas', async () => {
    montar();
    fireEvent.click(await screen.findByRole('button', { name: 'Ver todas las preguntas' }));
    expect(await screen.findByRole('dialog', { name: 'Todas las preguntas' })).toBeTruthy();
  });
});
