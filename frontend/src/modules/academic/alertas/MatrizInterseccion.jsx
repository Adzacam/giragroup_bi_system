import React from 'react';
import { formatearNumero } from '../../../components/tablero';

/** Matriz de intersección de riesgos: pulsar una fila filtra la tabla por esa combinación (`regla_filtro`). */
export default function MatrizInterseccion({ matriz = [], reglaFiltro, onAlternar }) {
  return (
    <section className="fa-bloque" aria-label="Matriz de intersección de riesgos">
      <div className="fa-bloque__titulo"><h3>Matriz de intersección de riesgos</h3></div>
      <p className="fa-nota">Co-ocurrencia determinística de reglas. Pulsa una fila para aislar esos casos.</p>
      <div className="al-matriz">
        {matriz.map((m) => {
          const activa = reglaFiltro === m.codigo;
          return (
            <button key={m.codigo} type="button" className={`al-matriz__fila${activa ? ' is-activa' : ''}`} aria-pressed={activa} onClick={() => onAlternar(m.codigo)}>
              <span className="al-matriz__etiqueta">{m.etiqueta}</span>
              <span className={`al-matriz__casos${m.total_alumnos > 0 ? ' al-matriz__casos--hay' : ''}`}>{formatearNumero(Number(m.total_alumnos || 0))} casos</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
