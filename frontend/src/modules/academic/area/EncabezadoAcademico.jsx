import React from 'react';
import EncabezadoVista from '../../finance/area/EncabezadoVista';
import { noAplicables } from './consultas';

/**
 * Cabecera de las vistas académicas: la misma que el Área Financiera (pregunta como titular, glosario,
 * aviso de filtros no aplicados), aceptando `filtros_no_aplicables` en la forma de lista de B5.
 */
export default function EncabezadoAcademico({ noAplicables: na, ...resto }) {
  return <EncabezadoVista {...resto} noAplicables={noAplicables(na)} />;
}
