// @vitest-environment jsdom
// V1.1-E4: igualdad de alertas por regla antes y después de partir RendimientoAlertas.jsx (E4.1).
// La misma prueba corre contra la vista de 1 779 líneas y contra la composición en alertas/.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import FIXTURE from './fixtures/E4_alertas.json';

vi.mock('../../../api/academicApi', () => ({
  academicApi: { getAlertasTempranas: vi.fn(), getFichaCruzadaEstudiante: vi.fn(), revelarEstudianteCampo: vi.fn() },
}));
vi.mock('../../../api/reportesApi', () => ({ reportesApi: { exportarReporte: vi.fn() } }));
vi.mock('../../../v2/motion/AnimatedNumberV2', () => ({ default: ({ value }) => <span>{value}</span> }));
vi.mock('../../../v2/motion/AnimatedProgressBarV2', () => ({ default: () => <span /> }));
vi.mock('../../../api/glosarioApi', () => ({ default: { obtener: vi.fn(async () => ({ terminos: [] })) } }));

import { academicApi } from '../../../api/academicApi';
import RendimientoAlertas from '../RendimientoAlertas';
import { resumenReglas, itemsResumen, porcentaje } from '../alertas/reglas';

const FICHA = {
  nombre_completo: 'Nombre Ficticio Uno',
  nombre_enmascarado: 'N•••• F•••• U••',
  ci: '9000001',
  programa_origen: 'PROGRAMA DE PRUEBA',
  ciudad: 'Ciudad de prueba',
  resumen_reglas: {
    promedio_notas: 35, regla_academico: true, incumplimiento_max_pct: 0, regla_desercion: false,
    cuotas_mora_total: 3, regla_financiero: true, deuda_total_bs: 250,
  },
  historial_academico: [],
  historial_financiero: [],
};

function montar() {
  academicApi.getAlertasTempranas.mockResolvedValue(FIXTURE);
  academicApi.getFichaCruzadaEstudiante.mockResolvedValue(FICHA);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><RendimientoAlertas /></MemoryRouter>
    </QueryClientProvider>,
  );
}

// Espera a que llegue la respuesta (antes de ella la vista pinta ceros por defecto).
const datosListos = () => screen.findAllByRole('button', { name: /Ver ficha$/i });

const soloDigitos = (t) => t.replace(/\D/g, '');
const ultimaLlamada = () => academicApi.getAlertasTempranas.mock.calls.at(-1)[0];

// Total de una tarjeta: texto del botón sin la regla ni el subtítulo, solo dígitos.
function totalTarjeta(t) {
  const boton = screen.getByText(t.regla_texto).closest('button');
  const texto = boton.textContent.replace(t.regla_texto, '').replace(t.subtitulo_secundario, '');
  return soloDigitos(texto);
}

// Total de una fila de la matriz: texto del botón sin la etiqueta, solo dígitos.
function totalMatriz(m) {
  const boton = screen.getAllByText((_c, el) => el.textContent.includes(m.etiqueta) && Boolean(el.closest('button')))
    .map((el) => el.closest('button')).find(Boolean);
  return soloDigitos(boton.textContent.replace(m.etiqueta, ''));
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

describe('E4.1 alertas por regla iguales antes y después', () => {
  it('los totales de las cuatro tarjetas son los de la respuesta', async () => {
    montar();
    await datosListos();
    expect(totalTarjeta(FIXTURE.tarjetas.riesgo_academico)).toBe('982');
    expect(totalTarjeta(FIXTURE.tarjetas.riesgo_desercion)).toBe('333');
    expect(totalTarjeta(FIXTURE.tarjetas.riesgo_financiero)).toBe('1783');
    expect(totalTarjeta(FIXTURE.tarjetas.alerta_critica)).toBe('280');
  });

  it('la matriz de intersección muestra A+D, D+F, A+F y A+D+F', async () => {
    montar();
    await datosListos();
    const esperado = { 'A+D': '48', 'D+F': '94', 'A+F': '190', 'A+D+F': '26' };
    FIXTURE.matriz_interseccion.forEach((m) => {
      expect(totalMatriz(m)).toBe(esperado[m.codigo]);
    });
  });

  it('la primera consulta pide TODOS y la paginación de la tabla', async () => {
    montar();
    await datosListos();
    expect(ultimaLlamada()).toMatchObject({
      periodo: 'TODOS', programa: 'TODOS', modulo: 'TODOS', docente: 'TODOS', regla_filtro: 'TODOS', limit: 5, offset: 0,
    });
    expect(document.body.textContent).toMatch(/2\.?792/);
  });

  it('pedir una regla llama a la API con regla_filtro igual que antes', async () => {
    montar();
    await datosListos();
    const pedir = [
      [FIXTURE.tarjetas.riesgo_academico.regla_texto, 'ACADEMICO'],
      [FIXTURE.tarjetas.riesgo_desercion.regla_texto, 'DESERCION'],
      [FIXTURE.tarjetas.riesgo_financiero.regla_texto, 'FINANCIERO'],
      [FIXTURE.tarjetas.alerta_critica.regla_texto, 'CRITICA'],
    ];
    for (const [texto, codigo] of pedir) {
      fireEvent.click(screen.getByText(texto).closest('button'));
      await waitFor(() => expect(ultimaLlamada().regla_filtro).toBe(codigo));
      expect(ultimaLlamada()).toMatchObject({ periodo: 'TODOS', programa: 'TODOS', modulo: 'TODOS', docente: 'TODOS', limit: 5, offset: 0 });
      // Segunda pulsación: la regla se desactiva (la respuesta de TODOS ya está en caché, no hay otra llamada).
      fireEvent.click(screen.getByText(texto).closest('button'));
    }
  });

  it('la matriz también filtra por regla', async () => {
    montar();
    await datosListos();
    const m = FIXTURE.matriz_interseccion.find((x) => x.codigo === 'A+D+F');
    const boton = screen.getAllByText((_c, el) => el.textContent.includes(m.etiqueta) && Boolean(el.closest('button')))
      .map((el) => el.closest('button')).find(Boolean);
    fireEvent.click(boton);
    await waitFor(() => expect(ultimaLlamada().regla_filtro).toBe('A+D+F'));
  });

  it('la ficha pide getFichaCruzadaEstudiante con el id del estudiante', async () => {
    montar();
    await datosListos();
    const botones = await screen.findAllByRole('button', { name: /Ver ficha$/i });
    fireEvent.click(botones[0]);
    await waitFor(() => expect(academicApi.getFichaCruzadaEstudiante).toHaveBeenCalledWith(9001));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByText(/Ciudad de prueba/)).toBeTruthy();
  });
});

