// F14-R1b: botones Ver / Ocultar de celular y docente, archivo con cédula revelada y consultas de tarea de la bandeja.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';

const { auth } = vi.hoisted(() => ({ auth: { value: { role: 'ADMIN', isAuthenticated: true } } }));

vi.mock('../../../context/AuthContext', () => ({ useAuth: () => auth.value }));
vi.mock('../../../api/dataopsApi', () => ({
  dataopsApi: { getPlainTextRecords: vi.fn(), revelarCampo: vi.fn(), revelarCi: vi.fn() },
}));
vi.mock('../../../api/academicApi', () => ({ academicApi: { revelarEstudianteCampo: vi.fn() } }));
vi.mock('../hooks/useTextoPreparado', () => ({
  default: () => ({
    data: {
      registros: [
        {
          stg_id: 10, line_number: 7, linea_en_bloque: 2, nombre_archivo: 'eval.xlsx',
          fila_original: ['CELULAR: ••••735', 'DOCENTE: ••••'],
          oracion_beto: 'CELULAR: ••••735 | DOCENTE: ••••',
        },
        {
          stg_id: 10, line_number: 8, linea_en_bloque: 3, nombre_archivo: 'eval.xlsx',
          fila_original: ['MODULO: Estadistica'], oracion_beto: 'MODULO: Estadistica',
        },
      ],
      total: 2, total_pages: 1, diagnosticos: [],
    },
    error: null, isFetching: false, isPending: false, refetch: vi.fn(),
  }),
}));

import RegistroBetoRow from '../components/RegistroBetoRow';
import CasoDetallePanel from '../components/CasoDetallePanel';
import TextoPreparadoTab from '../components/TextoPreparadoTab';
import { lineaTieneCelular, lineaTieneDocente, revelarCiEnTexto } from '../../../utils/censura';

const SRC = path.resolve(__dirname, '../../..');
const leer = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf-8');
const html = (nodo) => renderToStaticMarkup(nodo);
const fila = (record) => html(<table><tbody><RegistroBetoRow record={record} /></tbody></table>);
const texto = () => html(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>
      <TextoPreparadoTab batchId="42" selectedDocId={null} context={{ id_lote: 42, archivos: [] }} />
    </MemoryRouter>
  </QueryClientProvider>
);

beforeEach(() => {
  auth.value = { role: 'ADMIN', isAuthenticated: true };
});

describe('F14-R1b detección de campos censurados', () => {
  it('celular y docente se reconocen solo si están rotulados y censurados', () => {
    expect(lineaTieneCelular('NOMBRE: •••• | CELULAR: ••••567')).toBe(true);
    expect(lineaTieneCelular('Teléfono: ••••567')).toBe(true);
    expect(lineaTieneCelular('CELULAR: 71234567')).toBe(false);
    expect(lineaTieneCelular('MODULO: Estadistica')).toBe(false);
    expect(lineaTieneDocente('DOCENTE: ••••')).toBe(true);
    expect(lineaTieneDocente('ESTUDIANTE: ••••')).toBe(false);
    expect(lineaTieneDocente('')).toBe(false);
  });
});

describe('F14-R1b TextoPreparadoTab: celular y docente', () => {
  it('la fila con CELULAR y DOCENTE tiene Ver celular y Ver docente; la otra no', () => {
    const out = texto();
    expect(out.match(/aria-label="Ver celular con auditoría"/g)).toHaveLength(1);
    expect(out.match(/aria-label="Ver docente con auditoría"/g)).toHaveLength(1);
  });

  it('el id que va al endpoint usa la línea dentro del bloque, no la numeración global', () => {
    auth.value = { role: 'DIRECTOR_ACADEMICO', isAuthenticated: true };
    const out = texto();
    expect(out).toContain('razon-registro-REG_10_2-celular');
    expect(out).toContain('razon-registro-REG_10_2-docente');
    expect(out).not.toContain('REG_10_7');
  });

  it('un rol sin permiso ve los botones deshabilitados con la razón', () => {
    auth.value = { role: 'ANALISTA_FINANCIERO', isAuthenticated: true };
    const out = texto();
    expect(out.match(/Tu rol no puede ver este dato<\/span>/g).length).toBeGreaterThanOrEqual(2);
  });
});

