// F14B-S5b: botón Ver por línea en la consola de BETO (HTML estático, sin DOM).
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const { auth } = vi.hoisted(() => ({ auth: { value: { role: 'ADMIN', isAuthenticated: true } } }));

vi.mock('../../../context/AuthContext', () => ({ useAuth: () => auth.value }));
vi.mock('../../../api/dataopsApi', () => ({ dataopsApi: { getEventosTarea: vi.fn(), revelarCampo: vi.fn(), revelarCi: vi.fn() } }));
vi.mock('../../../api/academicApi', () => ({ academicApi: { revelarEstudianteCampo: vi.fn() } }));

import { ConsolaVista, LineaConsola, etiquetaFila, textoLinea, textoVisible } from '../components/ConsolaBeto';
import { registroCensura } from '../../../utils/censura';

const SECRETO = 'ESTUDIANTE: Rodrigo Mamani Quispe | CI: 4892019 LP | NOTA: 85';

const ev = (n, extra = {}) => ({
  n, t: '2026-11-30T10:00:00.000Z', archivo: 'carpeta/acta_2026_1.xlsx', fila: n, id_registro: `REG_12_${n}`,
  texto: `ESTUDIANTE: •••• | CI: ••••019 LP | NOTA: 85`, etapa: 'CI_EXACTA', etapas: ['CI_EXACTA'],
  entidades: [{ tipo: 'MÓDULO', iob2: 'B-MOD', texto: 'Administración', etapa: 'FUZZY', puntaje: 0.91 }],
  beto: [], candidato: { tipo: 'MÓDULO', nombre: 'Administración', puntaje: 0.91 }, indice: 91,
  banda: 'ALTA', decision: 'AUTOMATICO', motivo: null, ...extra,
});
const lineas = (...evs) => evs.map((e) => ({ ...e, clave: `e-${e.n}`, clase: 'evento' }));

/** Revelador de prueba con la misma forma que useRevealCampo (getValor, toggle, ocultar, ocultarTodo). */
const revelador = (revelados = {}) => ({
  revealed: revelados,
  getValor: (id, campo = 'ci') => revelados[`${id}:${campo}`] || null,
  toggle: vi.fn(), toggleCampo: vi.fn(), ocultar: vi.fn(), ocultarTodo: vi.fn(),
});

const vista = (props = {}) => renderToStaticMarkup(
  <ConsolaVista abierta estado="EN_CURSO" procesados={5} total={100} lineas={[]} {...props} />,
);
const verEtiquetas = (html) => [...html.matchAll(/aria-label="((?:Ver|Ocultar) fila[^"]*)"/g)].map((m) => m[1]);

beforeEach(() => {
  auth.value = { role: 'ADMIN', isAuthenticated: true };
  registroCensura._reiniciar();
});

