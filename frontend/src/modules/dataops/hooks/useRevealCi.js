import { useCallback, useRef, useState } from 'react';
import { dataopsApi } from '../../../api/dataopsApi';
import { mensajeError } from '../../../utils/mensajeError';
import { sileoToast } from '../../../services/sileoToast';
import useLimpiarAlSalir from '../../../hooks/useLimpiarAlSalir';

const ETIQUETAS = {
  ci: 'cédula',
  nombre: 'nombre',
  correo: 'correo',
  celular: 'celular',
  docente: 'docente',
  sugerencia: 'nombre del padrón',
  raw: 'línea original',
  ejemplo: 'ejemplo',
  valor: 'valor recibido',
};

/**
 * Revela u oculta un campo sensible (ci, nombre, correo, celular, docente, sugerencia, raw, ejemplo, valor) de un
 * registro bajo demanda (auditado en backend; solo ADMIN/AUDITOR_CALIDAD). Cada campo es una revelación y una fila
 * de bitácora: revelar el nombre ya no trae la sugerencia ni la línea original (F14B-S5).
 * Vive solo en memoria del componente: se borra al desmontar, al cerrar sesión y con ocultarTodo (F14-R1).
 */
export function useRevealCampo(onReveal) {
  const [revealed, setRevealed] = useState({});
  // Época de ocultar: sube con Ocultar todo y al salir. Una respuesta que llega tarde de una época anterior se ignora.
  const epoca = useRef(0);
  useLimpiarAlSalir(() => {
    epoca.current += 1;
    setRevealed((prev) => (Object.keys(prev).length ? {} : prev));
  });

  const toggleCampo = useCallback(async (id, campo = 'ci') => {
    const key = `${id}:${campo}`;
    if (revealed[key]) {
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    const epocaInicial = epoca.current;
    try {
      const res = await dataopsApi.revelarCampo(id, campo);
      if (epoca.current !== epocaInicial) return; // se pulsó Ocultar todo mientras llegaba: no se muestra
      const val = res?.valor || res?.ci_real || res?.ci;
      if (val) {
        setRevealed((prev) => ({ ...prev, [key]: val }));
        onReveal?.(val, campo);
      }
    } catch (err) {
      const label = ETIQUETAS[campo] || campo;
      sileoToast.error({
        title: err.response?.status === 403 ? `No tienes permiso para revelar el ${label}` : `No se pudo revelar el ${label}`,
        description: mensajeError(err, 'Esta consulta está disponible para Administrador y Auditor de calidad.'),
      });
    }
  }, [revealed, onReveal]);

  const getValor = useCallback((id, campo = 'ci') => revealed[`${id}:${campo}`] || null, [revealed]);

  const ocultar = useCallback((id, campo = 'ci') => {
    setRevealed((prev) => {
      const next = { ...prev };
      delete next[`${id}:${campo}`];
      return next;
    });
  }, []);

  const ocultarTodo = useCallback(() => {
    epoca.current += 1;
    setRevealed({});
  }, []);

  // toggle es el nombre común con useRevealEstudiante (lo usa CampoCensurado).
  return { revealed, toggleCampo, toggle: toggleCampo, getValor, ocultar, ocultarTodo };
}

/**
 * Revela u oculta el CI completo de un registro bajo demanda (auditado en backend; solo ADMIN/AUDITOR_CALIDAD).
 * El CI revelado vive solo en memoria del componente: nunca se persiste en borradores ni sessionStorage.
 * `onReveal(ci)` se llama tras revelar con éxito (p. ej. para rellenar el formulario).
 */
export function useRevealCi(onReveal) {
  const [revealedCis, setRevealedCis] = useState({});
  useLimpiarAlSalir(() => setRevealedCis((prev) => (Object.keys(prev).length ? {} : prev)));

  const toggleCi = useCallback(async (id) => {
    if (revealedCis[id]) {
      setRevealedCis(({ [id]: _oculto, ...resto }) => resto);
      return;
    }
    try {
      const res = await dataopsApi.revelarCi(id);
      const ci = res?.ci_real || res?.ci;
      if (ci) {
        setRevealedCis((prev) => ({ ...prev, [id]: ci }));
        onReveal?.(ci);
      }
    } catch (err) {
      sileoToast.error({
        title: err.response?.status === 403 ? 'No tienes permiso para revelar la cédula' : 'No se pudo revelar la cédula',
        description: mensajeError(err, 'Esta consulta está disponible para Administrador y Auditor de calidad.'),
      });
    }
  }, [revealedCis, onReveal]);

  return [revealedCis, toggleCi];
}
