import { describe, it, expect } from 'vitest';
import { plural } from '../plural';

describe('plural', () => {
  it('usa singular solo con 1', () => {
    expect(plural(1, 'archivo', 'archivos')).toBe('archivo');
  });
  it('usa plural con 0 y con más de 1', () => {
    expect(plural(0, 'archivo', 'archivos')).toBe('archivos');
    expect(plural(2, 'archivo', 'archivos')).toBe('archivos');
    expect(plural(13, 'archivo', 'archivos')).toBe('archivos');
  });
  it('acepta cadenas numéricas y trata valores no numéricos como 0', () => {
    expect(plural('1', 'lote', 'lotes')).toBe('lote');
    expect(plural(undefined, 'lote', 'lotes')).toBe('lotes');
    expect(plural(null, 'lote', 'lotes')).toBe('lotes');
  });
});
