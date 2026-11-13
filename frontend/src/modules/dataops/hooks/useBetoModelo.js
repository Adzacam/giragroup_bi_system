import { useCallback, useEffect, useRef, useState } from 'react';
import { dataopsApi } from '../../../api/dataopsApi';

export const SONDEO_CON_TAREA_MS = 3000;
export const SONDEO_SIN_TAREA_MS = 60000;

// 3 s mientras hay un entrenamiento en curso; 60 s en reposo.
export function intervaloSondeo(estado) {
  return estado?.entrenamiento ? SONDEO_CON_TAREA_MS : SONDEO_SIN_TAREA_MS;
}

export function mensajeError(e, porDefecto) {
  const d = e?.response?.data?.detail;
  if (typeof d === 'string' && d) return d;
  if (d && typeof d.detalle === 'string') return d.detalle;
  return porDefecto;
}

/** Estado vivo del modelo BETO reentrenable. Solo consulta con la ventana abierta. */
export default function useBetoModelo(abierto) {
  const [estado, setEstado] = useState(null);
  const [versiones, setVersiones] = useState(null);
  const [metricas, setMetricas] = useState(null);
  const [error, setError] = useState(null);
  const [accion, setAccion] = useState({ tipo: null, version: null, error: null });
  const versionMetricas = useRef(null);
  const vivo = useRef(false);

  const refrescar = useCallback(async () => {
    try {
      const [est, ver] = await Promise.all([dataopsApi.getBetoModeloEstado(), dataopsApi.getBetoModeloVersiones()]);
      if (!vivo.current) return null;
      setEstado(est);
      setVersiones(ver?.versiones || []);
      setError(null);
      const activa = est?.activa?.version || null;
      if (activa && activa !== versionMetricas.current) {
        versionMetricas.current = activa;
        try {
          const m = await dataopsApi.getBetoModeloMetricas(activa);
          if (vivo.current) setMetricas(m);
        } catch {
          versionMetricas.current = null;
          if (vivo.current) setMetricas(null);
        }
      }
      return est;
    } catch (e) {
      if (vivo.current) setError(mensajeError(e, 'No se pudo consultar el estado del modelo.'));
      return null;
    }
  }, []);

  useEffect(() => {
    if (!abierto) return undefined;
    vivo.current = true;
    let temporizador = null;
    const ciclo = async () => {
      const est = await refrescar();
      if (!vivo.current) return;
      temporizador = setTimeout(ciclo, intervaloSondeo(est));
    };
    ciclo();
    return () => { vivo.current = false; if (temporizador) clearTimeout(temporizador); };
  }, [abierto, refrescar]);

  const ejecutar = useCallback(async (tipo, version, fn) => {
    setAccion({ tipo, version, error: null });
    try {
      await fn();
      versionMetricas.current = null; // la activa puede cambiar: se vuelven a pedir las métricas
      await refrescar();
      if (vivo.current) setAccion({ tipo: null, version: null, error: null });
    } catch (e) {
      if (vivo.current) setAccion({ tipo: null, version, error: mensajeError(e, 'No se pudo completar la acción.') });
      await refrescar();
    }
  }, [refrescar]);

  const entrenar = useCallback(() => ejecutar('entrenar', null, () => dataopsApi.entrenarBetoModelo()), [ejecutar]);
  const cancelar = useCallback((idTarea) => ejecutar('cancelar', null, () => dataopsApi.cancelarEntrenamientoBeto(idTarea)), [ejecutar]);
  const activar = useCallback((version) => ejecutar('activar', version, () => dataopsApi.activarBetoModelo(version)), [ejecutar]);

  return { estado, versiones, metricas, error, accion, entrenar, cancelar, activar, refrescar };
}
