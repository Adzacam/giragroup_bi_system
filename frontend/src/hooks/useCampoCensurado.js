import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRevealCampo } from '../modules/dataops/hooks/useRevealCi';
import useRevealEstudiante from './useRevealEstudiante';
import useRevealUsuario from './useRevealUsuario';
import { useSesion } from './useLimpiarAlSalir';
import { sileoToast } from '../services/sileoToast';
import { mensajeError } from '../utils/mensajeError';
import { puedeRevelar, registroCensura, RAZON_SIN_DATO, RAZON_SIN_PERMISO } from '../utils/censura';

/**
 * Lógica de un campo censurado con botón Ver / Ocultar (F14-R1).
 *
 *  - origen registro: useRevealCampo, endpoint dataops registro/{id}/revelar-ci.
 *  - origen estudiante: useRevealEstudiante, endpoint riesgos estudiante/{id}/revelar (nombre, ci, codigo_estudiante).
 *  - origen usuario: useRevealUsuario, endpoint users/{id}/revelar-correo (F14B-S2).
 *  - useCampoCensuradoCon recibe el hook ya creado, que la pantalla comparte entre varios controles.
 *  - useCampoRegistro y useCampoEstudiante crean su propio hook para un campo suelto.
 *
 * Toda revelación pasa por el endpoint auditado del hook. El valor vive en el estado del hook.
 */
export function useCampoCensuradoCon(rev, { origen = 'registro', id, campo = 'ci', etiqueta = 'dato', hayDato = true }) {
  const { rol } = useSesion();
  const revRef = useRef(rev);
  revRef.current = rev;

  const [cargando, setCargando] = useState(false);
  const ocupado = useRef(false);
  const uid = useId();

  const valor = rev.getValor(id, campo);
  const revelado = Boolean(valor);
  const permitido = puedeRevelar(origen, rol);
  // Quien ya tiene el valor a la vista siempre puede ocultarlo.
  const razon = revelado ? null : (!permitido ? RAZON_SIN_PERMISO : (!hayDato ? RAZON_SIN_DATO : null));
  const deshabilitado = Boolean(razon);

  const alternar = useCallback(async () => {
    if (deshabilitado || ocupado.current) return;
    ocupado.current = true;
    setCargando(true);
    try {
      await revRef.current.toggle(id, campo);
    } catch (err) {
      sileoToast.error({
        title: err?.response?.status === 403 ? `No tienes permiso para ver el ${etiqueta}` : `No se pudo ver el ${etiqueta}`,
        description: mensajeError(err, 'Intenta de nuevo en unos segundos.'),
      });
    } finally {
      ocupado.current = false;
      setCargando(false);
    }
  }, [deshabilitado, id, campo, etiqueta]);

  const ocultar = useCallback(() => revRef.current.ocultar(id, campo), [id, campo]);

  // Registro para «Ocultar todo» de la pantalla: solo funciones y banderas, nunca el valor.
  useEffect(() => {
    if (deshabilitado) return undefined;
    registroCensura.registrar(uid, { revelado, ocultar });
    return () => registroCensura.quitar(uid);
  }, [uid, deshabilitado, revelado, ocultar]);

  return { valor, revelado, cargando, deshabilitado, razon, alternar, ocultar };
}

/** Campo suelto del origen registro, con su propio useRevealCampo. */
export function useCampoRegistro(opts) {
  return useCampoCensuradoCon(useRevealCampo(), { ...opts, origen: 'registro' });
}

/** Campo suelto del origen estudiante, con su propio useRevealEstudiante. */
export function useCampoEstudiante(opts) {
  return useCampoCensuradoCon(useRevealEstudiante(), { ...opts, origen: 'estudiante' });
}

/** Campo suelto del origen usuario (correo de una cuenta), con su propio useRevealUsuario. */
export function useCampoUsuario(opts) {
  return useCampoCensuradoCon(useRevealUsuario(), { ...opts, origen: 'usuario' });
}
