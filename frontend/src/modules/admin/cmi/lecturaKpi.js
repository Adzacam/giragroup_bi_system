// V1.1-C4/C6: lectura en lenguaje claro de un KPI del scorecard (sin código «KPI-NN»).
// Compartido por el drilldown (C4, pestaña Resumen) y «Qué requiere atención» (C6).
import { fmtValor, fmtDelta } from './cmiFormat';

const pctFmt = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 0 });

/**
 * Brecha relativa contra la meta, con signo según el sentido:
 * negativa = peor que la meta, positiva = mejor. null si no hay valor o meta (o meta 0).
 */
export function brechaRelativa(kpi) {
  const { valor, meta, sentido } = kpi || {};
  if (valor === null || valor === undefined || meta === null || meta === undefined || Number(meta) === 0) return null;
  const r = (Number(valor) - Number(meta)) / Math.abs(Number(meta));
  return sentido === 'MIN' ? -r : r;
}

/**
 * «12 % bajo la meta» / «6,1 pp sobre el máximo de la meta» / «en la meta» / null.
 * Indicadores en porcentaje: brecha en puntos porcentuales (pp), no en % relativo (78 % contra 10 % no es «681 %»).
 * Meta 0 (p. ej. «≤ 0 pendientes»): brecha absoluta en la unidad del indicador.
 */
export function textoBrecha(kpi) {
  const { valor, meta, sentido, unidad } = kpi || {};
  if (valor === null || valor === undefined || meta === null || meta === undefined) return null;
  const menosEsMejor = sentido === 'MIN';
  const dif = Number(valor) - Number(meta);
  const peor = menosEsMejor ? dif > 0 : dif < 0; // para «menos es mejor», pasar la meta es lo malo
  const lado = peor
    ? (menosEsMejor ? 'sobre el máximo de' : 'bajo')
    : (menosEsMejor ? 'por debajo del máximo de' : 'sobre');
  if (unidad === 'PCT' || Number(meta) === 0) {
    if (Math.abs(dif) < 0.05) return 'en la meta';
    const magnitud = unidad === 'PCT' ? fmtDelta(Math.abs(dif), 'PCT').slice(1) : fmtValor(Math.abs(dif), unidad);
    return `${magnitud} ${lado} la meta`;
  }
  const pct = Math.abs(brechaRelativa(kpi) * 100);
  if (pct < 0.5) return 'en la meta';
  return `${pctFmt.format(pct)} % ${lado} la meta`;
}

/** «mejoró frente a 2025» / «empeoró frente a 2025» / «sin cambio frente a 2025» / null. */
export function textoTendencia(kpi, gestionAnterior) {
  if (!kpi || kpi.delta === null || kpi.delta === undefined) return null;
  const ref = gestionAnterior ? ` frente a ${gestionAnterior}` : ' frente a la gestión anterior';
  if (kpi.tendencia === 'MEJORA') return `mejoró${ref}`;
  if (kpi.tendencia === 'EMPEORA') return `empeoró${ref}`;
  return `sin cambio${ref}`;
}

/**
 * Frase única: «Está 12 % bajo la meta, empeoró frente a 2025.»
 * Sin dato: devuelve el motivo. Sin meta: describe valor y tendencia.
 */
export function lecturaKpi(kpi, gestionAnterior) {
  if (!kpi) return '';
  if (kpi.valor === null || kpi.valor === undefined) {
    return kpi.motivo_sin_dato || 'No hay dato consolidado para esta gestión.';
  }
  const brecha = textoBrecha(kpi);
  const tend = textoTendencia(kpi, gestionAnterior);
  const delta = fmtDelta(kpi.delta, kpi.unidad);
  if (!brecha) {
    const base = `Vale ${fmtValor(kpi.valor, kpi.unidad)} y no tiene meta definida`;
    return tend ? `${base}; ${tend}${delta ? ` (${delta})` : ''}.` : `${base}.`;
  }
  const inicio = brecha === 'en la meta' ? 'Está en la meta' : `Está ${brecha}`;
  return tend ? `${inicio}, ${tend}.` : `${inicio}.`;
}
