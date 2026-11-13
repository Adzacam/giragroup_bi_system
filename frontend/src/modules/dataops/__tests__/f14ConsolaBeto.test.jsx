import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../../api/dataopsApi', () => ({ dataopsApi: { getEventosTarea: vi.fn() } }));

import {
  ConsolaVista, TOPE_LINEAS, aplicarRespuesta, archivoCorto, crearSondeo, estaAlFinal, estadoInicial,
  partesLinea, protegerNumeros, resumenLector, textoLinea, textoVisible,
} from '../components/ConsolaBeto';

const ev = (n, extra = {}) => ({
  n, t: '2026-11-29T10:00:00.000Z', archivo: `carpeta/evaluacion_docente_2026_${n}.xlsx`, fila: n,
  texto: `Fila ${n} con texto enmascarado`, etapa: 'FUZZY', etapas: ['FUZZY'],
  entidades: [{ tipo: 'MÓDULO', iob2: 'B-MOD', texto: 'Administración', etapa: 'FUZZY', puntaje: 0.91 }],
  beto: [], candidato: { tipo: 'MÓDULO', nombre: 'Administración', puntaje: 0.91 }, indice: 91,
  banda: 'ALTA', decision: 'AUTOMATICO', motivo: null, ...extra,
});
const resp = (ns, extra = {}) => ({
  eventos: ns.map((n) => ev(n)), siguiente: ns.length ? ns[ns.length - 1] : 0, omitidos: 0,
  estado: 'EN_CURSO', tipo: 'LECTURA_BETO', procesados: ns.length, total: 100, ...extra,
});
const lineasDe = (ns) => ns.map((n) => ({ ...ev(n), clave: `e-${n}`, clase: 'evento' }));
const vista = (props = {}) => renderToStaticMarkup(
  <ConsolaVista abierta estado="EN_CURSO" procesados={10} total={100} lineas={[]} {...props} />,
);

describe('F14-L2 · cursor y acumulación', () => {
  it('el cursor avanza y una respuesta repetida no duplica eventos', () => {
    let e = aplicarRespuesta(estadoInicial(7), 7, resp([1, 2, 3]));
    expect(e.cursor).toBe(3);
    expect(e.lineas.map((l) => l.n)).toEqual([1, 2, 3]);
    e = aplicarRespuesta(e, 7, resp([1, 2, 3]));
    expect(e.lineas).toHaveLength(3);
    e = aplicarRespuesta(e, 7, resp([2, 3, 4, 5]));
    expect(e.lineas.map((l) => l.n)).toEqual([1, 2, 3, 4, 5]);
    expect(e.cursor).toBe(5);
  });

  it('un tarea_id distinto reinicia el cursor y las líneas', () => {
    let e = aplicarRespuesta(estadoInicial(7), 7, resp([1, 2, 3]));
    e = aplicarRespuesta(e, 8, resp([1, 2]));
    expect(e.tareaId).toBe(8);
    expect(e.cursor).toBe(2);
    expect(e.lineas.map((l) => l.n)).toEqual([1, 2]);
    expect(e.recibidas).toBe(2);
  });

  it('con omitidos > 0 agrega una línea de salto antes de los eventos nuevos', () => {
    let e = aplicarRespuesta(estadoInicial(7), 7, resp([1, 2]));
    e = aplicarRespuesta(e, 7, { ...resp([9, 10]), omitidos: 6 });
    expect(e.lineas.map((l) => l.clase)).toEqual(['evento', 'evento', 'salto', 'evento', 'evento']);
    expect(e.lineas[2].omitidos).toBe(6);
    expect(e.saltados).toBe(6);
    const html = vista({ lineas: e.lineas });
    expect(html).toContain('Salto de 6 eventos');
    expect(vista({ lineas: [{ clave: 's', clase: 'salto', omitidos: 1 }] })).toContain('Salto de 1 evento<');
  });

  it('omitidos sin eventos nuevos no inventa una línea', () => {
    const e = aplicarRespuesta(estadoInicial(7), 7, { eventos: [], siguiente: 0, omitidos: 4, estado: 'EN_CURSO', procesados: 0, total: 10 });
    expect(e.lineas).toHaveLength(0);
  });

  it('guarda como mucho 500 líneas, las más recientes', () => {
    const ns = Array.from({ length: 700 }, (_, i) => i + 1);
    const e = aplicarRespuesta(estadoInicial(7), 7, resp(ns));
    expect(TOPE_LINEAS).toBe(500);
    expect(e.lineas).toHaveLength(500);
    expect(e.lineas[0].n).toBe(201);
    expect(e.lineas[499].n).toBe(700);
    expect(e.descartadas).toBe(200);
    expect(e.cursor).toBe(700);
  });
});

