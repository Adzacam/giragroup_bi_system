import React from 'react';
import { formatearNumero } from '../../../components/tablero';
import { REGLAS } from './reglas';

/** Una tarjeta por regla; pulsarla filtra la tabla nominal con `regla_filtro` (otra pulsación la quita). */
export default function TarjetasReglas({ tarjetas = {}, reglaFiltro, onAlternar }) {
  return (
    <section className="fa-bloque" aria-label="Reglas determinísticas">
      <div className="fa-bloque__titulo"><h3>Reglas determinísticas</h3></div>
      <p className="fa-nota">Pulsa una tarjeta para filtrar la tabla nominal por esa regla.</p>
      <div className="al-tarjetas">
        {REGLAS.map((r) => {
          const t = tarjetas[r.clave] || {};
          const activa = reglaFiltro === t.codigo;
          return (
            <button
              key={r.clave}
              type="button"
              className={`al-tarjeta al-tarjeta--${r.tono}${activa ? ' is-activa' : ''}`}
              aria-pressed={activa}
              onClick={() => onAlternar(t.codigo)}
            >
              <span className="al-tarjeta__cab">
                <span className="al-tarjeta__etiqueta">{r.severidad} · {r.nombre}</span>
                {activa && <span className="al-tarjeta__activa">Filtro activo</span>}
              </span>
              <span className="al-tarjeta__regla">{t.regla_texto}</span>
              <span className="al-tarjeta__valor">
                <strong>{formatearNumero(Number(t.total_alumnos || 0))}</strong> alumnos
              </span>
              <span className="al-tarjeta__sub">{t.subtitulo_secundario}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
