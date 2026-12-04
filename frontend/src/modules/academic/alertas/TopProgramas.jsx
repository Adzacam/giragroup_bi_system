import React from 'react';
import { formatearNumero } from '../../../components/tablero';

/** Programas con más alumnos en alerta; pulsar uno filtra por ese programa. */
export default function TopProgramas({ programas = [], programaActivo, onAlternar }) {
  const maximo = Math.max(1, programas[0]?.total_afectados || 1);
  return (
    <section className="fa-bloque" aria-label="Programas con mayor riesgo">
      <div className="fa-bloque__titulo"><h3>Programas con mayor riesgo</h3></div>
      {programas.length === 0 ? (
        <p className="fa-nota">Sin programas afectados bajo los filtros actuales.</p>
      ) : (
        <ol className="al-top">
          {programas.map((tp, i) => (
            <li key={tp.programa}>
              <button type="button" className={`al-top__fila${programaActivo === tp.programa ? ' is-activa' : ''}`} aria-pressed={programaActivo === tp.programa} onClick={() => onAlternar(tp.programa)} title={`Filtrar por ${tp.programa}`}>
                <span className="al-top__nombre">{i + 1}. {tp.codigo_programa}: {tp.programa}</span>
                <span className="al-top__valor">{formatearNumero(Number(tp.total_afectados || 0))} afectados</span>
                <span className="al-top__pista" aria-hidden="true">
                  <span className="al-top__barra" style={{ width: `${Math.min(100, Math.round((tp.total_afectados / maximo) * 100))}%` }} />
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