describe('F14-R1b RegistroBetoRow: docente y celular en la línea original', () => {
  const base = { id: 'REG_3_7', line_number: 7, nombre_archivo: 'a.xlsx', ci_enmascarado: '••••530', estudiante: '••••', lectura: { entidades: [] } };

  it('con DOCENTE y CELULAR censurados en la línea hay botones Ver docente y Ver celular', () => {
    const out = fila({ ...base, raw_text: 'ESTUDIANTE: •••• | DOCENTE: •••• | CELULAR: ••••567' });
    expect(out).toContain('aria-label="Ver docente con auditoría"');
    expect(out).toContain('aria-label="Ver celular con auditoría"');
  });

  it('una entidad de docente también ofrece Ver docente', () => {
    const out = fila({ ...base, raw_text: 'MODULO: Estadistica', lectura: { entidades: [{ label: 'PER_DOCENTE', token: '••••' }] } });
    expect(out).toContain('aria-label="Ver docente con auditoría"');
    expect(out).not.toContain('Ver celular');
  });

  it('sin docente ni celular no hay botones de esos campos', () => {
    const out = fila({ ...base, raw_text: 'MODULO: Estadistica' });
    expect(out).not.toContain('Ver docente');
    expect(out).not.toContain('Ver celular');
  });
});

describe('F14-R1b nombre de archivo con cédula enmascarada', () => {
  it('revelarCiEnTexto pone la cédula revelada solo donde la máscara coincide', () => {
    expect(revelarCiEnTexto('Acta_••••321.xlsx', '7654321')).toBe('Acta_7654321.xlsx');
    expect(revelarCiEnTexto('Acta_••••999.xlsx', '7654321')).toBe('Acta_••••999.xlsx');
    expect(revelarCiEnTexto('Acta_••••321.xlsx', null)).toBe('Acta_••••321.xlsx');
  });

  const item = { id: 55, motivo: 'HOMONIMIA', ci_enmascarado: '••••321', archivo_origen: 'Acta_••••321.xlsx', motivo_detalle: 'Motivo.' };
  const revelador = (ci) => ({ getValor: (_id, campo) => (campo === 'ci' ? ci : null), toggle: vi.fn(), ocultar: vi.fn(), ocultarTodo: vi.fn() });

  it('el panel muestra el archivo con la cédula cuando el caso la tiene revelada y vuelve a la máscara al ocultar', () => {
    const revelado = html(<CasoDetallePanel item={item} revelador={revelador('7654321')} schedule={vi.fn()} />);
    expect(revelado).toContain('Acta_7654321.xlsx');
    const oculto = html(<CasoDetallePanel item={item} revelador={revelador(null)} schedule={vi.fn()} />);
    expect(oculto).toContain('Acta_••••321.xlsx');
    expect(oculto).not.toContain('7654321');
  });

  it('la lista de la bandeja aplica la misma sustitución con el hook compartido', () => {
    const src = leer('modules/dataops/HumanReviewFlowView.jsx');
    expect(src).toContain("revelarCiEnTexto(it.archivo_origen, revelador.getValor(it.id, 'ci'))");
  });
});

describe('F14-R1b bandeja: consultas de tarea', () => {
  const api = leer('api/dataopsApi.js');
  const vista = leer('modules/dataops/HumanReviewFlowView.jsx');

  it('usa getTareaLote para CONSOLIDACION y PREPARACION_REVISION, no el método inexistente getBatchTask', () => {
    expect(vista).not.toContain('getBatchTask');
    expect(vista).toContain("dataopsApi.getTareaLote(batchId, 'CONSOLIDACION')");
    expect(vista).toContain("dataopsApi.getTareaLote(batchId, 'PREPARACION_REVISION')");
  });

  it('todo dataopsApi.metodo que usa la bandeja existe en dataopsApi.js', () => {
    const usados = [...new Set([...vista.matchAll(/dataopsApi\.(\w+)/g)].map((m) => m[1]))];
    expect(usados.length).toBeGreaterThan(3);
    const faltan = usados.filter((m) => !new RegExp(`^\\s{2}${m}\\s*:`, 'm').test(api));
    expect(faltan).toEqual([]);
  });
});
