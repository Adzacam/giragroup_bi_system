import React from 'react';

/** Motivo por el que no hay datos y qué hacer; nunca se rellena con ejemplos. */
export default function EstadoVacio({ titulo = 'Sin datos para mostrar', motivo, accion, children, className = '' }) {
  return (
    <div className={`tb-vacio ${className}`.trim()} role="status">
      <span className="tb-vacio__marca" aria-hidden="true">∅</span>
      <p className="tb-vacio__titulo">{titulo}</p>
      {motivo && <p className="tb-vacio__motivo"><strong>Motivo: </strong>{motivo}</p>}
      {accion && <p className="tb-vacio__accion"><strong>Qué hacer: </strong>{accion}</p>}
      {children}
    </div>
  );
}