describe('F14B-S5b · un botón por línea con id_registro', () => {
  it('cada línea con id_registro ofrece Ver con la fila y el archivo en el aria-label', () => {
    const html = vista({ lineas: lineas(ev(1), ev(2)), revelador: revelador() });
    expect(verEtiquetas(html)).toEqual([
      'Ver fila 1 del archivo acta_2026_1.xlsx con auditoría',
      'Ver fila 2 del archivo acta_2026_1.xlsx con auditoría',
    ]);
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('>Ver<');
  });

  it('una línea sin id_registro no ofrece botón; las demás sí', () => {
    const l = lineas(ev(1, { id_registro: null }), ev(2), ev(3, { id_registro: undefined }));
    const html = vista({ lineas: l, revelador: revelador() });
    expect(verEtiquetas(html)).toEqual(['Ver fila 2 del archivo acta_2026_1.xlsx con auditoría']);
    expect(vista({ lineas: lineas(ev(1, { id_registro: null })), revelador: revelador() })).not.toContain('Ver fila');
  });

  it('sin revelador (vista sin estado) no hay botones ni Ocultar todo', () => {
    const html = vista({ lineas: lineas(ev(1)) });
    expect(html).not.toContain('Ver fila');
    expect(html).not.toContain('Ocultar todo');
  });

  it('una línea revelada pasa a Ocultar, muestra la fila original y el resto sigue con Ver', () => {
    const rev = revelador({ 'REG_12_2:raw': SECRETO });
    const html = vista({ lineas: lineas(ev(1), ev(2)), revelador: rev, nRevelados: 1 });
    expect(verEtiquetas(html)).toEqual([
      'Ver fila 1 del archivo acta_2026_1.xlsx con auditoría',
      'Ocultar fila 2 del archivo acta_2026_1.xlsx',
    ]);
    expect(html.split(SECRETO)).toHaveLength(2);          // aparece una sola vez: solo en la línea 2
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('data-revelada="si"');
  });

  it('Ocultar todo está en el encabezado solo cuando hay algo revelado', () => {
    const l = lineas(ev(1));
    expect(vista({ lineas: l, revelador: revelador(), nRevelados: 0 })).not.toContain('Ocultar todo');
    const html = vista({ lineas: l, revelador: revelador({ 'REG_12_1:raw': SECRETO }), nRevelados: 1 });
    expect(html).toContain('aria-label="Ocultar todo: 1 fila a la vista"');
    expect(html).toContain('Ocultar todo</button>');
    expect(vista({ lineas: l, revelador: revelador(), nRevelados: 3 })).toContain('Ocultar todo: 3 filas a la vista');
    expect(html.indexOf('Ocultar todo')).toBeLessThan(html.indexOf('cbeto__log'));   // en la cabecera, no en el log
  });

  it('con la consola cerrada no se pinta nada de lo revelado', () => {
    const html = vista({ abierta: false, lineas: lineas(ev(1)), revelador: revelador({ 'REG_12_1:raw': SECRETO }), nRevelados: 0 });
    expect(html).not.toContain(SECRETO);
    expect(html).not.toContain('Ver fila');
  });

  it('con el rol sin permiso el botón queda deshabilitado con la razón visible', () => {
    auth.value = { role: 'ANALISTA_FINANCIERO', isAuthenticated: true };
    const html = vista({ lineas: lineas(ev(1)), revelador: revelador() });
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('Tu rol no puede ver este dato');
  });

  it('AUDITOR_CALIDAD puede ver', () => {
    auth.value = { role: 'AUDITOR_CALIDAD', isAuthenticated: true };
    const html = vista({ lineas: lineas(ev(1)), revelador: revelador() });
    expect(html).not.toContain('aria-disabled');
    expect(verEtiquetas(html)).toHaveLength(1);
  });

  it('el aria-label tapa un número largo del nombre de archivo y nunca lleva el id técnico', () => {
    expect(etiquetaFila(ev(4, { archivo: 'lista_4892019.xlsx' }))).toBe('fila 4 del archivo lista_••••.xlsx');
    expect(etiquetaFila({ fila: null, archivo: null })).toBe('esta fila');
    const html = vista({ lineas: lineas(ev(1)), revelador: revelador() });
    expect(verEtiquetas(html).join(' ')).not.toContain('REG_');
  });
});

describe('F14B-S5b · lo revelado no entra al copiado', () => {
  it('textoLinea y textoVisible salen solo del evento enmascarado', () => {
    const l = lineas(ev(1), ev(2));
    const copiado = textoVisible(l);
    expect(copiado).not.toContain('Rodrigo');
    expect(copiado).not.toContain('4892019');
    expect(copiado).toContain('CI: ••••019 LP');
    expect(textoLinea(l[0])).not.toContain('REG_');         // el id técnico tampoco se copia
    expect(copiado).not.toMatch(/\d{7,}/);
  });

  it('LineaConsola pinta el valor revelado pero el texto copiable no lo trae aunque se pase el valor', () => {
    const l = lineas(ev(1))[0];
    const pintado = renderToStaticMarkup(<LineaConsola linea={l} revelador={revelador({ 'REG_12_1:raw': SECRETO })} valor={SECRETO} />);
    expect(pintado).toContain(SECRETO);
    expect(textoLinea({ ...l, valor: SECRETO, revelado: SECRETO })).not.toContain(SECRETO);
  });
});

describe('F14B-S5b · accesibilidad y costo (código)', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../components/ConsolaBeto.css'), 'utf8');
  const fuente = fs.readFileSync(path.resolve(__dirname, '../components/ConsolaBeto.jsx'), 'utf8');

  it('el objetivo táctil del botón por línea y de Ocultar todo es de 36 px o más', () => {
    expect(css).toMatch(/\.cbeto__ver \.btn-base\s*\{[^}]*min-height:\s*36px/);
    expect(css).toMatch(/\.cbeto__ver \.btn-base\s*\{[^}]*min-width:\s*36px/);
    expect(css).toMatch(/\.cbeto__btn--ocultar\s*\{[^}]*min-height:\s*36px/);
  });

  it('la línea está memorizada y no recrea un hook de revelación por línea', () => {
    expect(fuente).toMatch(/export const LineaConsola = memo\(/);
    expect(fuente.match(/useRevealCampo\(\)/g)).toHaveLength(1);       // uno para toda la consola
  });

  it('la consola sigue consultando con crearSondeo cada INTERVALO_MS y con tope de 500 líneas', () => {
    expect(fuente).toContain('export const TOPE_LINEAS = 500;');
    expect(fuente).toContain('export const INTERVALO_MS = 1000;');
    expect(fuente).toMatch(/crearSondeo\(\{/);
  });
});
