import React from 'react';
import { TONO_VAR, formatearNumero } from './formato';

/**
 * Gauge semicircular SVG con bandas rojo/ámbar/verde y valor en texto.
 * bandas: [{ hasta, tono: 'bad'|'warn'|'ok', texto }] ordenadas; por defecto 0–60 rojo, 60–85 ámbar, 85–100 verde.
 */
const BANDAS = [
  { hasta: 60, tono: 'bad', texto: 'Crítico' },
  { hasta: 85, tono: 'warn', texto: 'En observación' },
  { hasta: 100, tono: 'ok', texto: 'Cumple' },
];
const CX = 100; const CY = 100; const R = 80;
const punto = (frac, r = R) => [CX - r * Math.cos(Math.PI * frac), CY - r * Math.sin(Math.PI * frac)];
const arco = (f0, f1) => {
  const [x0, y0] = punto(f0); const [x1, y1] = punto(f1);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${R} ${R} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};

export default function Gauge({ nombre, valor, min = 0, max = 100, unidad = 'porcentaje', decimales, bandas = BANDAS, className = '' }) {
  const frac = (v) => Math.max(0, Math.min(1, (v - min) / (max - min)));
  let desde = min;
  const trazos = bandas.map((b) => { const t = { ...b, f0: frac(desde), f1: frac(b.hasta) }; desde = b.hasta; return t; });
  const banda = valor == null ? null : (bandas.find((b) => valor <= b.hasta) ?? bandas[bandas.length - 1]);
  const texto = formatearNumero(valor, { unidad, decimales });
  const [ax, ay] = valor == null ? [CX, CY] : punto(frac(valor), R - 14);
  return (
    <figure className={`tb-gauge ${className}`.trim()} aria-label={`${nombre}: ${texto}${banda ? `, ${banda.texto}` : ''}`}>
      <svg viewBox="0 0 200 118" role="img" aria-label={`Medidor de ${nombre}`}>
        {trazos.map((t) => <path key={t.hasta} d={arco(t.f0, t.f1)} className="tb-gauge__banda" style={{ stroke: TONO_VAR[t.tono] }} />)}
        {valor != null && <line x1={CX} y1={CY} x2={ax} y2={ay} className="tb-gauge__aguja" />}
        <circle cx={CX} cy={CY} r="5" className="tb-gauge__eje" />
      </svg>
      <figcaption className="tb-gauge__texto">
        <span className="tb-gauge__nombre">{nombre}</span>
        <strong className="tb-gauge__valor">{texto}</strong>
        {banda && <span className={`tb-gauge__estado tb-gauge__estado--${banda.tono}`}>{banda.texto}</span>}
      </figcaption>
    </figure>
  );
}
