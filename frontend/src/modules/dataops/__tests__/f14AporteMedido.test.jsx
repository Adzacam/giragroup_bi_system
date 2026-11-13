// F14-D1: aporte medido en BETO (panel dentro del modal de métricas) y en el CMI (franja bajo el encabezado).
// Guardias: ninguna cifra escrita a mano en los JSX, cifras del JSON en pantalla,
// salvedades visibles y textos prohibidos en 0.
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../../admin/cmi/CmiPage', () => ({ default: () => <main data-pagina-cmi="simulada">Cuadro de Mando Integral</main> }));

import aporte from '../../../constants/aporteMedido.json';
import betoMetricas from '../../../constants/betoMetricas.json';
import BetoAporteMedido from '../components/BetoAporteMedido';
import { BetoMetricasContenido } from '../components/BetoMetricasModal';
import BetoMetricasTablas from '../components/BetoMetricasTablas';
import CuadroMandoIntegral from '../../admin/CuadroMandoIntegral';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ARCHIVOS_JSX = [
  'modules/dataops/components/BetoAporteMedido.jsx',
  'modules/dataops/components/BetoMetricasModal.jsx',
  'modules/dataops/components/BetoMetricasTablas.jsx',
  'modules/admin/CuadroMandoIntegral.jsx',
];
const ARCHIVOS_ESTILO = [
  'modules/dataops/components/BetoAporteMedido.css',
];

const cifra = (clave) => aporte.cifras.find((c) => c.clave === clave);
const textoDe = (clave) => cifra(clave).texto;

// Cifras que las dos piezas muestran; todas se leen del JSON, no del codigo.
const CLAVES_MOSTRADAS = [
  'f9_aporte.bandeja_pendientes_modo_A',
  'f9_aporte.bandeja_pendientes_modo_B',
  'f9_aporte.reduccion_bandeja_modo_A_a_B_pct',
  'f9_aporte.tiempo_modo_A_s',
  'f9_aporte.tiempo_modo_B_s',
  'f9_aporte.incremento_tiempo_modo_B_vs_A_pct',
  'f9_aporte.acuerdos_modo_B',
  'f9_aporte.comparadas_acuerdo_modo_B',
  'f9_aporte.tasa_acuerdo_modo_B_pct',
  'f9_completo.tiempo_ciclo_rnf03_s',
  'f9_completo.umbral_rnf03_s',
  'f9_completo.ciclo_sobre_umbral_rnf03_pct',
  'f11_lote1.hechos_insertados_dw',
  'f9_completo.kpi10_valor_scorecard_pct',
  'f9_completo.kpi10_meta_pct',
  'f12_bandeja.grupos_antes',
  'f12_bandeja.grupos_despues',
  'f12_bandeja.reduccion_grupos_pct',
];

function escapar(t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Quita comentarios y lineas de importacion; lo que queda es codigo y texto visible.
function codigoSinRuido(archivo) {
  const crudo = fs.readFileSync(path.join(SRC, archivo), 'utf-8');
  return crudo
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('//') && !/^\s*import\s/.test(l))
    .join('\n');
}

function cifraNumerica(texto) {
  return /[\d][\d.,]*/.exec(texto)?.[0] ?? null;
}

