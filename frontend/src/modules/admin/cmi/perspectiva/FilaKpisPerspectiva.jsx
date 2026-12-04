import React from 'react';
import { KpiTile } from '../../../../components/tablero';
import { SEMAFORO } from '../cmiFormat';
import { unidadTile, sentidoTile } from './util';

/**
 * V1.1-C5: una KpiTile por KPI (nombre, nunca código). Cada tile abre el detalle del KPI con clic, Enter o Espacio.
 * El estado de semáforo se dice con texto además del color.
 */
export default function FilaKpisPerspectiva({ kpis, onAbrirKpi }) {
  return (
    <ul className="pv-tiles" aria-label="Indicadores de la perspectiva">
      {kpis.map((k, i) => {
        const estado = k.valor === null ? 'Sin dato' : (SEMAFORO[k.semaforo]?.label || 'Informativo');
        const abrir = () => onAbrirKpi?.(k.codigo);
        return (
          <li key={k.codigo} className="pv-tile">
            <div
              role="button"
              tabIndex={0}
              className="pv-tile__abrir"
              aria-label={`Abrir el detalle de ${k.nombre}. Estado: ${estado}`}
              onClick={abrir}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); }
              }}
            >
              <KpiTile
                nombre={k.nombre}
                valor={k.valor}
                unidad={unidadTile(k.unidad)}
                anterior={k.valor_anterior}
                etiquetaAnterior="vs. gestión anterior"
                meta={k.meta}
                sentido={sentidoTile(k.sentido)}
                indice={i}
              />
              <p className={`pv-tile__estado pv-tile__estado--${(k.valor === null ? 'sin' : k.semaforo || 'sin').toLowerCase()}`}>
                <span aria-hidden="true" className="pv-tile__punto" />
                {estado}
                {k.valor === null && k.motivo_sin_dato ? ` · ${k.motivo_sin_dato}` : ''}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
