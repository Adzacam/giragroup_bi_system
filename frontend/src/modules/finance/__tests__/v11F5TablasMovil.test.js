// V1.1-F5: a 375 px las tablas desplazan dentro de su contenedor en vez de partir palabras y cifras
// (capturas F2_despues: «Febrer/o», «Bs 1.085.9/60», programas letra a letra) y el filtro no desborda la página.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '../../..');
const leer = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

describe('tablas y filtros en móvil', () => {
  const css = leer('components/tablero/tablero.css');
  it('las celdas no parten palabras en cualquier punto y las cifras no se cortan', () => {
    expect(css).toMatch(/\.tb-tabla th, \.tb-tabla td \{[^}]*overflow-wrap: break-word;/);
    expect(css).not.toMatch(/\.tb-tabla th, \.tb-tabla td \{[^}]*overflow-wrap: anywhere/);
    expect(css).toMatch(/\.tb-tabla \.tb-num \{[^}]*white-space: nowrap;/);
  });
  it('el selector de filtro no excede el ancho de su contenedor', () => {
    expect(css).toMatch(/\.tb-select, \.tb-input \{[^}]*max-width: 100%;/);
    expect(css).toMatch(/\.tb-campo \{[^}]*min-width: 0;/);
  });
  it('los botones de fila de las vistas académicas tienen ancho mínimo legible', () => {
    for (const f of ['modules/academic/inscritos/inscritos.css', 'modules/academic/catalogo/catalogo.css', 'modules/academic/docentes/docentes.css']) {
      const s = leer(f);
      expect(s).toContain('min-width: 16ch;');
    }
  });
});
