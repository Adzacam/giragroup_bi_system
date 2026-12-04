import React from 'react';
import { KpiTile } from '../../../../components/tablero';
import { bandaMape } from './bandaPrecision';
import './prediccion-v11.css';

/**
 * Tile de precisión del pronóstico: KpiTile + etiqueta de banda (texto + símbolo + tono, no solo color).
 * Props: mape (%), rmse, unidadRmse (texto), motivo (explica por qué no hay banda), nombre.
 */
export default function PrecisionTile({ mape, rmse, unidadRmse = '', motivo, nombre = 'Error del modelo (MAPE)' }) {
  const banda = bandaMape(mape);
  const hayMape = mape !== null && mape !== undefined;
  return (
    <div className="pv11-precision">
      {hayMape ? (
        <KpiTile nombre={nombre} valor={Number(mape)} unidad="porcentaje" decimales={2} animar={false} />
      ) : (
        <KpiTile
          nombre={rmse != null ? 'Error del modelo (RMSE)' : 'Precisión del modelo'}
          valor={rmse != null ? Number(rmse) : null}
          unidad={rmse != null ? 'moneda' : 'numero'}
          decimales={0}
          animar={false}
        />
      )}
      <p className={`pv11-banda pv11-banda--${banda.tono}`} data-banda={banda.clave}>
        <span aria-hidden="true">{banda.glifo}</span> {banda.texto}
      </p>
      {hayMape && rmse != null && (
        <p className="pv11-banda-nota">RMSE: {rmse}{unidadRmse ? ` ${unidadRmse}` : ''}</p>
      )}
      {motivo && <p className="pv11-banda-nota">{motivo}</p>}
    </div>
  );
}
