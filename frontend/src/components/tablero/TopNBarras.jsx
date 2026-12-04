import React from 'react';
import { formatearNumero } from './formato';

/** Barras horizontales ordenadas de mayor a menor (alternativa accesible al treemap). items: [{ nombre, valor }]. */
export default function TopNBarras({ nombre, items = [], n = 10, unidad = 'numero', decimales, color = 'var(--v2-seq-navy-3)', className = '' }) {
  const top = [...items].sort((a, b) => b.valor - a.valor).slice(0, n);
  const max = Math.max(1e-9, ...top.map((i) => i.valor));
  return (
    <figure className={`tb-top ${className}`.trim()} aria-label={nombre}>
      {nombre && <figcaption className="tb-fig-titulo">{nombre}</figcaption>}
      <ol className="tb-top__lista">
        {top.map((it) => (
          <li key={it.nombre} className="tb-top__fila" aria-label={`${it.nombre}: ${formatearNumero(it.valor, { unidad, decimales })}`}>
            <span className="tb-top__nombre">{it.nombre}</span>
            <span className="tb-top__pista" aria-hidden="true"><span style={{ width: `${(it.valor / max) * 100}%`, background: it.color ?? color }} /></span>
            <span className="tb-top__valor">{formatearNumero(it.valor, { unidad, decimales })}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
