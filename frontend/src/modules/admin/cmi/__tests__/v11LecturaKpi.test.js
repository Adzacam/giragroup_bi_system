import { describe, it, expect } from 'vitest';
import { lecturaKpi, textoBrecha } from '../lecturaKpi';

describe('lecturaKpi (C4/C6)', () => {
  it('porcentajes: brecha en pp, no en % relativo', () => {
    expect(textoBrecha({ valor: 78.1, meta: 10, sentido: 'MIN', unidad: 'PCT' })).toBe('68,1 pp sobre el máximo de la meta');
    expect(textoBrecha({ valor: 3.9, meta: 10, sentido: 'MAX', unidad: 'PCT' })).toBe('6,1 pp bajo la meta');
  });
  it('meta 0: brecha absoluta, no «sin meta»', () => {
    const k = { valor: 973, meta: 0, sentido: 'MIN', unidad: 'CANT', delta: 435, tendencia: 'EMPEORA' };
    expect(lecturaKpi(k, 2024)).toBe('Está 973 sobre el máximo de la meta, empeoró frente a 2024.');
  });
  it('montos: % relativo', () => {
    expect(lecturaKpi({ valor: 88, meta: 100, sentido: 'MAX', unidad: 'BS', delta: -5, tendencia: 'EMPEORA' }, 2025))
      .toBe('Está 12 % bajo la meta, empeoró frente a 2025.');
  });
  it('sin meta y sin dato', () => {
    expect(lecturaKpi({ valor: 5, meta: null, unidad: 'CANT', delta: null })).toBe('Vale 5 y no tiene meta definida.');
    expect(lecturaKpi({ valor: null, motivo_sin_dato: 'Sin fuente.' })).toBe('Sin fuente.');
  });
});
