import { useCallback, useRef, useState } from 'react';
import { usersApi } from '../api/usersApi';
import useLimpiarAlSalir from './useLimpiarAlSalir';

/**
 * Revelación auditada del correo de una cuenta en /admin/usuarios (F14B-S2).
 * El valor revelado vive solo en memoria local y caduca al desmontar la pantalla, al cerrar sesión
 * y con ocultarTodo. Rol del endpoint: ADMIN. Misma forma que useRevealEstudiante (toggle, getValor, ocultar, ocultarTodo).
 */
export default function useRevealUsuario() {
  const [revelados, setRevelados] = useState({});
  // Época de ocultar: sube con Ocultar todo y al salir. Una respuesta tardía de una época anterior se ignora.
  const epoca = useRef(0);

  useLimpiarAlSalir(() => {
    epoca.current += 1;
    setRevelados((prev) => (Object.keys(prev).length ? {} : prev));
  });

  const toggle = useCallback(async (idUsuario, campo = 'correo') => {
    const key = `${idUsuario}:${campo}`;
    if (revelados[key]) {
      setRevelados((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    const epocaInicial = epoca.current;
    const res = await usersApi.revelarCorreoUsuario(idUsuario);
    if (epoca.current !== epocaInicial) return; // se pulsó Ocultar todo mientras llegaba: no se muestra
    if (res?.valor != null) {
      setRevelados((prev) => ({ ...prev, [key]: res.valor }));
    }
  }, [revelados]);

  const getValor = useCallback((idUsuario, campo = 'correo') => revelados[`${idUsuario}:${campo}`] || null, [revelados]);

  const ocultar = useCallback((idUsuario, campo = 'correo') => {
    setRevelados((prev) => {
      const next = { ...prev };
      delete next[`${idUsuario}:${campo}`];
      return next;
    });
  }, []);

  const ocultarTodo = useCallback(() => {
    epoca.current += 1;
    setRevelados({});
  }, []);

  return { toggle, getValor, ocultar, ocultarTodo };
}
