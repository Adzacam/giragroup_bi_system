import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';

const estado = vi.hoisted(() => ({ lectura: { data: null, error: null, isFetching: false, refetch: () => {} } }));

vi.mock('../../../context/AuthContext', () => ({
  useAuth: () => ({ user: { rol: 'ADMIN', nombre: 'Admin' }, isAuthenticated: true }),
}));

vi.mock('../../../api/dataopsApi', () => ({
  dataopsApi: {
    startBatchReading: vi.fn(),
    getTareaLote: vi.fn(),
    getLoteBetoReading: vi.fn(),
    getLoteContext: vi.fn(),
    confirmDwInsert: vi.fn(),
  },
}));

vi.mock('../context/LoteFlowContext', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useLoteFlow: () => ({
      contexto: { id_lote: 42, estado_flujo: 'EN_CURSO', archivos: [{ id_documento: 10, nombre_archivo: 'a.xlsx', total_registros: 100 }, { id_documento: 11, nombre_archivo: 'b.xlsx', total_registros: 50 }], total_registros: 150 },
      readOnly: false,
      getDraft: (_k, def) => def,
      setDraft: () => {},
    }),
  };
});

vi.mock('../hooks/useLecturaBeto', () => ({ default: () => estado.lectura }));
vi.mock('../components/BatchFlowLayout', () => ({ default: ({ currentStep, children }) => <div data-step={currentStep}>{children}</div> }));

import { dataopsApi } from '../../../api/dataopsApi';
import BetoReadingFlowView, { PanelAnalisis, resolverFasePaso2, estadosPasosDesdeFase } from '../BetoReadingFlowView';
import BatchFlowStepper, { resolverEstadoPasos } from '../components/BatchFlowStepper';
import { LoteFlowProvider } from '../context/LoteFlowContext';

const SRC = path.resolve(__dirname, '..');

