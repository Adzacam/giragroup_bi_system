// V1.1-F (E2E de rutas F4.2): las vistas de las áreas financiera y académica tenían 0 h1.
// La pregunta de la vista es el titular de la página; las pestañas inactivas van con aria-hidden e inert.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '../../..');
const leer = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

describe('encabezado de vista de área', () => {
  it('la pregunta es el h1 de la página', () => {
    expect(leer('modules/finance/area/EncabezadoVista.jsx')).toContain('<h1 className="fa-vista__pregunta">{pregunta}</h1>');
  });
  it('las vistas en caché inactivas salen del árbol de accesibilidad (un solo h1 expuesto)', () => {
    const src = leer('v2/components/CachedSubTabsV2.jsx');
    expect(src).toContain('aria-hidden={!isActive}');
    expect(src).toContain("inert={!isActive ? '' : undefined}");
  });
});
