// F14B-S5: todo campo censurado que ve el usuario tiene su botón Ver / Ocultar (marcado en servidor, sin DOM).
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
        { stg_id: 10, line_number: 1, linea_en_bloque: 1, nombre_archivo: 'a.xlsx', fila_original: ['CI: ••••019', 'MODULO: Costos'], oracion_beto: 'CI: ••••019 | MODULO: Costos' },
        { stg_id: 10, line_number: 2, linea_en_bloque: 2, nombre_archivo: 'a.xlsx', fila_original: ['MODULO: Costos'], oracion_beto: 'MODULO: Costos' },
      ],
      total: 2, total_pages: 1, diagnosticos: [],
    },
    error: null, isFetching: false, isPending: false, refetch: vi.fn(),
  }),
}));

import CasoDetallePanel from '../components/CasoDetallePanel';
import GruposBandeja from '../components/GruposBandeja';
import { ValorAviso } from '../components/AvisosTab';
import RegistroBetoRow from '../components/RegistroBetoRow';
import ReviewActionRenderer from '../components/ReviewActionRenderer';
import TextoPreparadoTab from '../components/TextoPreparadoTab';
import BetoCascadaResumen from '../components/BetoCascadaResumen';
import { campoDeEntidad, maskCiCliente, partirCeldas, revelarNombreEnTexto } from '../../../utils/censura';

const SRC = path.resolve(__dirname, '../../..');
const leer = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf-8');

// V1.1-E4: la vista de alertas se partió en alertas/*.jsx; las comprobaciones leen el conjunto completo de sus archivos.
const leerVistaAlertas = () => {
  const dir = path.join(SRC, 'modules/academic/alertas');
  const partes = fs.readdirSync(dir).filter((f) => f.endsWith('.jsx')).sort().map((f) => leer(`modules/academic/alertas/${f}`));
  return [leer('modules/academic/RendimientoAlertas.jsx'), ...partes].join(String.fromCharCode(10));
};
const html = (nodo) => renderToStaticMarkup(nodo);
const etiquetas = (out) => [...out.matchAll(/aria-label="(Ver [^"]+)"/g)].map((m) => m[1]);

beforeEach(() => {
  auth.value = { role: 'ADMIN', isAuthenticated: true };
});

describe('F14B-S5 utilidades', () => {
  it('maskCiCliente es idempotente sobre una cédula ya enmascarada', () => {
    expect(maskCiCliente('••••190')).toBe('••••190');
    expect(maskCiCliente(maskCiCliente('••••019 LP'))).toBe('••••019 LP');
    expect(maskCiCliente('4892019')).toBe('489***19');
    expect(maskCiCliente(maskCiCliente('4892019'))).toBe('489***19');
    expect(maskCiCliente('S/C')).toBe('S/C');
    expect(maskCiCliente(null)).toBe('S/C');
  });

  it('campoDeEntidad enlaza cada entidad personal con su campo revelable', () => {
    expect(campoDeEntidad('PER_ESTUDIANTE')).toBe('nombre');
    expect(campoDeEntidad('PER_DOCENTE')).toBe('docente');
    expect(campoDeEntidad('DOCUMENTO / CI')).toBe('ci');
    expect(campoDeEntidad('CORREO')).toBe('correo');
    expect(campoDeEntidad('CELULAR')).toBe('celular');
    expect(campoDeEntidad('MODULO')).toBeNull();
    expect(campoDeEntidad('PROGRAMA')).toBeNull();
  });

  it('partirCeldas y revelarNombreEnTexto', () => {
    expect(partirCeldas('A: 1 | B: 2')).toEqual(['A: 1', 'B: 2']);
    expect(partirCeldas('a, b')).toEqual(['a', 'b']);
    expect(partirCeldas('')).toEqual([]);
    expect(revelarNombreEnTexto('•••• · Costos · nota 80', 'Ana Perez')).toBe('Ana Perez · Costos · nota 80');
    expect(revelarNombreEnTexto('•••• · Costos', null)).toBe('•••• · Costos');
  });
});

