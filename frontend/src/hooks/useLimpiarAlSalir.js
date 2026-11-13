import { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { rolDeSesion } from '../utils/censura';

/** Lee la sesión sin romper pantallas montadas sin AuthProvider (pruebas). */
export function useSesion() {
  try {
    const auth = useAuth();
    return { rol: rolDeSesion(auth), activa: auth?.isAuthenticated !== false };
  } catch {
    return { rol: null, activa: true };
  }
}

/**
 * Ejecuta `limpiar` al salir de la pantalla y al cerrar sesión.
 * El cierre de sesión se detecta por el contexto (isAuthenticated pasa a false)
 * y por el evento storage cuando gira_token se borra desde otra pestaña.
 * Lo revelado vive solo en estado de React; aquí no se escribe nada en el almacenamiento del navegador.
 */
export default function useLimpiarAlSalir(limpiar) {
  const { activa } = useSesion();
  const ref = useRef(limpiar);
  ref.current = limpiar;

  useEffect(() => () => ref.current(), []);

  useEffect(() => {
    if (!activa) ref.current();
  }, [activa]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.addEventListener) return undefined;
    const alCambiar = (e) => {
      if (e.key === null || (e.key === 'gira_token' && !e.newValue)) ref.current();
    };
    window.addEventListener('storage', alCambiar);
    return () => window.removeEventListener('storage', alCambiar);
  }, []);
}
