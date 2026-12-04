// V1.1-F2: presentación y accesibilidad de DataOps (ingesta, BETO, revisión, datos maestros). No toca cascada, umbrales ni endpoints.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';

const ctx = vi.hoisted(() => ({ lote: null }));

vi.mock('../../../context/AuthContext', () => ({
  useAuth: () => ({ user: { rol: 'ADMIN', nombre: 'Admin' }, role: 'ADMIN', isAuthenticated: true }),
}));
vi.mock('../hooks/useLoteContext', () => ({
  useLoteContext: () => ({ data: ctx.lote, isPending: false, error: null, refetch: () => {} }),
}));
vi.mock('../../../hooks/useCatalogProgramCount', () => ({ useCatalogProgramCount: () => null }));

import BatchFlowLayout from '../components/BatchFlowLayout';
import IngestQueueTable from '../components/IngestQueueTable';
import IngestBatchFilesTable from '../components/IngestBatchFilesTable';
import DataOpsTabs from '../components/DataOpsTabs';
import SystemCapabilitiesStrip from '../components/SystemCapabilitiesStrip';
import RegistroBetoRow, { filaSinModulo } from '../components/RegistroBetoRow';
import GruposBandeja from '../components/GruposBandeja';
import { TERMINOS_DATAOPS } from '../constants/glosarioDataops';

const SRC = path.resolve(__dirname, '..');
const leer = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const envolver = (nodo, ruta = '/') => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[ruta]}>{nodo}</MemoryRouter></QueryClientProvider>,
  );
};

describe('F1-ING-06 · glosario local de DataOps con GlosarioContextual', () => {
  it('migra los 12 términos del glosario flotante y añade cascada y umbral, sin cifras medidas', () => {
    const nombres = TERMINOS_DATAOPS.map((t) => t.termino);
    for (const t of ['Lote', '① Ingesta', 'Texto preparado', 'Privacidad en la lectura', '② Lectura de BETO', '③ Revisión humana',
      'Índice de confianza', 'Umbral del 85 %', 'Consolidar', 'Data Warehouse', 'Lote cerrado', 'Datos personales protegidos',
      'Cascada de resolución']) expect(nombres).toContain(t);
    expect(TERMINOS_DATAOPS.every((t) => t.termino && t.definicion)).toBe(true);
    const cascada = TERMINOS_DATAOPS.find((t) => t.termino === 'Cascada de resolución').definicion;
    expect(cascada.indexOf('cédula exacta')).toBeLessThan(cascada.indexOf('encabezado'));
    expect(cascada.indexOf('encabezado')).toBeLessThan(cascada.indexOf('aproximada'));
    expect(cascada.indexOf('aproximada')).toBeLessThan(cascada.indexOf('patrón'));
    expect(cascada.indexOf('patrón')).toBeLessThan(cascada.indexOf('BETO'));
  });

  it('el layout usa GlosarioContextual y ya no el flotante', () => {
    const src = leer('components/BatchFlowLayout.jsx');
    expect(src).toContain('GlosarioContextual');
    expect(src).not.toContain('GlosarioFlotante');
    expect(src).not.toContain('../../../constants/glosarioDataops');
    lote(null);
    const html = envolver(<BatchFlowLayout currentStep={1}><p>cuerpo</p></BatchFlowLayout>);
    expect(html).toContain('aria-label="Glosario de el flujo de carga"');
    expect(html).not.toContain('Ayuda y glosario');
  });
});

function lote(valor) { ctx.lote = valor; }

