import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useInRouterContext } from 'react-router-dom';
import cmiApi from '../../../../api/cmiApi';
import useFiltrosUrl from '../../../../hooks/useFiltrosUrl';
import { TablaDensa, EstadoVacio, Esqueleto, formatearNumero } from '../../../../components/tablero';
import { etiquetaDim, unidadTablero } from './util';

const DEFAULTS_URL = { dim: '' };

/** Selecciona dónde vive la dimensión: en la URL (?dim=) si hay router, o en estado local (pruebas / sin router). */
function DesgloseConUrl(props) {
  const { filtros, setFiltro } = useFiltrosUrl(DEFAULTS_URL);
  return <DesgloseVista {...props} dim={filtros.dim || ''} onDim={(d) => setFiltro('dim', d)} />;
}
function DesgloseLocal(props) {
  const [dim, setDim] = useState('');
  return <DesgloseVista {...props} dim={dim} onDim={setDim} />;
}

export default function DesgloseKpi(props) {
  const enRouter = useInRouterContext();
  return enRouter ? <DesgloseConUrl {...props} /> : <DesgloseLocal {...props} />;
}

/**
 * Pestaña Desglose. Props: codigo, gestion, kpi, seleccion, onSeleccion(etiqueta|null).
 * La fila elegida vive en el padre para que Esc la limpie antes de cerrar el panel.
 */
function DesgloseVista({ codigo, gestion, kpi, dim, onDim, seleccion, onSeleccion }) {
  const dimsKpi = kpi.dimensiones_desglose || [];
  const dimValida = dim && (dimsKpi.length === 0 || dimsKpi.includes(dim)) ? dim : '';
  const q = useQuery({
    queryKey: ['cmi', 'desglose', codigo, dimValida, gestion],
    queryFn: () => cmiApi.getDesgloseKpi(codigo, { dim: dimValida || undefined, gestion }),
    enabled: Boolean(codigo) && gestion != null,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const d = q.data;
  const dimActual = d?.dimension || dimValida;
  const dimensiones = (d?.dimensiones?.length ? d.dimensiones : dimsKpi);

  // Cambiar de dimensión o de gestión invalida la fila elegida.
  useEffect(() => { onSeleccion(null); }, [dimActual, gestion]); // eslint-disable-line react-hooks/exhaustive-deps

  const unidad = unidadTablero(kpi.unidad);
  const filas = useMemo(() => (d?.filas || []).map((f, i) => ({ ...f, id: `${i}-${f.etiqueta}` })), [d]);
  const visibles = seleccion ? filas.filter((f) => f.etiqueta === seleccion) : filas;

  if (q.isLoading) return <Esqueleto nombre="desglose" lineas={5} />;
  if (q.isError) {
    return (
      <div className="drill-error" role="alert">
        <p>No se pudo cargar el desglose de este indicador.</p>
        <button type="button" className="tb-btn" onClick={() => q.refetch()}>Reintentar</button>
      </div>
    );
  }
  if (!d) return null;
  if (d.motivo || !dimensiones.length || !filas.length) {
    return (
      <EstadoVacio
        titulo="Este indicador no tiene desglose"
        motivo={d.motivo || 'No hay filas para repartir el valor en esta gestión.'}
        accion="Revise el resumen y la evolución del indicador."
      />
    );
  }

  const aditivo = d.aditivo !== false;
  const columnas = [
    {
      id: 'etiqueta', titulo: etiquetaDim(dimActual), tipo: 'texto',
      render: (f) => (
        <button type="button" className="drill-fila-btn" aria-pressed={seleccion === f.etiqueta}
          title="Filtrar la tabla a esta fila" onClick={() => onSeleccion(seleccion === f.etiqueta ? null : f.etiqueta)}>
          {f.etiqueta}
        </button>
      ),
    },
    { id: 'valor', titulo: 'Valor', tipo: 'numero', unidad, barra: true, decimales: unidad === 'moneda' ? 0 : undefined },
    ...(aditivo ? [] : [{ id: 'n', titulo: d.peso ? `Peso (${d.peso})` : 'Peso (n)', tipo: 'numero', decimales: 0 }]),
    { id: 'aporte_pct', titulo: 'Aporte %', tipo: 'numero', unidad: 'porcentaje' },
  ];

  return (
    <div className="drill-desglose">
      <div className="drill-desglose__barra">
        <label className="drill-campo">
          <span>Desglosar por</span>
          <select value={dimActual} onChange={(e) => onDim(e.target.value)}>
            {dimensiones.map((x) => <option key={x} value={x}>{etiquetaDim(x)}</option>)}
          </select>
        </label>
        {seleccion && (
          <span className="drill-chip">
            <span>Fila: {seleccion}</span>
            <button type="button" className="drill-chip__x" aria-label={`Quitar filtro ${seleccion}`} onClick={() => onSeleccion(null)}>×</button>
            <button type="button" className="tb-btn" onClick={() => onSeleccion(null)}>Limpiar</button>
          </span>
        )}
      </div>

      {d.reconcilia === false && (
        <div className="drill-aviso" role="alert">
          <strong>El desglose no reconcilia con el valor del indicador.</strong>{' '}
          Las filas recalculan {formatearNumero(d.total_recalculado, { unidad, decimales: 2 })} y el indicador marca{' '}
          {formatearNumero(d.total, { unidad, decimales: 2 })}. Úselo como orientación, no como cifra oficial.
        </div>
      )}
      {d.cobertura_pct != null && d.cobertura_pct < 100 && (
        <p className="drill-nota">El desglose cubre el {formatearNumero(d.cobertura_pct, { decimales: 1 })} % del indicador.</p>
      )}
      {d.nota && <p className="drill-nota">{d.nota}</p>}
      {!aditivo && (
        <p className="drill-nota">
          Es una tasa: los porcentajes no se suman. Cada fila se pondera por su peso ({d.peso || 'n'}).
        </p>
      )}

      <TablaDensa
        nombre={`Desglose por ${etiquetaDim(dimActual).toLowerCase()}`}
        columnas={columnas}
        filas={visibles}
        idFila={(f) => f.id}
        tamPagina={10}
        ordenInicial={dimActual === 'mes' ? null : { id: 'valor', dir: 'desc' }}
        nombreArchivo={`desglose_${dimActual}`}
      />
      <p className="drill-total">
        {aditivo ? 'Total del indicador' : 'Valor del indicador'}: <strong>{formatearNumero(d.total, { unidad, decimales: 2 })}</strong>
        {d.total_recalculado != null && d.reconcilia !== false && ' · reconcilia con las filas'}
      </p>
    </div>
  );
}
