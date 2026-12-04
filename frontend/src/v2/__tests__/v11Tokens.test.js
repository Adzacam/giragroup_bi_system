// V1.1-A1/A2: tokens de tablero, chartTheme sin hex y mapa estable escuela -> color.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { colorEscuela, indiceEscuela, normalizarEscuela, ESCUELAS_ORDEN } from '../../utils/colorEscuela';

const leer = (rel) => readFileSync(resolve(__dirname, rel), 'utf8');
const css = leer('../styles/v2-tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');

// Bloques: claro = [data-ui-version="v2"] { ... }; oscuro = el que lleva data-theme="dark".
const bloques = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const claro = bloques.find((b) => b.sel === '[data-ui-version="v2"]').cuerpo;
const oscuro = bloques.find((b) => b.sel.includes('data-theme="dark"') && b.cuerpo.includes('--color-fog-white')).cuerpo;

const NUEVOS = [
  '--v2-tab-surface', '--v2-tab-canvas', '--v2-tab-border', '--v2-tab-text', '--v2-tab-text-muted',
  '--v2-tab-ok', '--v2-tab-warn', '--v2-tab-bad',
  '--v2-chart-grid', '--v2-chart-tooltip-bg', '--v2-chart-tooltip-text', '--v2-chart-band', '--v2-chart-meta-bar',
  ...[1, 2, 3, 4, 5].map((n) => `--v2-seq-navy-${n}`),
  ...[1, 2, 3, 4, 5].map((n) => `--v2-seq-gold-${n}`),
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => `--v2-div-${n}`),
  ...[1, 2, 3, 4, 5, 6].map((n) => `--v2-cat-${n}`),
];

describe('v2-tokens.css (A1/A2)', () => {
  it.each(NUEVOS)('define %s en claro y oscuro', (t) => {
    const re = new RegExp(`${t}\s*:`);
    expect(re.test(claro), `claro ${t}`).toBe(true);
    expect(re.test(oscuro), `oscuro ${t}`).toBe(true);
  });

  it('conserva variables preexistentes', () => {
    for (const t of ['--color-gira-navy', '--color-alert-green', '--v2-bg-surface', '--dataops-badge-text']) {
      expect(claro).toContain(t);
    }
  });
});

describe('chartTheme.js (A1.1)', () => {
  const fuente = leer('../../modules/admin/cmi/chartTheme.js');
  it('no contiene literales hex', () => {
    expect(fuente.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([]);
  });
  it('conserva sus exportaciones', () => {
    expect(fuente).toMatch(/export function getChartTokens/);
    expect(fuente).toMatch(/export function buildChartOptions/);
  });
});

describe('colorEscuela (A2.2)', () => {
  it('normaliza acentos, mayúsculas y espacios', () => {
    expect(normalizarEscuela('  Tecnología  ')).toBe('tecnologia');
    expect(colorEscuela('NEGOCIOS')).toBe(colorEscuela('negocios'));
    expect(colorEscuela('Ciencias  Sociales')).toBe(colorEscuela('ciencias sociales'));
  });
  it('Tecnología y Tecnologia e Ingeniería son la misma escuela', () => {
    expect(colorEscuela('Tecnología')).toBe(colorEscuela('Tecnologia e Ingeniería'));
    expect(colorEscuela('Tecnología e Ingeniería')).toBe('var(--v2-cat-2)');
  });
  it('orden fijo y estable', () => {
    expect(ESCUELAS_ORDEN.map(indiceEscuela)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(colorEscuela('Salud')).toBe('var(--v2-cat-3)');
    expect(colorEscuela('Leyes')).toBe('var(--v2-cat-4)');
  });
  it('desconocidas, vacías y «Sin asignar» caen en el neutro', () => {
    for (const x of ['Sin asignar', 'Otra', '', null, undefined]) expect(colorEscuela(x)).toBe('var(--v2-cat-6)');
  });
});
