import { useSyncExternalStore } from 'react';
import { registroCensura } from '../utils/censura';

/**
 * Estado de «Ocultar todo» de la pantalla montada: cuántos campos revelables hay y cuántos están a la vista.
 * ocultarTodo borra de la memoria todo lo revelado; no hace llamadas al servidor.
 */
export default function useOcultarTodo() {
  const { total, revelados } = useSyncExternalStore(registroCensura.suscribir, registroCensura.leer, registroCensura.servidor);
  return { total, revelados, ocultarTodo: registroCensura.ocultarTodo };
}
