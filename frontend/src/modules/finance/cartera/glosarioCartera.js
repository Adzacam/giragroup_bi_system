// V1.1-D2: definiciones de la vista de cartera. Solo definiciones y fórmulas; ninguna cifra.
export const DEFINICION_ESTADO = {
  vigente: 'Deuda de estudiantes cuya cartera está al día según la fuente: aún no vence o no tiene cuotas atrasadas.',
  mora: 'Deuda de estudiantes con cuotas vencidas sin pagar según la fuente.',
};
export const DEFINICION_ESTADO_DESCONOCIDO = 'Estado tal como viene de la fuente.';

const clave = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** Términos del glosario; los estados que lleguen y no se conozcan se definen como «tal como viene de la fuente». */
export function terminosCartera(estados = []) {
  const vistos = new Set(['vigente', 'mora']);
  const extra = estados
    .map((e) => String(e ?? '').trim())
    .filter((e) => e && !vistos.has(clave(e)) && vistos.add(clave(e)))
    .map((e) => ({ termino: `Estado ${e}`, definicion: DEFINICION_ESTADO_DESCONOCIDO, categoria: 'Estados de cartera', fuente: 'fact_situacion_financiera (concepto SITUACION_CARTERA)' }));
  return [
    { termino: 'Estado Vigente', definicion: DEFINICION_ESTADO.vigente, categoria: 'Estados de cartera', fuente: 'fact_situacion_financiera (concepto SITUACION_CARTERA)' },
    { termino: 'Estado Mora', definicion: DEFINICION_ESTADO.mora, categoria: 'Estados de cartera', fuente: 'fact_situacion_financiera (concepto SITUACION_CARTERA)' },
    ...extra,
    { termino: 'Cartera total', definicion: 'Deuda pendiente de cobro de todos los estudiantes con deuda, en bolivianos.', formula: 'suma de la deuda de todos los estados', categoria: 'Cartera' },
    { termino: 'Cartera en mora', definicion: 'Parte de la cartera total cuyo estado es Mora.', categoria: 'Cartera' },
    { termino: '% de cartera en mora', definicion: 'Qué proporción de la cartera total está en mora. Es una tasa: no se suma entre filas.', formula: 'cartera en mora ÷ cartera total × 100', como_leerlo: 'Mientras más baja, mejor.', categoria: 'Cartera' },
    { termino: 'Cuotas impagas', definicion: 'Cantidad de cuotas vencidas sin pagar, como las reporta la fuente.', categoria: 'Cartera' },
    { termino: 'Tramos de antigüedad', definicion: 'Agrupación de la mora por días de atraso. Solo se muestran si el dato de días de mora existe en al menos el 80 % de las filas (decisión D-B1); si no, se usa el estado de cartera de la fuente.', categoria: 'Cartera' },
  ];
}
