// V1.1-F (F1-MAE-01): /admin/catalogos tiene un solo h1; MasterDataView embebido usa h2.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '../..');
const leer = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

describe('F1-MAE-01 · un solo título en Catálogos maestros', () => {
  it('CatalogosMaestros monta MasterDataView en modo embebido', () => {
    expect(leer('admin/CatalogosMaestros.jsx')).toContain('<MasterDataView embebido />');
  });
  it('en modo embebido MasterDataView no pinta PageHeader (h1) sino un h2', () => {
    const src = leer('dataops/MasterDataView.jsx');
    expect(src).toContain('function MasterDataView({ embebido = false } = {})');
    const rama = src.slice(src.indexOf('{embebido ? ('), src.indexOf(') : (', src.indexOf('{embebido ? (')));
    expect(rama).toContain('<h2');
    expect(rama).not.toContain('PageHeader');
  });
});
