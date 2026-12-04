import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * useFiltrosUrl(defaults) - filtros y pestaña en la URL (A6.2).
 *
 * API
 *   const { filtros, setFiltro, setFiltros, reiniciar } = useFiltrosUrl({
 *     gestion: '2026', p: '', escuela: '', mes: '', tipo: '', programa: '',
 *   });
 *
 *  - `defaults`: objeto clave -> valor por defecto (cadenas). SOLO las claves
 *    declaradas se gestionan; otros parámetros de la URL se conservan intactos.
 *  - `filtros`: valor vigente de cada clave (el de la URL, o el default si falta).
 *  - `setFiltro(clave, valor, opciones?)` / `setFiltros(parche, opciones?)`: escriben
 *    en la URL. Un valor igual al default, vacío, null o undefined se OMITE de la URL.
 *  - `opciones.replace` (por defecto true): los cambios de filtro reemplazan la
 *    entrada del historial (no la ensucian). Pasar `{ replace: false }` para que un
 *    cambio de pestaña sí genere entrada de historial.
 *  - `reiniciar()`: vuelve a los defaults (quita las claves de la URL).
 *
 * Recargar o re-montar con la misma URL conserva los filtros. Para valores no
 * textuales, convertir al leer (Number(filtros.gestion)).
 */
export default function useFiltrosUrl(defaults = {}) {
  const [params, setParams] = useSearchParams();
  const claves = Object.keys(defaults);
  const firma = JSON.stringify(defaults);

  const filtros = useMemo(() => {
    const out = {};
    for (const k of claves) {
      const v = params.get(k);
      out[k] = v === null || v === '' ? defaults[k] : v;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, firma]);

  const setFiltros = useCallback(
    (parche, { replace = true } = {}) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, valor] of Object.entries(parche)) {
            if (!(k in defaults)) continue;
            const v = valor === null || valor === undefined ? '' : String(valor);
            if (v === '' || v === String(defaults[k] ?? '')) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace }
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setParams, firma]
  );

  const setFiltro = useCallback((clave, valor, opciones) => setFiltros({ [clave]: valor }, opciones), [setFiltros]);

  const reiniciar = useCallback(
    (opciones) => setFiltros(Object.fromEntries(claves.map((k) => [k, defaults[k]])), opciones),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setFiltros, firma]
  );

  return { filtros, setFiltro, setFiltros, reiniciar };
}