describe('F14B-S5 motivo con marcadores por campo', () => {
  const partes = [
    { texto: 'La CI ••••190 coincide con una persona del catálogo' },
    { texto: ' (' }, { marcador: 'nombre_b', campo: 'sugerencia', mascara: '••••' }, { texto: ')' },
    { texto: ", pero el nombre '" }, { marcador: 'nombre_a', campo: 'nombre', mascara: '••••' }, { texto: "' difiere." },
  ];
  const item = {
    id: 55, motivo: 'CI_NOMBRE_DISCORDANTE', ci_enmascarado: '••••190', tiene_nombre: true, sugerencia: '••••',
    motivo_detalle: "La CI ••••190 coincide con una persona del catálogo (••••), pero el nombre '••••' difiere.",
    motivo_partes: partes, que_vio: 'NOMBRE: •••• | CI: ••••190',
  };

  it('cada nombre del motivo lleva su propio botón Ver', () => {
    const out = html(<CasoDetallePanel item={item} schedule={vi.fn()} />);
    expect(out).toContain('aria-label="Ver nombre de la fuente con auditoría"');
    expect(out).toContain('aria-label="Ver nombre de la persona del padrón con auditoría"');
    expect(out).toContain('La CI ••••190 coincide con una persona del catálogo');
  });

  it('con rol sin permiso ambos botones quedan deshabilitados con la razón, y dos botones del mismo campo no repiten id', () => {
    auth.value = { role: 'DIRECTOR_ACADEMICO', isAuthenticated: true };
    const out = html(<CasoDetallePanel item={item} schedule={vi.fn()} />);
    const ids = [...out.matchAll(/ id="(razon-[^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('razon-registro-55-nombre-nombre_a');
    expect(ids).toContain('razon-registro-55-sugerencia-nombre_b');
  });

  it('sin marcadores el motivo sigue saliendo como texto enmascarado', () => {
    const out = html(<CasoDetallePanel item={{ ...item, motivo_partes: null, motivo: 'HOMONIMIA' }} schedule={vi.fn()} />);
    expect(out).toContain('La CI ••••190 coincide');
    expect(out).not.toContain('nombre de la fuente con auditoría"><');
  });

  it('el docente enmascarado tiene su botón y ya no se rotula con el nombre del estudiante', () => {
    const out = html(<CasoDetallePanel item={{ ...item, motivo_partes: null, area: 'evaluacion_docente', docente: '••••' }} schedule={vi.fn()} />);
    expect(out).toContain('aria-label="Ver docente con auditoría"');
    const src = leer('modules/dataops/components/CasoDetallePanel.jsx');
    expect(src).not.toMatch(/Docente: \$\{nomRev/);
  });

  it('la línea original tiene su botón; un caso de hecho no (su nombre se revela con el botón Nombre)', () => {
    expect(etiquetas(html(<CasoDetallePanel item={item} schedule={vi.fn()} />))).toContain('Ver línea original con auditoría');
    const hecho = html(<CasoDetallePanel item={{ id: 'HECHO-ACA-3', motivo: 'HECHO_EN_REVISION', estudiante: '••••', sugerencia: '••••', que_vio: '•••• · Costos · nota 80' }} schedule={vi.fn()} />);
    expect(etiquetas(hecho)).not.toContain('Ver línea original con auditoría');
    expect(etiquetas(hecho)).toContain('Ver nombre con auditoría');
    // En un hecho la sugerencia es el mismo estudiante: no se ofrece un segundo botón del padrón.
    expect(etiquetas(hecho)).not.toContain('Ver nombre del padrón con auditoría');
  });

  it('el padrón de un caso común tiene botón propio', () => {
    expect(etiquetas(html(<CasoDetallePanel item={item} schedule={vi.fn()} />))).toContain('Ver nombre del padrón con auditoría');
  });
});

describe('F14B-S5 ejemplos de los grupos', () => {
  const props = { readOnly: false, busy: false, onVerIndividual: vi.fn(), onResolver: vi.fn() };
  const grupo = (extra) => ({ clave: 'grupo-abc123', motivo: 'CI_NOMBRE_DISCORDANTE', titulo: 'T', n: 3, accion_grupo: 'MANUAL',
    ejemplo: 'NOMBRE: •••• | CI: ••••019', explicacion: { regla: 'r', umbral: 'u', valor_enmascarado: 'NOMBRE: ••••' }, ...extra });

  it('un grupo de staging con ejemplo enmascarado ofrece Ver ejemplo', () => {
    const out = html(<GruposBandeja data={{ grupos: [grupo({ id_ejemplo: 55 })] }} {...props} />);
    expect(out).toContain('aria-label="Ver ejemplo del grupo con auditoría"');
  });

  it('sin id de caso (grupos de hechos: el ejemplo es un id técnico) no hay botón', () => {
    const out = html(<GruposBandeja data={{ grupos: [grupo({ id_ejemplo: null, motivo: 'HECHO_EN_REVISION', ejemplo: 'HECHO-ACA-5', explicacion: null })] }} {...props} />);
    expect(out).not.toContain('Ver ejemplo');
  });
});

describe('F14B-S5 valor recibido de los avisos', () => {
  it('enmascarado: botón Ver con id AVISO-n; sin enmascarar: el valor tal cual y sin botón', () => {
    const con = html(<ValorAviso aviso={{ id: 7, valor_recibido: '••••019', valor_enmascarado: true }} revelador={{ getValor: () => null, toggle: vi.fn(), ocultar: vi.fn() }} />);
    expect(con).toContain('aria-label="Ver valor recibido con auditoría"');
    expect(con).toContain('Valor recibido: ••••019');
    const sin = html(<ValorAviso aviso={{ id: 8, valor_recibido: 'Finanzas 1', valor_enmascarado: false }} revelador={{ getValor: () => null }} />);
    expect(sin).toContain('Valor recibido: Finanzas 1');
    expect(sin).not.toContain('<button');
    expect(html(<ValorAviso aviso={{ id: 9, valor_recibido: '' }} revelador={{}} />)).toBe('');
  });

  it('la pantalla pide el valor por el registro AVISO-n', () => {
    expect(leer('modules/dataops/components/AvisosTab.jsx')).toContain('`AVISO-${aviso.id}`');
  });
});

describe('F14B-S5 texto preparado y resultados de BETO', () => {
  const texto = () => html(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><TextoPreparadoTab batchId="42" selectedDocId={null} context={{ id_lote: 42, archivos: [] }} /></MemoryRouter>
    </QueryClientProvider>
  );

  it('solo la fila con datos enmascarados ofrece Ver fila original (celdas de Ver campos y texto para BETO)', () => {
    const out = texto();
    expect(out.match(/aria-label="Ver fila original con auditoría"/g)).toHaveLength(1);
  });

  const base = { id: 'REG_3_7', line_number: 7, nombre_archivo: 'a.xlsx', ci_enmascarado: '••••530', estudiante: '••••' };
  const fila = (record) => html(<table><tbody><RegistroBetoRow record={record} /></tbody></table>);

  it('la línea original enmascarada ofrece Ver línea original; sin máscaras no', () => {
    const con = fila({ ...base, raw_text: 'ESTUDIANTE: •••• | MODULO: Costos', lectura: { entidades: [] } });
    expect(con).toContain('aria-label="Ver línea original con auditoría"');
    const sin = fila({ ...base, raw_text: 'MODULO: Costos', lectura: { entidades: [] } });
    expect(sin).not.toContain('aria-label="Ver línea original con auditoría"');
  });

  it('los botones de una fila comparten el hook: un solo origen de lo revelado', () => {
    const src = leer('modules/dataops/components/RegistroBetoRow.jsx');
    expect(src.match(/revelador=\{rev\}/g).length).toBeGreaterThanOrEqual(6);
    expect(src).toContain('verToken');
  });
});

describe('F14B-S5 candidatos de la acción de revisión', () => {
  const item = {
    id: 99,
    candidatos: [{ id_estudiante: 12, nombre: '••••', ci_enmascarada: '12••••78', programa: 'POS-5308', similitud: 92.5, probabilidad_beto: null }],
    acciones: [{ codigo: 'VINCULAR_CANDIDATO', etiqueta: 'Vincular', widget: 'CandidateSelector', campos: [], precarga: {} }],
  };

  it('cada candidato tiene Ver nombre y Ver cédula con el endpoint de estudiante, y la fila no anida botones', () => {
    const out = html(<ReviewActionRenderer item={item} onExecute={() => {}} />);
    expect(etiquetas(out)).toEqual(expect.arrayContaining(['Ver nombre del candidato con auditoría', 'Ver cédula del candidato con auditoría']));
    expect(out).toContain('Similitud 92.5 %');
    expect(out).toContain('POS-5308');
    // Ningún <button> contiene a otro <button>.
    expect(/<button[^>]*>(?:(?!<\/button>)[\s\S])*<button/.test(out)).toBe(false);
  });

  it('AUDITOR_CALIDAD no puede pedir estas revelaciones: botones deshabilitados con la razón', () => {
    auth.value = { role: 'AUDITOR_CALIDAD', isAuthenticated: true };
    const out = html(<ReviewActionRenderer item={item} onExecute={() => {}} />);
    expect(out).toContain('Tu rol no puede ver este dato');
  });
});

describe('F14B-S5 cascada de BETO: sin datos personales', () => {
  it('muestra solo cifras agregadas: ningún campo censurado y ningún botón', () => {
    const out = html(<BetoCascadaResumen cascada={{ CI_EXACTA: 10, ENCABEZADO: 5, FUZZY: 3, REGEX: 2, BETO: 1, total_entidades: 21, lineas_confianza_beto: 21, flags: {} }} />);
    expect(out).not.toContain('<button');
    expect(out).not.toContain('••••');
    const src = leer('modules/dataops/components/BetoCascadaResumen.jsx');
    expect(src).not.toMatch(/\.token|nombre_completo|ci_enmascarad|beto_ents|raw_text/);
  });
});

describe('F14B-S5 pantallas de alertas y auditoría: lectura del código', () => {
  it('AuditoriaSistema: nombre y código con CampoCensurado por id de estudiante o de caso, sin máscara propia de CI', () => {
    const src = leer('modules/admin/AuditoriaSistema.jsx');
    expect(src).toContain("campo=\"codigo_estudiante\" origen=\"estudiante\"");
    expect(src).toMatch(/campo="nombre" origen="estudiante"/);
    expect(src).toContain('al.id_staging');
    expect(src).toContain('BotonOcultarTodo');
    expect(src).not.toMatch(/const maskCi\b/);
  });

  it('las tres pantallas usan la máscara idempotente y la ficha cruzada tiene botón para el nombre', () => {
    const alertas = leerVistaAlertas();
    expect(alertas).toContain('maskCiCliente');
    expect(alertas).toMatch(/selectedStudentId\} campo="nombre" origen="estudiante"/);
    expect(leer('modules/finance/CarteraMora.jsx')).toContain('maskCiCliente');
    expect(alertas).not.toMatch(/slice\(0, 3\)\}\*\*\*/);
  });
});
