import React from 'react';

/** Mini línea SVG de tendencia. No es un gráfico completo: el texto resume el recorrido. */
export default function Sparkline({ serie = [], nombre = 'indicador', ancho = 100, alto = 28 }) {
  const datos = serie.filter((v) => Number.isFinite(Number(v))).map(Number);
  if (datos.length < 2) return null;
  const min = Math.min(...datos);
  const max = Math.max(...datos);
  const rango = max - min || 1;
  const pad = 3;
  const pts = datos.map((v, i) => [
    pad + (i * (ancho - 2 * pad)) / (datos.length - 1),
    alto - pad - ((v - min) * (alto - 2 * pad)) / rango,
  ]);
  const ultimo = pts[pts.length - 1];
  return (
    <svg
      className="tb-spark"
      viewBox={`0 0 ${ancho} ${alto}`}
      role="img"
      aria-label={`Tendencia de ${nombre}: ${datos.length} periodos, de ${datos[0]} a ${datos[datos.length - 1]}`}
    >
      <polyline className="tb-spark__linea" pathLength="1" fill="none" points={pts.map((p) => p.join(',')).join(' ')} />
      <circle className="tb-spark__punto" cx={ultimo[0]} cy={ultimo[1]} r="2.5" />
    </svg>
  );
}