describe('F1-BETO-01 / F1-REV-01 · lote inexistente: un solo aviso y sin datos de otro lote', () => {
  it('con /lote/46 y el servidor devolviendo el lote 11 no se muestran sus datos ni los hijos', () => {
    lote({ id_lote: 11, nombre_archivo: 'otro.xlsx', estado_flujo: 'EN_CURSO', total_registros: 99, archivos: [{ id_documento: 5, nombre_archivo: 'otro.xlsx' }], pendientes_revision: 3 });
    const html = envolver(
      <Routes><Route path="/dataops/lote/:id/beto" element={<BatchFlowLayout currentStep={2} onSelectDocId={() => {}}><p>HIJOS</p></BatchFlowLayout>} /></Routes>,
      '/dataops/lote/46/beto',
    );
    expect(html).toContain('El lote 46 no existe');
    expect(html).toContain('Volver a Ingesta');
    expect(html).not.toContain('Lote #11');
    expect(html).not.toContain('otro.xlsx');
    expect(html).not.toContain('HIJOS');
    expect(html).not.toContain('Qué hizo el sistema');
  });

  it('con el lote que coincide sí muestra el contenido', () => {
    lote({ id_lote: 11, nombre_archivo: 'a.xlsx', estado_flujo: 'EN_CURSO', total_registros: 9, archivos: [] });
    const html = envolver(
      <Routes><Route path="/dataops/lote/:id/beto" element={<BatchFlowLayout currentStep={2}><p>HIJOS</p></BatchFlowLayout>} /></Routes>,
      '/dataops/lote/11/beto',
    );
    expect(html).toContain('HIJOS');
    expect(html).not.toContain('no existe');
  });

  it('las vistas BETO y revisión ya no lanzan un toast duplicado al fallar la consulta', () => {
    expect(leer('BetoReadingFlowView.jsx')).not.toContain("title: 'No se pudo consultar la lectura'");
    expect(leer('HumanReviewFlowView.jsx')).not.toContain("title: 'No se pudo consultar la revisión'");
    expect(leer('HumanReviewFlowView.jsx')).toContain('sinConsulta');
  });
});

describe('F1-BETO-07 · una palabra, un efecto', () => {
  it('el paso ② dice «Guardar aceptados y preparar revisión» y «Consolidar lote» queda solo en el paso ③', () => {
    const beto = leer('BetoReadingFlowView.jsx');
    expect(beto).toContain('Guardar aceptados y preparar revisión</Button>');
    expect(beto).not.toMatch(/>Consolidar<\/Button>/);
    expect(leer('HumanReviewFlowView.jsx')).toContain('Consolidar lote');
  });
});

describe('F1-ING-02 · tarjetas «Qué hizo el sistema» plegables', () => {
  it('en escritorio abre por defecto y es un details con resumen', () => {
    const html = renderToStaticMarkup(<SystemCapabilitiesStrip step={1} />);
    expect(html).toContain('<details');
    expect(html).toContain('<summary');
    expect(html).toMatch(/<details[^>]* open/);
  });
});

describe('F1-ING-03/04/05 · cola de archivos con TablaDensa', () => {
  const file = (name, size = 2048) => ({ name, size });
  const items = [
    { uid: 'u1', file: file('acta_a.xlsx'), sourceType: '', tipoEscala: null, status: 'En cola' },
    { uid: 'u2', file: file('cobranza_b.xlsx'), sourceType: '', tipoEscala: null, status: 'Por revisar' },
  ];
  const props = { queuedFiles: items, selectedQueueUids: ['u1'], setSelectedQueueUids: () => {}, allQueueSelected: false, expandedDetailKey: null, isProcessing: false, isCheckingFiles: false, onChangeFileSourceType: () => {}, onChangeFileScale: () => {}, onTogglePreview: () => {}, onRemoveFile: () => {} };

  it('usa TablaDensa, conserva las etiquetas de los controles y muestra el estado una sola vez por fila', () => {
    const html = renderToStaticMarkup(<IngestQueueTable {...props} />);
    expect(html).toContain('class="tb-tabla"');
    expect(html).not.toContain('dataops-table');
    expect(html).toContain('aria-label="Seleccionar todo"');
    expect(html).toContain('aria-label="Seleccionar acta_a.xlsx"');
    expect(html).toContain('aria-label="Tipo de archivo de acta_a.xlsx"');
    expect(html).toContain('aria-label="Quitar acta_a.xlsx"');
    expect((html.match(/>En cola</g) || []).length).toBe(1);
    expect((html.match(/>Por revisar</g) || []).length).toBe(1);
  });

  it('los controles de fila miden al menos 32 px de alto', () => {
    const html = renderToStaticMarkup(<IngestQueueTable {...props} />);
    expect(html).toMatch(/min-height:32px/);
    expect(html).not.toMatch(/font-size:11(px|\.5px)/);
  });

  it('los archivos del lote inspeccionado también van en TablaDensa y expandibles', () => {
    const html = renderToStaticMarkup(<IngestBatchFilesTable prepKpis={null} inspectedFiles={[{ key: 'k1', nombre: 'a.xlsx', origen: 'Actas', filas: 120, fechas: '2026', estado: 'Texto listo' }]} />);
    expect(html).toContain('class="tb-tabla"');
    expect(html).toContain('a.xlsx');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('dataops-table');
  });
});

