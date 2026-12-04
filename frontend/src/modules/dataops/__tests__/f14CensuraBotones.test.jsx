// F14-R1: botones Ver / Ocultar en las pantallas con campos censurados (marcado en servidor, sin DOM).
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
          stg_id: 10,
          line_number: 1,
          nombre_archivo: 'eval.xlsx',
          fila_original: ['E-MAIL: ••••', 'CELULAR: ••••735', 'DOCENTE: ••••'],
          oracion_beto: 'E-MAIL: •••• | CELULAR: ••••735 | DOCENTE: ••••',
        },
        {
          stg_id: 10,
          line_number: 2,
          nombre_archivo: 'eval.xlsx',
          fila_original: ['MODULO: Estadistica'],
          oracion_beto: 'MODULO: Estadistica',
        },
      ],
      total: 2,
      total_pages: 1,
      diagnosticos: [],
    },
    error: null,
    isFetching: false,
    isPending: false,
    refetch: vi.fn(),
  }),
}));

import CampoCensurado from '../../../components/shared/CampoCensurado';
import RegistroBetoRow from '../components/RegistroBetoRow';
import CasoDetallePanel from '../components/CasoDetallePanel';
import TextoPreparadoTab from '../components/TextoPreparadoTab';

const SRC = path.resolve(__dirname, '../../..');
const leer = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf-8');

// V1.1-E4: la vista de alertas se partió en alertas/*.jsx; las comprobaciones leen el conjunto completo de sus archivos.
const leerVistaAlertas = () => {
  const dir = path.join(SRC, 'modules/academic/alertas');
  const partes = fs.readdirSync(dir).filter((f) => f.endsWith('.jsx')).sort().map((f) => leer(`modules/academic/alertas/${f}`));
  return [leer('modules/academic/RendimientoAlertas.jsx'), ...partes].join(String.fromCharCode(10));
};
const html = (nodo) => renderToStaticMarkup(nodo);
const fila = (record) => html(<table><tbody><RegistroBetoRow record={record} /></tbody></table>);

beforeEach(() => {
  auth.value = { role: 'ADMIN', isAuthenticated: true };
});

describe('F14-R1 CampoCensurado: marcado accesible', () => {
  it('oculto: botón nativo con icono y texto Ver, aria-pressed false y aria-label claro', () => {
    const out = html(<CampoCensurado id="REG_1_2" campo="ci" rotulo="Cédula" mascara="••••530" />);
    expect(out).toContain('<button');
    expect(out).toContain('type="button"');
    expect(out).toContain('aria-pressed="false"');
    expect(out).toContain('aria-label="Ver cédula con auditoría"');
    expect(out).toContain('<svg');
    expect(out).toMatch(/>Ver<\/span>/);
    expect(out).toContain('Cédula: ••••530');
    expect(out).not.toContain('disabled');
  });

  it('el texto visible no usa corchetes ni paréntesis', () => {
    const visible = html(<CampoCensurado id="REG_1_2" campo="nombre" rotulo="Nombre" mascara="••••" />)
      .replace(/<[^>]+>/g, ' ');
    expect(visible).not.toMatch(/[()[\]]/);
  });

  it('sin permiso: botón deshabilitado, aria-disabled, razón visible y tooltip', () => {
    auth.value = { role: 'ANALISTA_FINANCIERO', isAuthenticated: true };
    const out = html(<CampoCensurado id="REG_1_2" campo="ci" mascara="••••530" />);
    expect(out).toContain('disabled=""');
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain('title="Tu rol no puede ver este dato"');
    expect(out).toContain('aria-describedby="razon-registro-REG_1_2-ci"');
    expect(out).toMatch(/<span id="razon-registro-REG_1_2-ci"[^>]*>Tu rol no puede ver este dato<\/span>/);
  });

  it('origen estudiante: AUDITOR_CALIDAD deshabilitado, DIRECTOR_ACADEMICO habilitado', () => {
    auth.value = { role: 'AUDITOR_CALIDAD', isAuthenticated: true };
    expect(html(<CampoCensurado id={5} origen="estudiante" campo="ci" mascara="•••***02" />)).toContain('aria-disabled="true"');
    auth.value = { role: 'DIRECTOR_ACADEMICO', isAuthenticated: true };
    const ok = html(<CampoCensurado id={5} origen="estudiante" campo="ci" mascara="•••***02" />);
    expect(ok).not.toContain('aria-disabled');
    expect(ok).toContain('aria-label="Ver cédula con auditoría"');
  });

  it('sin dato que revelar: deshabilitado con la razón', () => {
    const out = html(<CampoCensurado id="REG_1_2" campo="nombre" mascara="••••" hayDato={false} />);
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain('No hay dato que ver');
  });
});

