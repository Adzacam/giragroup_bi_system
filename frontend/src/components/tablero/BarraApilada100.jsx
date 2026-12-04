import React from 'react';
import { NAVY, formatearPct } from './apilada-util';

/**
 * Barra apilada al 100 % por fila (p. ej. tramos de antigüedad). Cada fila se normaliza a su propio total
 * (partes de un mismo conjunto, no tasas). items: [{ nombre, tramos: [{ nombre, valor }] }].
 */
export default function BarraApilada100({ nombre, items = [], className = '' }) {
  const leyenda = [];
  items.forEach((it) => it.tramos.forEach((t) => { if (!leyenda.includes(t.nombre)) leyenda.push(t.nombre); }));
  const color = (n) => NAVY[leyenda.indexOf(n) % NAVY.length];
  return (
    <figure className={`tb-ap ${className}`.trim()} aria-label={nombre}>
      {nombre && <figcaption className="tb-fig-titulo">{nombre}</figcaption>}
      <ul className="tb-ap__lista">
        {items.map((it) => {
          const total = it.tramos.reduce((s, t) => s + Math.max(0, Number(t.valor) || 0), 0);
          const resumen = it.tramos.map((t) => `${t.nombre} ${formatearPct(total ? (t.valor / total) * 100 : 0)}`).join(', ');
          return (
            <li key={it.nombre} className="tb-ap__fila">
              <span className="tb-ap__nombre">{it.nombre}</span>
              <span className="tb-ap__pista" role="img" aria-label={`${it.nombre}: ${resumen}`}>
                {it.tramos.map((t) => {
                  const p = total ? (Math.max(0, t.valor) / total) * 100 : 0;
                  return (
                    <span key={t.nombre} className="tb-ap__seg" style={{ width: `${p}%`, background: color(t.nombre) }} title={`${t.nombre}: ${formatearPct(p)}`}>
                      {p >= 12 && <span className="tb-ap__pct">{formatearPct(p, 0)}</span>}
                    </span>
                  );
                })}
              </span>
            </li>
          );
        })}
      </ul>
      <ul className="tb-leyenda" aria-label="Tramos">
        {leyenda.map((n) => (
          <li key={n}><span className="tb-leyenda__cuadro" style={{ background: color(n) }} aria-hidden="true" />{n}</li>
        ))}
      </ul>
    </figure>
  );
}
