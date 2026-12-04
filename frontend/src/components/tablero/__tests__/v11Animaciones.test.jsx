// @vitest-environment jsdom
// V1.1-A5.1: animaciones con propósito, ≤ 300 ms, solo transform/opacity y apagadas con prefers-reduced-motion.
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FilaKpi, TopNBarras, BarraDivergente, BarraApilada100, TablaDensa, PanelLateral, Esqueleto,
} from '../index';

const CSS = readFileSync(resolve(__dirname, '../tablero.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function simularMatchMedia(reduce) {
  window.matchMedia = vi.fn().mockImplementation((q) => ({
    matches: reduce && q.includes('prefers-reduced-motion'),
    media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  }));
}

beforeAll(() => { HTMLCanvasElement.prototype.getContext = () => null; });
afterEach(() => { cleanup(); delete window.matchMedia; });

function montarTodo() {
  return render(
    <div>
      <FilaKpi kpis={[{ nombre: 'A', valor: 10, serie: [1, 2, 3] }, { nombre: 'B', valor: 20, serie: [3, 2, 1] }]} />
      <TopNBarras nombre="Top" items={[{ nombre: 'x', valor: 3 }, { nombre: 'y', valor: 1 }]} />
      <BarraDivergente nombre="Div" items={[{ nombre: 'x', valor: -2 }, { nombre: 'y', valor: 3 }]} />
      <BarraApilada100 nombre="Ap" items={[{ nombre: 'x', tramos: [{ nombre: 'a', valor: 1 }, { nombre: 'b', valor: 3 }] }]} />
      <TablaDensa nombre="Tabla" filas={[{ id: 1, n: 'a', v: 5 }]} columnas={[{ id: 'n', titulo: 'N' }, { id: 'v', titulo: 'V', tipo: 'numero', barra: true }]} />
      <PanelLateral abierto onCerrar={() => {}} titulo="Detalle">contenido</PanelLateral>
      <Esqueleto forma="tarjeta" />
    </div>,
  );
}

function bloques(css, inicio) {
  const out = [];
  const re = new RegExp(`${inicio}[^{]*\\{`, 'g');
  let m;
  while ((m = re.exec(css))) {
    let prof = 1; let i = re.lastIndex;
    while (prof && i < css.length) { if (css[i] === '{') prof++; else if (css[i] === '}') prof--; i++; }
    out.push({ cabecera: m[0], cuerpo: css.slice(re.lastIndex, i - 1) });
  }
  return out;
}

const aMs = (v) => (v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000);

describe('A5.1 movimiento reducido', () => {
  it('con reduce no queda ninguna animación ni transición activa en la biblioteca', () => {
    simularMatchMedia(true);
    const { container } = montarTodo();
    const todos = [...container.querySelectorAll('*'), ...document.body.querySelectorAll('.tb-panel-capa, .tb-panel-capa *')];
    expect(container.querySelector('.tb-kpi--entra')).toBeNull();
    for (const el of todos) {
      expect(el.style.animation || '').toBe('');
      expect(el.style.transition || '').toBe('');
      expect(el.style.animationName || '').toBe('');
      expect(el.getAttribute('style') || '').not.toMatch(/--tb-i/);
    }
    // el conteo de números llega directo al valor final
    expect(container.querySelector('.tb-kpi__valor').textContent).toBe('10');
  });

  it('sin reduce las tarjetas entran escalonadas con retraso acotado', () => {
    simularMatchMedia(false);
    const { container } = montarTodo();
    const t = [...container.querySelectorAll('.tb-kpi--entra')];
    expect(t).toHaveLength(2);
    expect(t.map((e) => e.style.getPropertyValue('--tb-i'))).toEqual(['0', '1']);
  });

  it('tablero.css anula animation y transition bajo prefers-reduced-motion', () => {
    const mq = bloques(CSS, '@media \\(prefers-reduced-motion: reduce\\)').map((b) => b.cuerpo).join('\n');
    expect(mq).toMatch(/animation:\s*none/);
    expect(mq).toMatch(/transition:\s*none/);
    expect(mq).toMatch(/\.tb-esq__linea/);
  });
});

describe('A5.1 duración y propiedades', () => {
  const fuera = bloques(CSS, '@media [(]prefers-reduced-motion: reduce[)]').reduce((c, b) => c.replace(b.cabecera + b.cuerpo + '}', ''), CSS);

  it('toda duración declarada es ≤ 300 ms (salvo el shimmer del Esqueleto)', () => {
    const reglas = [...fuera.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    let revisadas = 0;
    for (const [, sel, cuerpo] of reglas) {
      if (/tb-esq__linea(?!--)/.test(sel) && /tb-brillo/.test(cuerpo)) continue;
      for (const d of cuerpo.matchAll(/(?:animation|transition)(?:-duration)?\s*:\s*([^;]+);?/g)) {
        for (const t of d[1].matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)) {
          revisadas++;
          expect(aMs(t[1] + t[2]), `${sel.trim()} -> ${d[0]}`).toBeLessThanOrEqual(300);
        }
      }
    }
    expect(revisadas).toBeGreaterThan(5);
  });

  it('los retrasos por tarjeta son ≤ 40 ms y el índice está acotado', () => {
    expect(CSS).toMatch(/animation-delay:\s*calc\(var\(--tb-i, 0\) \* 40ms\)/);
    const fila = readFileSync(resolve(__dirname, '../KpiTile.jsx'), 'utf8');
    expect(fila).toMatch(/Math\.min\(indice, 5\)/);
    expect(fila).toMatch(/DURACION_CONTEO_MS = 280/);
  });

  it('los @keyframes solo usan transform, opacity o stroke-dashoffset (sin propiedades de layout)', () => {
    const kf = bloques(CSS, '@keyframes');
    expect(kf.length).toBeGreaterThanOrEqual(5);
    for (const { cabecera, cuerpo } of kf) {
      for (const p of cuerpo.matchAll(/([a-z-]+)\s*:/g)) {
        if (['from', 'to'].includes(p[1])) continue;
        const nombre = cabecera;
        expect(['transform', 'opacity', 'stroke-dashoffset', 'background-position'], `${nombre} usa ${p[1]}`).toContain(p[1]);
        if (p[1] === 'background-position') expect(nombre).toMatch(/tb-brillo/);
      }
      expect(cuerpo).not.toMatch(/\b(width|height|top|left|right|bottom|margin|padding)\s*:/);
    }
  });

  it('una sola animación por elemento: ningún selector declara dos animation-name', () => {
    for (const [, , cuerpo] of [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]) {
      expect((cuerpo.match(/(^|[;\s])animation\s*:/g) || []).length).toBeLessThanOrEqual(1);
    }
  });

  it('solo el shimmer del Esqueleto está en bucle', () => {
    const inf = [...CSS.matchAll(/([^{}]+)\{[^{}]*infinite[^{}]*\}/g)].map((m) => m[1].trim());
    expect(inf).toEqual(['.tb-esq__linea']);
  });

  it('reserva el alto para evitar saltos de layout (tarjeta KPI y esqueleto)', () => {
    expect(CSS).toMatch(/\.tb-kpi\s*\{\s*min-height:\s*112px/);
    expect(CSS).toMatch(/\.tb-esq__linea--tarjeta\s*\{\s*height:\s*112px/);
  });
});
