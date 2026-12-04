import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import cmiApi from '../../../api/cmiApi';
import { PanelLateral, Esqueleto } from '../../../components/tablero';
import TabsDrill from './drill/TabsDrill';
import ResumenKpi from './drill/ResumenKpi';
import EvolucionKpi from './drill/EvolucionKpi';
import DesgloseKpi from './drill/DesgloseKpi';
import FichaKpi from './drill/FichaKpi';
import { resolverKpi } from './drill/util';
import './drill/drill.css';

const PESTANAS = [
  { id: 'resumen', etiqueta: 'Resumen' },
  { id: 'evolucion', etiqueta: 'Evolución' },
  { id: 'desglose', etiqueta: 'Desglose' },
  { id: 'ficha', etiqueta: 'Ficha' },
];

/**
 * Si hay una fila elegida en el Desglose, Esc la limpia en vez de cerrar el panel.
 * Vive dentro del panel: su efecto corre antes que el de PanelLateral y, en la misma fase de captura,
 * stopImmediatePropagation evita que éste reciba la tecla.
 */
function EscLimpiaSeleccion({ activa, onLimpiar }) {
  const ref = useRef({ activa, onLimpiar });
  ref.current = { activa, onLimpiar };
  useEffect(() => {
    const alTecla = (e) => {
      if (e.key === 'Escape' && ref.current.activa) {
        e.stopImmediatePropagation();
        e.preventDefault();
        ref.current.onLimpiar();
      }
    };
    document.addEventListener('keydown', alTecla, true);
    return () => document.removeEventListener('keydown', alTecla, true);
  }, []);
  return null;
}

/**
 * Drilldown de un KPI en PanelLateral (V1.1-C4).
 * Props: codigo (obligatorio), onClose, gestion (opcional, número), kpi (opcional, objeto del scorecard).
 * Solo con `codigo` reconstruye valor/meta/Δ desde el historial (última gestión con dato).
 */
export default function CmiDetalleKpi({ codigo, onClose, gestion, kpi: kpiProp }) {
  const [pestana, setPestana] = useState('resumen');
  const [seleccion, setSeleccion] = useState(null);
  const h = useQuery({
    queryKey: ['cmi', 'historial', codigo],
    queryFn: () => cmiApi.getHistorialKpi(codigo),
    staleTime: 60_000,
  });
  const serie = h.data?.serie || [];
  const { kpi, gestion: g, gestionAnterior } = resolverKpi({
    kpi: kpiProp, historial: h.data, gestion: gestion != null ? Number(gestion) : null,
  });
  const nombre = kpi?.nombre || kpiProp?.nombre || 'Detalle del indicador';
  const listo = Boolean(kpiProp || h.data);

  let cuerpo;
  if (!listo && h.isError) {
    cuerpo = (
      <div className="drill-error" role="alert">
        <p>No se pudo cargar el detalle de este indicador.</p>
        <button type="button" className="tb-btn" onClick={() => h.refetch()}>Reintentar</button>
      </div>
    );
  } else if (!listo) {
    cuerpo = <Esqueleto nombre="detalle del indicador" lineas={5} />;
  } else {
    cuerpo = (
      <TabsDrill
        pestanas={PESTANAS}
        activa={pestana}
        onCambiar={setPestana}
        renderPanel={(id) => {
          if (id === 'resumen') return <ResumenKpi kpi={kpi} gestion={g} gestionAnterior={gestionAnterior} />;
          if (id === 'evolucion') {
            if (h.isLoading) return <Esqueleto nombre="evolución" lineas={4} />;
            if (h.isError) {
              return (
                <div className="drill-error" role="alert">
                  <p>No se pudo cargar la evolución de este indicador.</p>
                  <button type="button" className="tb-btn" onClick={() => h.refetch()}>Reintentar</button>
                </div>
              );
            }
            return <EvolucionKpi kpi={kpi} serie={serie} />;
          }
          if (id === 'desglose') {
            return <DesgloseKpi codigo={codigo} gestion={g} kpi={kpi} seleccion={seleccion} onSeleccion={setSeleccion} />;
          }
          return <FichaKpi kpi={kpi} codigo={codigo} />;
        }}
      />
    );
  }

  return (
    <PanelLateral abierto onCerrar={onClose} titulo={nombre} className="drill-panel">
      <EscLimpiaSeleccion activa={pestana === 'desglose' && Boolean(seleccion)} onLimpiar={() => setSeleccion(null)} />
      {cuerpo}
    </PanelLateral>
  );
}
