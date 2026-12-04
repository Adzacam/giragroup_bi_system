import React from 'react';
import { KpiTile, Gauge, EstadoVacio } from '../../../../components/tablero';
import { lecturaKpi } from '../lecturaKpi';
import { SEMAFORO } from '../cmiFormat';
import { avanceCumplimiento, bandasGauge, maxGauge, sentidoTablero, unidadTablero } from './util';

/** Pestaña Resumen: valor, meta, variación, cumplimiento y lectura en una frase. */
export default function ResumenKpi({ kpi, gestion, gestionAnterior }) {
  const sinValor = kpi.valor === null || kpi.valor === undefined;
  if (sinValor) {
    return (
      <EstadoVacio
        titulo="Sin dato en esta gestión"
        motivo={lecturaKpi(kpi, gestionAnterior)}
        accion="Elija otra gestión en el tablero o revise la carga de la fuente."
      />
    );
  }
  const avance = avanceCumplimiento(kpi);
  const sem = SEMAFORO[kpi.semaforo] || SEMAFORO.SIN_UMBRAL;
  return (
    <div className="drill-resumen">
      <p className="drill-lectura" aria-live="polite">{lecturaKpi(kpi, gestionAnterior)}</p>
      <div className="drill-resumen__grid">
        <KpiTile
          nombre={`Valor de la gestión ${gestion ?? ''}`.trim()}
          valor={kpi.valor}
          unidad={unidadTablero(kpi.unidad)}
          anterior={kpi.valor_anterior}
          etiquetaAnterior={gestionAnterior ? `vs. ${gestionAnterior}` : 'vs. gestión anterior'}
          meta={kpi.meta}
          sentido={sentidoTablero(kpi.sentido)}
          animar={false}
        />
        {avance === null ? (
          <EstadoVacio titulo="Cumplimiento no calculable" motivo="El indicador no tiene meta definida (o la meta es 0)." />
        ) : (
          <Gauge
            nombre="Cumplimiento de la meta"
            valor={Number(avance.toFixed(1))}
            min={0}
            max={maxGauge(avance)}
            unidad="porcentaje"
            bandas={bandasGauge(kpi, maxGauge(avance))}
          />
        )}
      </div>
      <p className="drill-estado">
        <i className="cmi-dot" style={{ background: sem.color }} aria-hidden="true" /> Estado: <strong>{sem.label}</strong>
      </p>
    </div>
  );
}