function renderVista() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/dataops/lote/42/beto']}>
        <Routes>
          <Route path="/dataops/lote/:id/beto" element={<LoteFlowProvider><BetoReadingFlowView /></LoteFlowProvider>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const contexto = { id_lote: 42, archivos: [{ id_documento: 10 }, { id_documento: 11 }], total_registros: 150 };

/** Recorre el árbol de elementos de un componente sin hooks y devuelve el que cumpla `pred`. */
function buscar(nodo, pred) {
  if (nodo == null || typeof nodo !== 'object') return null;
  if (Array.isArray(nodo)) { for (const n of nodo) { const r = buscar(n, pred); if (r) return r; } return null; }
  if (pred(nodo)) return nodo;
  return buscar(nodo.props?.children, pred);
}
const textoDe = (n) => (n == null || typeof n === 'boolean') ? '' : (typeof n === 'string' || typeof n === 'number') ? String(n) : Array.isArray(n) ? n.map(textoDe).join('') : textoDe(n.props?.children);

describe('F14-F2: Paso 2 con botón «Comenzar análisis» y 0 arranque automático', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    estado.lectura = { data: null, error: null, isFetching: false, refetch: () => {} };
  });

  it('lote listo sin tarea: se ve «Comenzar análisis» y NO se llama startBatchReading', () => {
    estado.lectura = { data: { status: 'pending', tarea: null, registros: [] }, error: null, isFetching: false, refetch: () => {} };
    const html = renderVista();
    expect(html).toContain('data-fase="listo_para_analizar"');
    expect(html).toContain('Comenzar análisis');
    expect(html).toContain('Listo para analizar');
    expect(html).toContain('2 archivos y 150 registros esperan el análisis.');
    expect(html).not.toContain('Analizando');
    expect(html).not.toContain('>Consolidar<');
    expect(dataopsApi.startBatchReading).not.toHaveBeenCalled();
    expect(html).toContain('f14-consola-beto'); // punto de montaje para ConsolaBeto (F14-L2)
  });

  it('el clic llama a startBatchReading una vez (el handler del botón es el único camino)', () => {
    const onStart = vi.fn();
    const arbol = PanelAnalisis({ fase: 'listo_para_analizar', contexto, onStart });
    const boton = buscar(arbol, (n) => typeof n.props?.onClick === 'function' && textoDe(n).includes('Comenzar análisis'));
    expect(boton).toBeTruthy();
    expect(onStart).not.toHaveBeenCalled();
    boton.props.onClick();
    expect(onStart).toHaveBeenCalledTimes(1);
    // En la vista real, onStart es `start`, que es la única llamada a startBatchReading del archivo.
    const vista = fs.readFileSync(path.join(SRC, 'BetoReadingFlowView.jsx'), 'utf-8');
    expect(vista.match(/startBatchReading/g)).toHaveLength(1);
    expect(vista).toMatch(/const start = async \(\) =>[\s\S]*dataopsApi\.startBatchReading\(batchId\)/);
    const ingesta = fs.readFileSync(path.join(SRC, 'IngestView.jsx'), 'utf-8');
    expect(ingesta).not.toContain('startBatchReading');
  });

  it('tarea EN_CURSO: no aparece el botón de inicio y sí el avance', () => {
    estado.lectura = { data: { status: 'processing', tarea: { id: 7, estado: 'EN_CURSO', procesados: 45, total: 100 }, registros: [] }, error: null, isFetching: false, refetch: () => {} };
    const html = renderVista();
    expect(html).toContain('data-fase="analizando"');
    expect(html).not.toContain('Comenzar análisis');
    expect(html).not.toContain('Reintentar análisis');
    expect(html).toContain('Analizando');
    expect(html).toContain('45.0 %');
    expect(html).toContain('Cancelar análisis');
    expect(dataopsApi.startBatchReading).not.toHaveBeenCalled();
  });

  it('lectura terminada: aparece «Consolidar» y no «Comenzar análisis»', () => {
    estado.lectura = {
      data: { status: 'success', tarea: { id: 7, estado: 'COMPLETADA' }, registros: [], resumen_ejecutivo: { total_procesados: 150 }, pagination: { total_pages: 1, total_items: 0 } },
      error: null, isFetching: false, refetch: () => {},
    };
    const html = renderVista();
    expect(html).toContain('data-fase="terminado"');
    expect(html).toContain('Análisis terminado');
    expect(html).toContain('>Consolidar<');
    expect(html).not.toContain('Comenzar análisis');
    expect(dataopsApi.startBatchReading).not.toHaveBeenCalled();
    expect(dataopsApi.confirmDwInsert).not.toHaveBeenCalled();
  });

  it('lectura interrumpida: «Reintentar análisis», sin reintento automático', () => {
    estado.lectura = { data: { status: 'pending', tarea: { id: 7, estado: 'ERROR' }, registros: [] }, error: null, isFetching: false, refetch: () => {} };
    const html = renderVista();
    expect(html).toContain('data-fase="interrumpido"');
    expect(html).toContain('El análisis se interrumpió');
    expect(html).toContain('Reintentar análisis');
    expect(dataopsApi.startBatchReading).not.toHaveBeenCalled();
  });

  it('sin respuesta aún: esqueleto con la misma altura mínima, sin botones de acción', () => {
    const html = renderVista();
    expect(html).toContain('data-fase="cargando"');
    expect(html).toContain('skeleton-shimmer');
    expect(html).toContain('min-height:188px');
    expect(html).not.toContain('Comenzar análisis');
  });

  it('resolverFasePaso2 cubre cada transición del Paso 2 sin iniciar nada', () => {
    const base = { batchId: '42', error: null, starting: false, consEstado: null, readOnly: false };
    expect(resolverFasePaso2({ ...base, batchId: null, data: null })).toBe('sin_lote');
    expect(resolverFasePaso2({ ...base, data: null, error: new Error('x') })).toBe('error');
    expect(resolverFasePaso2({ ...base, data: null })).toBe('cargando');
    expect(resolverFasePaso2({ ...base, data: { status: 'pending' } })).toBe('listo_para_analizar');
    expect(resolverFasePaso2({ ...base, data: { status: 'pending' }, starting: true })).toBe('analizando');
    expect(resolverFasePaso2({ ...base, data: { status: 'processing' } })).toBe('analizando');
    expect(resolverFasePaso2({ ...base, data: { status: 'pending', tarea: { estado: 'ERROR' } } })).toBe('interrumpido');
    expect(resolverFasePaso2({ ...base, data: { status: 'success' } })).toBe('terminado');
    // Hallado en la E2E: la preparación de revisión encadenada bloquea Consolidar (el servidor responde 409) hasta que acaba.
    expect(resolverFasePaso2({ ...base, data: { status: 'success' }, prepEstado: 'EN_CURSO' })).toBe('preparando');
    expect(resolverFasePaso2({ ...base, data: { status: 'success' }, prepEstado: 'COMPLETADA' })).toBe('terminado');
    expect(estadosPasosDesdeFase('preparando')[2]).toBe('en_curso');
    expect(resolverFasePaso2({ ...base, data: { status: 'success' }, consEstado: 'EN_CURSO' })).toBe('consolidando');
    expect(resolverFasePaso2({ ...base, data: { status: 'success' }, consEstado: 'COMPLETADA' })).toBe('consolidado');
  });

  it('consolidando retoma el avance y consolidado ofrece «Ver revisión» con un solo botón dorado', () => {
    const enCurso = renderToStaticMarkup(<PanelAnalisis fase="consolidando" contexto={contexto} consTask={{ id: 9, estado: 'EN_CURSO', procesados: 10, total: 40 }} />);
    expect(enCurso).toContain('Consolidando lote al DW…');
    expect(enCurso).toContain('25.0 %');
    expect(enCurso).not.toContain('btn-pill-gold');
    const fin = renderToStaticMarkup(<PanelAnalisis fase="consolidado" contexto={contexto} onVerRevision={() => {}} />);
    expect(fin).toContain('Ver revisión');
    expect(fin.match(/btn-pill-gold/g)).toHaveLength(1);
  });

  it('cada fase tiene un solo foco de énfasis (un botón dorado como máximo)', () => {
    for (const fase of ['listo_para_analizar', 'interrumpido', 'analizando', 'terminado', 'consolidando', 'consolidado']) {
      const html = renderToStaticMarkup(<PanelAnalisis fase={fase} contexto={contexto} tarea={{ id: 1, estado: 'EN_CURSO', procesados: 1, total: 2 }} consTask={{ estado: 'EN_CURSO' }} />);
      expect((html.match(/btn-pill-gold/g) || []).length).toBeLessThanOrEqual(1);
      expect(html).not.toMatch(/\[[^\]]+\]/);
    }
  });

  it('el botón principal es grande y reserva espacio (alto mínimo 52 px)', () => {
    const html = renderToStaticMarkup(<PanelAnalisis fase="listo_para_analizar" contexto={contexto} />);
    expect(html).toContain('min-height:52px');
    expect(html).toContain('prefers-reduced-motion: reduce');
  });
});

