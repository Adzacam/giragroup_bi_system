import React from 'react';
import { formatearNumero } from '../../../../components/tablero';

/** Embudo de dos etapas (interesados → inscritos). Ancho proporcional; los valores van también en texto. */
export default function Embudo({ nombre, etapas, conversion }) {
  const max = Math.max(1, ...etapas.map((e) => e.valor));
  return (
    <figure className="pv-embudo" aria-label={nombre}>
      <ol className="pv-embudo__lista">
        {etapas.map((e) => (
          <li key={e.nombre} className="pv-embudo__fila" aria-label={`${e.nombre}: ${formatearNumero(e.valor)}`}>
            <span className="pv-embudo__nombre">{e.nombre}</span>
            <span className="pv-embudo__pista" aria-hidden="true">
              <span className="pv-embudo__barra" style={{ width: `${Math.max(4, (e.valor / max) * 100)}%` }} />
            </span>
            <span className="pv-embudo__valor">{formatearNumero(e.valor)}</span>
          </li>
        ))}
      </ol>
      {conversion != null && (
        <figcaption className="pv-embudo__conv">
          Conversión de interesados a inscritos: <strong>{formatearNumero(conversion, { unidad: 'porcentaje' })}</strong>
        </figcaption>
      )}
    </figure>
  );
}
