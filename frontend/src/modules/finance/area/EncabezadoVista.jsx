import React from 'react';
import { GlosarioContextual } from '../../../components/tablero/glosario';
import { ETIQUETA_FILTRO } from './consultas';

/**
 * Cabecera común de las vistas del Área Financiera: la pregunta de gestión como titular,
 * una línea de contexto, el glosario de la vista y el aviso de filtros que la fuente no admite.
 * Props: pregunta, contexto, glosario {titulo, terminos, seccion}, noAplicables {filtro: motivo}, acciones (nodo).
 */
export default function EncabezadoVista({ pregunta, contexto, glosario, noAplicables, acciones }) {
  const avisos = Object.entries(noAplicables || {});
  return (
    <header className="fa-vista__cabecera">
      <div className="fa-vista__titular">
        <h1 className="fa-vista__pregunta">{pregunta}</h1>
        {glosario && (
          <GlosarioContextual
            titulo={glosario.titulo}
            seccion={glosario.seccion}
            terminos={glosario.terminos}
          />
        )}
        {acciones && <div className="fa-vista__acciones">{acciones}</div>}
      </div>
      {contexto && <p className="fa-vista__contexto">{contexto}</p>}
      {avisos.length > 0 && (
        <ul className="fa-aviso" aria-label="Filtros que esta vista no aplica">
          {avisos.map(([k, motivo]) => (
            <li key={k}>
              <strong>Sin filtro por {ETIQUETA_FILTRO[k] || k}.</strong> {motivo}
            </li>
          ))}
        </ul>
      )}
    </header>
  );
}