function fmtPct2(v) {
  return `${(v * 100).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
}

const render = (nodo) => renderToStaticMarkup(<MemoryRouter>{nodo}</MemoryRouter>);

describe('F14-D1: cero cifras escritas a mano en los JSX', () => {
  it('ningun JSX ni CSS contiene el numero de una cifra mostrada', () => {
    const fugas = [];
    for (const archivo of [...ARCHIVOS_JSX, ...ARCHIVOS_ESTILO]) {
      const codigo = codigoSinRuido(archivo);
      for (const clave of CLAVES_MOSTRADAS) {
        const num = cifraNumerica(textoDe(clave));
        const re = new RegExp(`(?<![\\d.,])${escapar(num)}(?![\\d]|[.,]\\d)`);
        if (re.test(codigo)) fugas.push(`${archivo}: ${num} (${clave})`);
      }
    }
    expect(fugas).toEqual([]);
  });

  it('ya no quedan las cifras manuales anteriores ni los valores por defecto del perfil F9', () => {
    const antiguas = ['89,63', '95,18', '10.93', '0.9952', '405 a 141', '-65,2', '65,2 %'];
    for (const archivo of ['modules/dataops/components/BetoMetricasModal.jsx', 'modules/dataops/components/BetoMetricasTablas.jsx']) {
      const codigo = codigoSinRuido(archivo);
      for (const a of antiguas) expect(codigo, `${archivo} contiene ${a}`).not.toContain(a);
    }
  });

  it('el F1 mostrado sale de betoMetricas.json y las cifras del aporte del generador del frontend', () => {
    const html = render(<BetoAporteMedido />);
    expect(html).toContain(fmtPct2(betoMetricas.gold_510_modo_c.estricto.f1));
    expect(html).toContain(fmtPct2(betoMetricas.gold_510_modo_c.relajado.f1));
    const codigo = codigoSinRuido('modules/dataops/components/BetoAporteMedido.jsx');
    for (const f1 of [fmtPct2(betoMetricas.gold_510_modo_c.estricto.f1), fmtPct2(betoMetricas.gold_510_modo_c.relajado.f1)]) {
      expect(codigo).not.toContain(cifraNumerica(f1));
    }
  });
});

describe('F14-D1: panel de BETO', () => {
  const html = render(<BetoAporteMedido />);

  it('se titula sin mencionar RNF-04 ni RNF-03 y muestra Modo A frente a Modo B con las cifras del JSON', () => {
    expect(html).toContain('Resultados medidos de BETO');
    expect(html).not.toMatch(/RNF-0[34]/);
    for (const clave of [
      'f9_aporte.bandeja_pendientes_modo_A', 'f9_aporte.bandeja_pendientes_modo_B',
      'f9_aporte.reduccion_bandeja_modo_A_a_B_pct', 'f9_aporte.tiempo_modo_A_s', 'f9_aporte.tiempo_modo_B_s',
      'f9_aporte.incremento_tiempo_modo_B_vs_A_pct', 'f9_aporte.tasa_acuerdo_modo_B_pct',
      'f9_completo.tiempo_ciclo_rnf03_s', 'f9_completo.umbral_rnf03_s',
    ]) {
      expect(html, clave).toContain(textoDe(clave));
    }
    expect(html).toContain(`${textoDe('f9_aporte.acuerdos_modo_B')} de ${textoDe('f9_aporte.comparadas_acuerdo_modo_B')}`);
  });

  it('cada cifra declara su base y las salvedades son visibles', () => {
    expect(html).toContain('10 archivos');
    expect(html).toContain('carga histórica fría de 10 libros');
    expect(html).toContain('gold_510');
    expect(html).toContain(`n = ${textoDe('f9_aporte.comparadas_acuerdo_modo_B')} comparadas`);
    expect(html).toContain('prueba pequeña');
    // El costo en tiempo va junto a la reduccion de bandeja.
    const iRed = html.indexOf(textoDe('f9_aporte.reduccion_bandeja_modo_A_a_B_pct'));
    const iInc = html.indexOf(textoDe('f9_aporte.incremento_tiempo_modo_B_vs_A_pct'));
    expect(iRed).toBeGreaterThan(-1);
    expect(iInc).toBeGreaterThan(iRed);
    expect(iInc - iRed).toBeLessThan(900);
    // El Lote #1 completo (otra base) no aparece junto a RNF-03.
    expect(html).not.toContain(textoDe('f11_lote1.tiempo_total_lote_s'));
    expect(html).toContain('Base:');
  });

  it('las barras nacen en cero: la mayor ocupa todo el ancho y la otra, su proporcion real', () => {
    const a = cifra('f9_aporte.bandeja_pendientes_modo_A').valor;
    const b = cifra('f9_aporte.bandeja_pendientes_modo_B').valor;
    expect(html).toContain('width:100%');
    expect(html).toContain(`width:${(b / a) * 100}%`);
    const ciclo = cifra('f9_completo.tiempo_ciclo_rnf03_s').valor;
    const umbral = cifra('f9_completo.umbral_rnf03_s').valor;
    expect(html).toContain(`width:${(ciclo / umbral) * 100}%`);
  });

  it('el modal de metricas incluye el panel una sola vez y no repite la ablacion en otra tabla', () => {
    const modal = renderToStaticMarkup(<BetoMetricasContenido estado={null} versiones={null} metricas={null} error={null} accion={{}} />);
    expect(modal.match(/Resultados medidos de BETO/g)).toHaveLength(1);
    expect(modal).not.toMatch(/RNF-0[34]/);
    expect(modal).toContain(textoDe('f9_aporte.bandeja_pendientes_modo_A'));
    expect(modal).not.toContain('Estudio de ablación');
    const tablas = renderToStaticMarkup(<BetoMetricasTablas porClase={betoMetricas.desglose_por_clase} />);
    for (const row of betoMetricas.desglose_por_clase) {
      expect(tablas).toContain(row.clase);
      expect(tablas).toContain(fmtPct2(row.f1_estricto));
    }
  });
});

describe('CMI sin franja de resultados medidos', () => {
  it('la franja se quitó: el CMI no la monta y sus archivos ya no existen', () => {
    const cmi = fs.readFileSync(path.join(SRC, 'modules/admin/cmi/CmiPage.jsx'), 'utf-8');
    expect(cmi).not.toContain('FranjaRnfCmi');
    expect(fs.existsSync(path.join(SRC, 'modules/admin/cmi/FranjaRnfCmi.jsx'))).toBe(false);
    expect(fs.existsSync(path.join(SRC, 'modules/admin/cmi/FranjaRnfCmi.css'))).toBe(false);
    const pagina = render(<CuadroMandoIntegral />);
    expect(pagina).not.toContain('Resultados medidos del flujo de datos');
  });
});

describe('F14-D1: textos prohibidos', () => {
  const PROHIBIDOS = [/Aporte del sistema/i, /\bCIA\b/, /tr[ií]ada/i, /Garant[ií]as?/i];

  it('0 apariciones en el DOM del panel, el modal y el CMI', () => {
    const doms = [
      render(<BetoAporteMedido />),
      renderToStaticMarkup(<BetoMetricasContenido estado={null} versiones={null} metricas={null} error={null} accion={{}} />),
      render(<CuadroMandoIntegral />),
    ];
    for (const dom of doms) for (const re of PROHIBIDOS) expect(dom).not.toMatch(re);
  });

  it('0 apariciones en el codigo de las piezas nuevas y editadas', () => {
    for (const archivo of [...ARCHIVOS_JSX, 'constants/aporteSelectores.js']) {
      const crudo = fs.readFileSync(path.join(SRC, archivo), 'utf-8');
      for (const re of PROHIBIDOS) expect(crudo, archivo).not.toMatch(re);
    }
  });

  it('sin corchetes visibles ni paréntesis decorativos en el texto de las piezas nuevas', () => {
    for (const dom of [render(<BetoAporteMedido />)]) {
      const texto = dom.replace(/<[^>]*>/g, ' ');
      expect(texto).not.toMatch(/[\[\]()]/);
    }
  });
});
