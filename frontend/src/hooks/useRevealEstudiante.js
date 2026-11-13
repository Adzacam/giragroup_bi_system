import { useCallback, useRef, useState } from 'react';
import { academicApi } from '../api/academicApi';
import useLimpiarAlSalir from './useLimpiarAlSalir';

/**
 * Revelación auditada de nombre o CI en Cartera y Alertas (DD3).
 * Los valores revelados viven solo en memoria local y caducan al desmontar la pantalla,
 * al cerrar sesión y con ocultarTodo (F14-R1). Roles del endpoint: ADMIN, ANALISTA_FINANCIERO, DIRECTOR_ACADEMICO.
 */
export default function useRevealEstudiante() {
  const [revelados, setRevelados] = useState({});
  // Época de ocultar: sube con Ocultar todo y al salir. Una respuesta tardía de una época anterior se ignora.
  const epoca = useRef(0);

  useLimpiarAlSalir(() => {
    epoca.current += 1;
    setRevelados((prev) => (Object.keys(prev).length ? {} : prev));
  });

  const toggle = useCallback(async (idEstudiante, campo = 'nombre') => {
    const key = `${idEstudiante}:${campo}`;
    if (revelados[key]) {
      setRevelados((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    const epocaInicial = epoca.current;
    const res = await academicApi.revelarEstudianteCampo(idEstudiante, campo);
    if (epoca.current !== epocaInicial) return; // se pulsó Ocultar todo mientras llegaba: no se muestra
    if (res?.valor != null) {
      setRevelados((prev) => ({ ...prev, [key]: res.valor }));
    }
  }, [revelados]);

  const getValor = useCallback((idEstudiante, campo = 'nombre') => revelados[`${idEstudiante}:${campo}`] || null, [revelados]);

  const ocultar = useCallback((idEstudiante, campo = 'nombre') => {
    setRevelados((prev) => {
      const next = { ...prev };
      delete next[`${idEstudiante}:${campo}`];
      return next;
    });
  }, []);

  const ocultarTodo = useCallback(() => {
    epoca.current += 1;
    setRevelados({});
  }, []);

  return { toggle, getValor, ocultar, ocultarTodo };
}