describe('F1-REV-04 · botones con aria-pressed, no pestañas incompletas', () => {
  it('DataOpsTabs usa grupo y aria-pressed, sin role=tab ni outline none', () => {
    const html = renderToStaticMarkup(<DataOpsTabs tabs={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} activeTab="a" onChangeTab={() => {}} />);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('role="tab');
    expect(html).not.toContain('outline');
  });

  it('ninguna vista de DataOps declara role=tab', () => {
    for (const f of ['BetoReadingFlowView.jsx', 'HumanReviewFlowView.jsx', 'components/ReviewActionRenderer.jsx', 'components/DataOpsTabs.jsx']) {
      expect(leer(f)).not.toMatch(/role="tab(list)?"/);
    }
  });
});

describe('F1-REV-02/03 · atajos solo con el foco en la bandeja', () => {
  it('ya no hay un listener global de teclado y la ayuda vive en el glosario', () => {
    const src = leer('HumanReviewFlowView.jsx');
    expect(src).not.toContain("window.addEventListener('keydown'");
    expect(src).toContain('onKeyDown={onKeyDownBandeja}');
    expect(src).toContain('GlosarioContextual');
    expect(src).not.toContain('Usa ↑/↓ para recorrer casos');
    expect(TERMINOS_DATAOPS.some((t) => t.termino === 'Atajos de teclado de la bandeja')).toBe(true);
  });

  it('las acciones anuncian su atajo con aria-keyshortcuts', () => {
    expect(leer('components/ReviewActionRenderer.jsx')).toContain('aria-keyshortcuts');
  });
});

describe('F1-REV-05 · bandeja vacía con EstadoVacio y motivo', () => {
  it('sin grupos muestra título, motivo y qué hacer', () => {
    const html = renderToStaticMarkup(<GruposBandeja data={{ grupos: [], patrones: [], reglas_resumen: [] }} readOnly={false} busy={false} />);
    expect(html).toContain('No hay grupos para esta selección');
    expect(html).toContain('Motivo: ');
    expect(html).toContain('Qué hacer: ');
  });
});

describe('F1-BETO-02/03/04 · tabla de resultados BETO', () => {
  const sinModulo = { id: 1, line_number: 3, nombre_archivo: 'a.xlsx', modulo: 'No detectado', area: null, ci_enmascarado: 'Sin dato', estudiante: 'No detectado', indice_registro: 90, estado: 'AUTOMATICO', lectura: { entidades: [] } };
  it('la fila sin módulo es compacta («Sin módulo») y no repite «Sin dato» en el área', () => {
    expect(filaSinModulo(sinModulo)).toBe(true);
    expect(filaSinModulo({ ...sinModulo, modulo: 'Anatomía I' })).toBe(false);
    const html = renderToStaticMarkup(<table><tbody><RegistroBetoRow record={sinModulo} /></tbody></table>);
    expect(html).toContain('Sin módulo');
    expect(html).not.toContain('Sin módulo o concepto identificado');
    expect(html).toContain('dataops-celda-controles');
    expect(html).toContain('Cédula: Sin dato'); // la censura F14 no cambia
  });

  it('los filtros usan BarraFiltros y el estilo da altura mínima a los controles', () => {
    expect(leer('BetoReadingFlowView.jsx')).toContain('<BarraFiltros');
    expect(leer('PanelAnalisis.css')).toContain('.dataops-celda-controles button { min-height: 28px');
  });
});

describe('F1-MAE-02/03/04/06 · datos maestros', () => {
  const src = leer('MasterDataView.jsx');
  it('«Eliminar» solo aparece en módulos sin uso y la columna se oculta si no hay ninguno', () => {
    expect(src).toContain('Number(row.en_uso) === 0 &&');
    expect(src).toContain('hayEliminables');
    expect(src).not.toContain("disabled={busy || Number(row.en_uso) > 0}");
  });
  it('oculta «Programa» si más del 90 % está vacío, usa EstadoVacio y etiqueta en sentence case', () => {
    expect(src).toContain('mostrarPrograma');
    expect(src).toContain('<EstadoVacio');
    expect(src).toContain('category="Datos maestros"');
    expect(src).not.toContain('DATOS MAESTROS');
  });
  it('sin hex literales en el módulo (salvo la consola oscura de BETO, que declara su paleta fija)', () => {
    for (const f of ['MasterDataView.css', 'components/DataOpsTabs.jsx', 'components/BatchFlowHeader.jsx', 'components/BatchFlowStepper.jsx', 'components/EntityHighlightText.jsx', 'components/BetoModelo.css']) {
      expect(leer(f), f).not.toMatch(/#[0-9A-Fa-f]{3,8}\b/);
    }
  });
});