describe('F14-R1 RegistroBetoRow: el botón de nombre no aparece sin dato', () => {
  const base = { id: 'REG_3_7', line_number: 7, nombre_archivo: 'a.xlsx', lectura: { texto: 'MODULO: Estadistica', entidades: [] } };

  it('fila sin cédula ni nombre: sin botones de revelar y con Sin dato', () => {
    const out = fila({ ...base, ci_enmascarado: 'Sin dato', estudiante: 'No detectado' });
    expect(out).not.toContain('Ver cédula');
    expect(out).not.toContain('Ver nombre');
    expect(out).toContain('Cédula: Sin dato');
    expect(out).toContain('Nombre: Sin dato');
  });

  it('fila con cédula y estudiante: botones Ver cédula y Ver nombre', () => {
    const out = fila({ ...base, ci_enmascarado: '••••530', estudiante: '••••' });
    expect(out).toContain('aria-label="Ver cédula con auditoría"');
    expect(out).toContain('aria-label="Ver nombre con auditoría"');
  });

  it('correo: aparece con E-MAIL censurado en la línea aunque no haya arroba', () => {
    const sin = fila({ ...base, ci_enmascarado: '••••530', estudiante: '••••' });
    expect(sin).not.toContain('Ver correo');
    const con = fila({ ...base, ci_enmascarado: '••••530', estudiante: '••••', raw_text: 'E-MAIL: •••• | MODULO: Estadistica' });
    expect(con).toContain('aria-label="Ver correo con auditoría"');
  });
});

describe('F14-R1 TextoPreparadoTab: correo con E-MAIL censurado', () => {
  it('la fila con E-MAIL sin arroba tiene Ver correo y la que no tiene correo no', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const out = html(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <TextoPreparadoTab batchId="42" selectedDocId={null} context={{ id_lote: 42, archivos: [] }} />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(out.match(/aria-label="Ver correo con auditoría"/g)).toHaveLength(1);
    expect(out.match(/aria-label="Ver nombre con auditoría"/g)).toHaveLength(2);
  });
});

describe('F14-R1 CasoDetallePanel: permiso y estados', () => {
  const item = { id: 55, motivo: 'HOMONIMIA', ci_enmascarado: '••••019', tiene_correo: true, correo_enmascarado: '••••@••••', motivo_detalle: 'La CI ••••019 coincide con una persona del catálogo.' };

  it('ADMIN ve los tres botones habilitados', () => {
    const out = html(<CasoDetallePanel item={item} schedule={vi.fn()} />);
    expect(out).toContain('aria-label="Ver cédula con auditoría"');
    expect(out).toContain('aria-label="Ver nombre con auditoría"');
    expect(out).toContain('aria-label="Ver correo con auditoría"');
    expect(out).not.toContain('aria-disabled');
  });

  it('un rol sin permiso ve los tres botones deshabilitados con la razón', () => {
    auth.value = { role: 'DIRECTOR_ACADEMICO', isAuthenticated: true };
    const out = html(<CasoDetallePanel item={item} schedule={vi.fn()} />);
    expect(out.match(/aria-disabled="true"/g)).toHaveLength(3);
    expect(out.match(/Tu rol no puede ver este dato<\/span>/g)).toHaveLength(3);
  });
});

describe('F14-R1 pantallas: lectura del código', () => {
  it('Alertas: el botón Revelar CI que solo alternaba la máscara ya no existe y la CI usa el endpoint auditado', () => {
    const src = leerVistaAlertas();
    expect(src).not.toContain('setRevealCi');
    expect(src).not.toContain('revealCi');
    expect(src).not.toContain('Revelar CI');
    expect(src).not.toContain('canRevealPii');
    expect(src).toMatch(/campo="ci" origen="estudiante"/);
    expect(src).toContain('BotonOcultarTodo');
  });

  it('Cartera: la CI tiene botón Ver con origen estudiante y Ocultar todo', () => {
    const src = leer('modules/finance/CarteraMora.jsx');
    expect(src).toMatch(/campo="ci" origen="estudiante"/);
    expect(src).toContain('BotonOcultarTodo');
    expect(src).not.toContain("'Revelar'");
  });

  it('Bandeja: la CI de la fila de la lista usa CampoCensurado y comparte el hook con el panel', () => {
    const src = leer('modules/dataops/HumanReviewFlowView.jsx');
    expect(src).toContain('<CampoCensurado id={it.id} campo="ci"');
    expect(src).toContain('revelador={revelador}');
    expect(src).toContain('BotonOcultarTodo');
  });

  it('Resultados de BETO: las filas piden el Ocultar todo flotante porque su encabezado no se edita', () => {
    expect(leer('modules/dataops/components/RegistroBetoRow.jsx')).toContain('<BotonOcultarTodo flotante />');
  });

  it('ninguna pantalla guarda lo revelado en el almacenamiento del navegador', () => {
    for (const rel of [
      'components/shared/CampoCensurado.jsx', 'hooks/useCampoCensurado.js', 'hooks/useLimpiarAlSalir.js',
      'hooks/useRevealEstudiante.js', 'hooks/useOcultarTodo.js', 'utils/censura.js',
      'modules/dataops/hooks/useRevealCi.js',
    ]) {
      const codigo = leer(rel).split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      expect(codigo, rel).not.toMatch(/(?:local|session)Storage\.(?:setItem|getItem)/);
    }
  });
});
