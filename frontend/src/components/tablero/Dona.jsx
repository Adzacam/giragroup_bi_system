import React from 'react';
import { CAT, formatearNumero } from './formato';
import { formatearPct } from './apilada-util';

/**
 * Dona SVG (partes de un total). items: [{ nombre, valor, color? }]; `centro` = texto central (p. ej. el total).
 * La leyenda lista el nombre completo y el porcentaje, así el color no es el único canal.
 */
export default function Dona({ nombre, items = [], centro, unidad = 'numero', decimales, className = '' }) {
  const total = items.reduce((s, i) => s + Math.max(0, Number(i.valor) || 0), 0);
  let acum = 0;
  const segs = items.map((it, i) => {
    const p = total ? (Math.max(0, it.valor) / total) * 100 : 0;
    const s = { ...it, p, off: acum, color: it.color ?? CAT[i % CAT.length] };
    acum += p;
    return s;
  });
  return (
    <figure className={`tb-dona ${className}`.trim()} aria-label={nombre}>
      <svg viewBox="0 0 42 42" role="img" aria-label={`${nombre}: ${segs.map((s) => `${s.nombre} ${formatearPct(s.p)}`).join(', ')}`}>
        <circle cx="21" cy="21" r="15.9155" className="tb-dona__fondo" />
        {segs.map((s) => (
          <circle key={s.nombre} cx="21" cy="21" r="15.9155" className="tb-dona__seg" style={{ stroke: s.color }}
            strokeDasharray={`${Math.max(0, s.p - 0.6)} ${100 - Math.max(0, s.p - 0.6)}`} strokeDashoffset={25 - s.off}>
            <title>{`${s.nombre}: ${formatearNumero(s.valor, { unidad, decimales })} (${formatearPct(s.p)})`}</title>
          </circle>
        ))}
        {centro != null && <text x="21" y="22.5" textAnchor="middle" className="tb-dona__centro">{centro}</text>}
      </svg>
      <figcaption>
        <ul className="tb-leyenda tb-leyenda--col">
          {segs.map((s) => (
            <li key={s.nombre}><span className="tb-leyenda__cuadro" style={{ background: s.color }} aria-hidden="true" />{s.nombre} · {formatearPct(s.p)}</li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