describe('F14-F2: estado de cada paso siempre visible en el stepper', () => {
  const render = (props) => renderToStaticMarkup(<MemoryRouter><BatchFlowStepper {...props} /></MemoryRouter>);

  it('sin estado publicado se deduce de la posición', () => {
    expect(resolverEstadoPasos({ currentStep: 2 })).toEqual({ 1: 'listo', 2: 'en_curso', 3: 'pendiente' });
    expect(resolverEstadoPasos({ currentStep: 1 })).toEqual({ 1: 'en_curso', 2: 'pendiente', 3: 'pendiente' });
    expect(resolverEstadoPasos({ currentStep: 3, allCompleted: true })).toEqual({ 1: 'listo', 2: 'listo', 3: 'listo' });
  });

  it('muestra texto e icono de pendiente, en curso y listo', () => {
    const html = render({ currentStep: 2, batchId: '42', estadosPasos: { 1: 'listo', 2: 'en_curso', 3: 'pendiente' } });
    expect(html).toContain('data-testid="estado-paso-1"');
    expect(html).toMatch(/data-estado="listo"/);
    expect(html).toMatch(/data-estado="en_curso"/);
    expect(html).toMatch(/data-estado="pendiente"/);
    expect(html).toContain('Listo');
    expect(html).toContain('En curso');
    expect(html).toContain('Pendiente');
    expect(html).toContain('lucide-loader');
    expect(html).toContain('lucide-check-circle');
    expect(html).toContain('min-height:18px'); // la fila de estado reserva su alto: sin saltos
    expect(html).toContain('prefers-reduced-motion: reduce');
  });

  it('el estado de la vista según la fase', () => {
    expect(estadosPasosDesdeFase('listo_para_analizar')).toEqual({ 1: 'listo', 2: 'pendiente', 3: 'pendiente' });
    expect(estadosPasosDesdeFase('analizando')).toEqual({ 1: 'listo', 2: 'en_curso', 3: 'pendiente' });
    expect(estadosPasosDesdeFase('terminado')).toEqual({ 1: 'listo', 2: 'listo', 3: 'pendiente' });
    expect(estadosPasosDesdeFase('consolidando')).toEqual({ 1: 'listo', 2: 'listo', 3: 'en_curso' });
  });
});

describe('F14-F2: carga que termina pasa al Paso 2 sin arrancar el análisis', () => {
  it('IngestView navega al Paso 2 tras una carga limpia y no inicia lectura', () => {
    const src = fs.readFileSync(path.join(SRC, 'IngestView.jsx'), 'utf-8');
    expect(src).toContain('triggerParentChild(');
    expect(src).toMatch(/\/lote\/\$\{loteId\}\/beto/);
    expect(src).toContain('Continuar al análisis');
    expect(src).not.toContain('Ir a Lectura de BETO');
    expect(src).not.toContain('iniciar_lectura');
  });
});
