import { useCallback, useEffect, useState } from 'react';
import {
  desbloquear,
  getSilenciado,
  getVolumen,
  reproducir,
  setSilenciado,
  setVolumen,
} from '../services/sonidos';

// Aviso entre controles (barra superior y Ajustes) para que ambos muestren lo mismo.
const EVENTO_CAMBIO = 'gira:sonido-cambio';

const leer = () => ({ silenciado: getSilenciado(), volumen: getVolumen() });

const avisarCambio = () => {
  try {
    window.dispatchEvent(new Event(EVENTO_CAMBIO));
  } catch {
    /* sin window: nada que sincronizar */
  }
};

/** Preferencias de sonido (silencio y volumen 0..1) persistidas por services/sonidos. */
export default function useSonidoPreferencias() {
  const [estado, setEstado] = useState(leer);

  useEffect(() => {
    const sincronizar = () => setEstado(leer());
    window.addEventListener(EVENTO_CAMBIO, sincronizar);
    return () => window.removeEventListener(EVENTO_CAMBIO, sincronizar);
  }, []);

  const alternarSilencio = useCallback(() => {
    desbloquear();
    setSilenciado(!getSilenciado());
    avisarCambio();
  }, []);

  const cambiarVolumen = useCallback((porcentaje) => {
    const n = Number(porcentaje);
    setVolumen(Number.isFinite(n) ? n / 100 : 0);
    avisarCambio();
  }, []);

  const probar = useCallback(() => {
    desbloquear();
    reproducir('aviso_info');
  }, []);

  return { ...estado, alternarSilencio, cambiarVolumen, probar };
}
