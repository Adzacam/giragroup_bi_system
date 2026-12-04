import React from 'react';
import { UNIDAD } from '../cmiFormat';

const NOMBRE_UNIDAD = { PCT: 'Porcentaje (%)', BS: 'Bolivianos (Bs)', CANT: 'Cantidad de estudiantes', PTS: 'Puntos' };

/** Pestaña Ficha: definición metodológica. Es el ÚNICO lugar donde se muestra el código (D-M1). */
export default function FichaKpi({ kpi, codigo }) {
  const fila = (t, v) => (v === null || v === undefined || v === '' ? null : (
    <div className="drill-ficha__fila"><dt>{t}</dt><dd>{v}</dd></div>
  ));
  const corte = kpi.corte_mes_cerrado
    ? `Calculado hasta ${kpi.ultimo_mes_cerrado || 'el último mes cerrado'} (último mes cerrado de la fuente).`
    : 'Calculado sobre la gestión completa.';
  return (
    <dl className="drill-ficha">
      {fila('Definición', kpi.descripcion)}
      {fila('Fórmula', kpi.formula)}
      {fila('Fuente', kpi.fuente)}
      {fila('Sentido óptimo', kpi.sentido === 'MIN' ? 'Menor es mejor (≤ meta)' : 'Mayor es mejor (≥ meta)')}
      {fila('Unidad', NOMBRE_UNIDAD[kpi.unidad] || UNIDAD[kpi.unidad] || kpi.unidad)}
      {fila('Corte de mes', corte)}
      {fila('Identificador', codigo)}
    </dl>
  );
}
