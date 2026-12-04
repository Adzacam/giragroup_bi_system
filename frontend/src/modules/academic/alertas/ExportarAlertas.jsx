import React, { useState } from 'react';
import { reportesApi } from '../../../api/reportesApi';
import { sileoToast } from '../../../services/sileoToast';
import { TODOS } from './reglas';
import { descargarCsv } from './csvAlertas';

/** Menú de exportación oficial (Excel y PDF por el servicio de reportes). */
export function MenuExportar({ filtros }) {
  const [exportando, setExportando] = useState(false);
  const [abierto, setAbierto] = useState(false);

  const exportar = async (formato) => {
    try {
      setExportando(true);
      setAbierto(false);
      sileoToast.info(`Generando exportación de alertas en formato ${formato.toUpperCase()}...`);
      await reportesApi.exportarReporte({
        tipo: 'alertas',
        formato,
        gestion: filtros.periodo !== TODOS ? filtros.periodo : '',
        programa: filtros.programa !== TODOS ? filtros.programa : '',
      });
      sileoToast.success(`Reporte de alertas (${formato.toUpperCase()}) descargado con éxito.`);
    } catch (err) {
      console.error('Error al exportar alertas:', err);
      sileoToast.error('Error al exportar alertas institucionales.');
    } finally {
      setExportando(false);
    }
  };

  return (
    <div className="al-menu">
      <button type="button" className="tb-btn" onClick={() => setAbierto(!abierto)} disabled={exportando} aria-expanded={abierto}>
        {exportando ? 'Exportando...' : 'Exportar alertas'}
      </button>
      {abierto && (
        <div className="al-menu__lista">
          <button type="button" className="tb-btn al-menu__item" onClick={() => exportar('xlsx')}>Descargar Excel (.xlsx)</button>
          <button type="button" className="tb-btn al-menu__item" onClick={() => exportar('pdf')}>Descargar PDF (.pdf)</button>
        </div>
      )}
    </div>
  );
}

/** CSV del listado filtrado (cédula enmascarada). */
export function BotonCsv({ filtros, visibles, total }) {
  return (
    <button type="button" className="tb-btn" onClick={() => descargarCsv({ filtros, visibles, total })} disabled={visibles.length === 0}>
      Exportar CSV
    </button>
  );
}
