import { describe, it, expect } from 'vitest';
import { avanceCumplimiento, bandasGauge, maxGauge, resolverKpi, conAlfa } from '../drill/util';

describe('drill/util (C4)', () => {
  it('avance: MAX valor/meta, MIN meta/valor', () => {
    expect(avanceCumplimiento({ valor: 80, meta: 100, sentido: 'MAX' })).toBe(80);
    expect(avanceCumplimiento({ valor: 20, meta: 10, sentido: 'MIN' })).toBe(50);
    expect(avanceCumplimiento({ valor: 5, meta: null, sentido: 'MAX' })).toBeNull();
    expect(avanceCumplimiento({ valor: 5, meta: 0, sentido: 'MAX' })).toBeNull();
  });
  it('bandas del gauge salen de los umbrales o quedan indefinidas', () => {
    const b = bandasGauge({ meta: 100, sentido: 'MAX', umbral_verde: 90, umbral_ambar: 70 });
    expect(b.map((x) => x.hasta)).toEqual([70, 90, 100]);
    expect(bandasGauge({ meta: 100, sentido: 'MAX', umbral_verde: null, umbral_ambar: 70 })).toBeUndefined();
  });
  it('umbral verde = meta: la banda verde tiene ancho en una escala > 100 % (KPI-08: 85,66 vs. meta 85)', () => {
    const kpi = { meta: 85, sentido: 'MAX', umbral_verde: 85, umbral_ambar: 75 };
    const max = maxGauge(avanceCumplimiento({ valor: 85.66, ...kpi }));
    expect(max).toBe(120);
    const b = bandasGauge(kpi, max);
    expect(b[1].hasta).toBe(100);
    expect(b[2]).toMatchObject({ hasta: 120, tono: 'ok' });
    expect(maxGauge(157.5)).toBe(160);
    expect(maxGauge(400)).toBe(200);
  });
  it('resolverKpi reconstruye valor y delta desde el historial', () => {
    const r = resolverKpi({ historial: { sentido: 'MIN', nombre: 'X', serie: [{ gestion: 2024, valor: 10 }, { gestion: 2025, valor: 8, meta: 9 }] } });
    expect(r.gestion).toBe(2025);
    expect(r.gestionAnterior).toBe(2024);
    expect(r.kpi.delta).toBe(-2);
    expect(r.kpi.tendencia).toBe('MEJORA');
  });
  it('conAlfa convierte hex y rgb', () => {
    expect(conAlfa('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(conAlfa('rgb(1, 2, 3)', 0.1)).toBe('rgba(1, 2, 3, 0.1)');
    expect(conAlfa('currentcolor', 0.1)).toBe('transparent');
  });
});
