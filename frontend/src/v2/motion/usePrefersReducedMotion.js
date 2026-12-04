import { useEffect, useState } from 'react';

const CONSULTA = '(prefers-reduced-motion: reduce)';

/** Lectura puntual: sin matchMedia (SSR, jsdom) se considera movimiento reducido, igual que useCountUpV2. */
export function leerReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia(CONSULTA).matches;
}

/** true si el usuario pidió reducir el movimiento; se actualiza si cambia la preferencia. */
export default function usePrefersReducedMotion() {
  const [reducido, setReducido] = useState(leerReducedMotion);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(CONSULTA);
    const alCambiar = () => setReducido(mq.matches);
    alCambiar();
    if (mq.addEventListener) mq.addEventListener('change', alCambiar);
    else if (mq.addListener) mq.addListener(alCambiar);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', alCambiar);
      else if (mq.removeListener) mq.removeListener(alCambiar);
    };
  }, []);
  return reducido;
}
