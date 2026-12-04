import React from 'react';
import { formatearConSigno, formatearNumero } from './formato';

/**
 * Falta / sobra respecto a cero o a la meta. items: [{ nombre, valor, meta? }].
 * Con `meta` el desvío es valor − meta; sin ella, `valor` ya es el desvío. Etiqueta con signo y palabra.
 * Props: nombre, items, unidad, decimales, textoFalta, textoSobra.
 */
export default function BarraDivergente({
  nombre, items = [], unidad = 'numero', decimales, textoFalta = 'Falta', textoSobra = 'Sobra', className = '',
}) {
  const desvios = items.map((it) => ({ ...it, desvio: it.meta != null ? Number(it.valor) - Number(it.meta) : Number(it.valor) }));
  const maximo = Math.max(1e-9, ...desvios.map((d) => Math.abs(d.desvio)));
  return (
    <figure className={`tb-div ${className}`.trim()} aria-label={nombre}>
      {nombre && <figcaption className="tb-fig-titulo">{nombre}</figcaption>}
      <ul className="tb-div__lista">
        {desvios.map((d) => {
          const pct = (Math.abs(d.desvio) / maximo) * 50;
          const neg = d.desvio < 0;
          const palabra = d.desvio === 0 ? 'En la meta' : neg ? textoFalta : textoSobra;
          const signo = formatearConSigno(d.desvio, { unidad, decimales });
          return (
            <li key={d.nombre} className="tb-div__fila" aria-label={`${d.nombre}: ${palabra} ${formatearNumero(Math.abs(d.desvio), { unidad, decimales })}`}>
              <span className="tb-div__nombre">{d.nombre}</span>
              <span className="tb-div__pista" aria-hidden="true">
                <span className="tb-div__cero" />
                <span className={`tb-div__barra ${neg ? 'tb-div__barra--neg' : 'tb-div__barra--pos'}`}
                  style={neg ? { width: `${pct}%`, right: '50%' } : { width: `${pct}%`, left: '50%' }} />
              </span>
              <span className={`tb-div__valor ${neg ? 'tb-div__valor--neg' : 'tb-div__valor--pos'}`}>{signo} <small>{palabra}</small></span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