describe('F14-L2 · pausa por scroll', () => {
  it('estaAlFinal distingue al final de haber subido', () => {
    expect(estaAlFinal({ scrollTop: 660, scrollHeight: 1000, clientHeight: 340 })).toBe(true);
    expect(estaAlFinal({ scrollTop: 645, scrollHeight: 1000, clientHeight: 340 })).toBe(true);
    expect(estaAlFinal({ scrollTop: 300, scrollHeight: 1000, clientHeight: 340 })).toBe(false);
  });

  it('muestra Ir al final solo cuando el usuario subió', () => {
    const l = lineasDe([1, 2]);
    expect(vista({ lineas: l, sigueAlFinal: true })).not.toContain('Ir al final');
    expect(vista({ lineas: l, sigueAlFinal: false })).toContain('Ir al final');
  });

  it('con la vista pausada informa cuántas líneas nuevas esperan', () => {
    const html = vista({ lineas: lineasDe([1]), pausada: true, nuevas: 3 });
    expect(html).toContain('Vista pausada, 3 líneas nuevas esperan.');
    expect(html).toContain('Reanudar');
    expect(vista({ lineas: lineasDe([1]) })).toContain('Pausar');
  });
});

describe('F14-L2 · sondeo con cursor (temporizadores simulados)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('consulta de inmediato y luego cada segundo; detener limpia el intervalo', async () => {
    const consultar = vi.fn().mockResolvedValue({ terminada: false });
    const s = crearSondeo({ consultar });
    s.iniciar();
    await vi.advanceTimersByTimeAsync(0);
    expect(consultar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(consultar).toHaveBeenCalledTimes(4);
    s.detener();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(consultar).toHaveBeenCalledTimes(4);
  });

  it('al desmontar (detener) no quedan intervalos activos', async () => {
    const s = crearSondeo({ consultar: vi.fn().mockResolvedValue({ terminada: false }) });
    s.iniciar();
    expect(vi.getTimerCount()).toBe(1);
    s.detener();
    expect(vi.getTimerCount()).toBe(0);
    expect(s.activo()).toBe(false);
  });

  it('pausa mientras la pestaña está oculta y retoma al verse', async () => {
    let oculto = true;
    const consultar = vi.fn().mockResolvedValue({ terminada: false });
    const s = crearSondeo({ consultar, oculto: () => oculto });
    s.iniciar();
    await vi.advanceTimersByTimeAsync(4000);
    expect(consultar).not.toHaveBeenCalled();
    oculto = false;
    await s.ahora();
    expect(consultar).toHaveBeenCalledTimes(1);
    s.detener();
  });

  it('al terminar la tarea hace una última consulta y se detiene', async () => {
    const consultar = vi.fn()
      .mockResolvedValueOnce({ terminada: false })
      .mockResolvedValueOnce({ terminada: true })
      .mockResolvedValue({ terminada: true });
    const s = crearSondeo({ consultar });
    s.iniciar();
    await vi.advanceTimersByTimeAsync(1000);
    expect(consultar).toHaveBeenCalledTimes(3); // 1 inicial, 1 que ve el fin, 1 última
    expect(s.activo()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(consultar).toHaveBeenCalledTimes(3);
  });

  it('no se solapa: con una consulta lenta no lanza otra', async () => {
    let liberar;
    const consultar = vi.fn(() => new Promise((r) => { liberar = () => r({ terminada: false }); }));
    const s = crearSondeo({ consultar });
    s.iniciar();
    await vi.advanceTimersByTimeAsync(3000);
    expect(consultar).toHaveBeenCalledTimes(1);
    liberar();
    s.detener();
  });

  it('tras 5 fallos seguidos se detiene y avisa', async () => {
    const alRendirse = vi.fn();
    const consultar = vi.fn().mockRejectedValue(new Error('red'));
    const s = crearSondeo({ consultar, alRendirse });
    s.iniciar();
    await vi.advanceTimersByTimeAsync(6000);
    expect(consultar).toHaveBeenCalledTimes(5);
    expect(alRendirse).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('F14-L2 · datos censurados', () => {
  const sucio = ev(1, {
    archivo: 'cargas/listado_12345678.xlsx',
    texto: 'Cédula 12345678 y celular 71234567 en la fila',
    entidades: [{ tipo: 'ESTUDIANTE', texto: '1234567890', puntaje: 0.9 }],
    candidato: { tipo: 'ESTUDIANTE', nombre: '9876543', puntaje: 0.88 },
  });

  it('lo que se copia no trae ninguna cifra de 7 o más dígitos', () => {
    const copiado = textoVisible([{ ...sucio, clave: 'e-1', clase: 'evento' }, ...lineasDe([2, 3])]);
    expect(copiado.match(/\d{7,}/g)).toBeNull();
    expect(textoLinea({ ...sucio, clase: 'evento' })).toContain('••••');
  });

  it('lo que se pinta tampoco', () => {
    const html = vista({ lineas: [{ ...sucio, clave: 'e-1', clase: 'evento' }] });
    expect(html.match(/\d{7,}/g)).toBeNull();
    expect(protegerNumeros('a 123456 b 1234567 c')).toBe('a 123456 b •••• c');
  });

  it('la copia y la vista salen de las mismas partes (banda con texto)', () => {
    const x = partesLinea(ev(5, { banda: 'MEDIA', decision: 'REVISION', etapa: 'BETO' }));
    expect(x).toMatchObject({ fila: '5', etapa: 'BETO', banda: 'Media', decision: 'Revisión', puntaje: '0,91' });
    const t = textoLinea({ ...ev(5, { banda: 'MEDIA' }), clase: 'evento' });
    expect(t).toContain('fila 5');
    expect(t).toContain('banda Media');
    expect(t).toContain('puntaje 0,91');
  });

  it('nombre de archivo corto sin carpetas', () => {
    expect(archivoCorto('a/b\\corto.xlsx')).toBe('corto.xlsx');
    const largo = archivoCorto('evaluacion_docente_modulo_administracion_2026.xlsx');
    expect(largo.length).toBeLessThanOrEqual(24);
    expect(largo.endsWith('.xlsx')).toBe(true);
  });

  it('declara en pantalla que los eventos van enmascarados y cómo se revela (F14B-S5b)', () => {
    expect(vista({ lineas: lineasDe([1]) })).toContain('Los eventos van enmascarados. Ver muestra la fila original con auditoría y no entra al copiado.');
  });
});

describe('F14-L2 · render', () => {
  it('sin eventos: estado vacío útil', () => {
    const html = vista({ lineas: [] });
    expect(html).toContain('Esperando los primeros resultados');
    expect(html).toContain('Leyendo');
    expect(html).toContain('10 de 100 filas');
  });

  it('terminada: estado final con el número de filas', () => {
    const html = vista({ estado: 'COMPLETADA', procesados: 40, total: 40, lineas: lineasDe([1, 2]) });
    expect(html).toContain('Lectura terminada, 40 filas');
    expect(vista({ estado: 'COMPLETADA', procesados: 40, total: 40, lineas: [] })).toContain('Lectura terminada, 40 filas');
  });

  it('cada línea muestra fila, archivo corto, etapa, entidad, candidato, puntaje, banda en color y texto, y decisión', () => {
    const html = vista({ lineas: lineasDe([12]) });
    expect(html).toContain('data-banda="ALTA"');
    expect(html).toMatch(/cbeto__banda"[^>]*>Alta</);
    expect(html).toContain('12');
    expect(html).toContain('evaluacion_docente_2026_12.xlsx');
    expect(html).toContain('Fuzzy');
    expect(html).toContain('Módulo Administración');
    expect(html).toContain('0,91');
    expect(html).toContain('Automático');
    expect(vista({ lineas: lineasDe([1]).map((l) => ({ ...l, banda: 'BAJA' })) })).toMatch(/cbeto__banda"[^>]*>Baja</);
  });

  it('accesibilidad: log sin anuncios continuos, resumen aparte, toggle con aria-expanded', () => {
    const html = vista({ lineas: lineasDe([1]) });
    expect(html).toContain('role="log"');
    expect(html).toContain('aria-live="off"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('role="status"');
    expect(html).toContain('Leyendo, 10 % de las filas');
    expect(vista({ abierta: false })).toContain('aria-expanded="false"');
    expect(vista({ abierta: false })).not.toContain('role="log"');
  });

  it('el resumen para lector cambia por tramos de 10 %, no por fila', () => {
    expect(resumenLector('EN_CURSO', 11, 100)).toBe(resumenLector('EN_CURSO', 19, 100));
    expect(resumenLector('EN_CURSO', 19, 100)).not.toBe(resumenLector('EN_CURSO', 20, 100));
  });

  it('el copy no usa corchetes ni mayúsculas decorativas', () => {
    const html = vista({ lineas: lineasDe([1]), pausada: true, nuevas: 1 });
    const visible = html.replace(/<[^>]+>/g, ' ');
    expect(visible).not.toMatch(/[\[\]]/);
    const css = fs.readFileSync(path.resolve(__dirname, '../components/ConsolaBeto.css'), 'utf8');
    expect(css).not.toMatch(/text-transform:\s*uppercase/);
  });
});

describe('F14-L2 · estilos y montaje', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../components/ConsolaBeto.css'), 'utf8');
  const vistaSrc = fs.readFileSync(path.resolve(__dirname, '../BetoReadingFlowView.jsx'), 'utf8');

  it('respeta prefers-reduced-motion y tiene foco visible', () => {
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
    expect(css).toMatch(/:focus-visible/);
  });

  it('la tipografía monoespaciada solo está en el área de líneas', () => {
    const bloques = css.split('}').filter((b) => /font-family/.test(b));
    expect(bloques).toHaveLength(1);
    expect(bloques[0]).toContain('.cbeto__log');
  });

  it('el Paso 2 pone primero la acción principal y luego la consola; el aporte medido solo va en el modal', () => {
    expect(vistaSrc).not.toContain('BetoAporteMedido');
    expect(vistaSrc).toMatch(/<div data-slot="f14-consola-beto">\s*<ConsolaBeto tarea=/);
    const iPanel = vistaSrc.indexOf('<PanelAnalisis\n');
    const iConsola = vistaSrc.indexOf('<div data-slot="f14-consola-beto">');
    expect(iPanel).toBeGreaterThan(-1);
    expect(iPanel).toBeLessThan(iConsola);
    expect(iConsola).toBeLessThan(vistaSrc.indexOf('Lectura de BETO</h2>'));
  });

  it('el método del endpoint de eventos existe en la API', () => {
    const api = fs.readFileSync(path.resolve(__dirname, '../../../api/dataopsApi.js'), 'utf8');
    expect(api).toMatch(/getEventosTarea:[\s\S]*\/tareas\/\$\{tareaId\}\/eventos[\s\S]*params: \{ desde \}/);
  });
});
