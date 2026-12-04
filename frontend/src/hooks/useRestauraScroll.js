import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * A6.4 - restaura el scroll al volver (POP) por ruta+query y sube al inicio al
 * entrar a una ruta nueva. Un cambio solo de query (filtros, replace) no mueve el scroll.
 */
export default function useRestauraScroll() {
  const location = useLocation();
  const tipo = useNavigationType();
  const posiciones = useRef(new Map());
  const claveActual = useRef(`${location.pathname}${location.search}`);
  const pathPrevio = useRef(location.pathname);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const alScroll = () => posiciones.current.set(claveActual.current, window.scrollY);
    window.addEventListener('scroll', alScroll, { passive: true });
    return () => window.removeEventListener('scroll', alScroll);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const clave = `${location.pathname}${location.search}`;
    claveActual.current = clave;
    const cambioRuta = pathPrevio.current !== location.pathname;
    pathPrevio.current = location.pathname;
    if (!cambioRuta) return undefined;

    if (tipo === 'POP') {
      const y = posiciones.current.get(clave);
      if (y === undefined) return undefined;
      // El contenido lazy puede tardar: reintenta unos cuadros hasta alcanzar la altura.
      let intentos = 0;
      let raf = 0;
      const volver = () => {
        window.scrollTo({ top: y, behavior: 'auto' });
        intentos += 1;
        if (Math.abs(window.scrollY - y) > 2 && intentos < 30) raf = requestAnimationFrame(volver);
      };
      raf = requestAnimationFrame(volver);
      return () => cancelAnimationFrame(raf);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
    return undefined;
  }, [location.pathname, location.search, tipo]);
}