describe('E4 resumen por regla (Σ y %)', () => {
  it('cada fila suma la matrícula activa y su % sale de total / matrícula con un decimal', () => {
    const r = resumenReglas(FIXTURE);
    expect(r.base).toBe(9995);
    [...r.reglas, ...r.cruces].forEach((f) => expect(f.total + f.resto).toBe(9995));
    expect(r.reglas.map((f) => f.total)).toEqual([982, 333, 1783, 280]);
    // coincide con el porcentaje que informa la propia respuesta
    const tarjetas = Object.values(FIXTURE.tarjetas);
    expect(r.reglas.map((f) => f.pct)).toEqual(tarjetas.map((t) => t.porcentaje_matricula));
    expect(r.cruces.map((f) => f.total)).toEqual([48, 94, 190, 26]);
    itemsResumen(r.reglas).forEach((it) => expect(it.tramos.reduce((s, t) => s + t.valor, 0)).toBe(9995));
    expect(porcentaje(1, 0)).toBeNull();
  });

  it('pinta alumnos por regla con su base, las barras de alumnos con alerta y la nota de escuela', async () => {
    montar();
    await datosListos();
    const texto = document.body.textContent;
    expect(texto).toMatch(/Riesgo académico: 982 de 9\.?995 alumnos \(9,8\s?%\)/);
    expect(texto).toMatch(/Riesgo financiero: 1\.?783 de 9\.?995 alumnos \(17,8\s?%\)/);
    expect(screen.getByRole('listitem', { name: /^Riesgo académico: 982$/ })).toBeTruthy();
    expect(screen.getByRole('listitem', { name: 'Triple Alerta (A+D+F): 26' })).toBeTruthy();
    expect(screen.getByText('La fuente de alertas no trae escuela; el resumen por escuela no se muestra.')).toBeTruthy();
  });
});

describe('E4 ficha en panel lateral y censura', () => {
  it('Ver ficha abre el panel (dialog) y Esc lo cierra', async () => {
    montar();
    const botones = await datosListos();
    fireEvent.click(botones[0]);
    const dialogo = await screen.findByRole('dialog', { name: /Ficha cruzada/ });
    expect(dialogo.className).toContain('tb-panel');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('ninguna cédula ni nombre aparece sin censura, con o sin ficha abierta', async () => {
    montar();
    const botones = await datosListos();
    const sinPII = () => {
      const t = document.body.textContent;
      FIXTURE.estudiantes.forEach((e) => {
        expect(t).not.toContain(e.ci);
        expect(t).not.toContain(e.nombre_completo);
      });
      expect(t).not.toContain(FICHA.ci);
      expect(t).not.toContain(FICHA.nombre_completo);
      expect(t).not.toMatch(/KPI-\d+/);
    };
    sinPII();
    expect(document.body.textContent).toContain('900***01');
    fireEvent.click(botones[0]);
    await screen.findByRole('dialog');
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByText(/Ciudad de prueba/)).toBeTruthy());
    sinPII();
    expect(within(screen.getByRole('dialog')).getAllByRole('button', { name: /Ver (cédula|nombre) con auditoría/ }).length).toBeGreaterThanOrEqual(2);
  });
});
