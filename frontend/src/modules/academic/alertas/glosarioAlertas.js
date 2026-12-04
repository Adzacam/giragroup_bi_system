// V1.1-E4: definiciones de la vista de alertas tempranas. Solo definiciones; ninguna cifra ni umbral
// (el umbral de cada regla lo muestra la tarjeta, tal como lo entrega el servicio).
export const TERMINOS_ALERTAS = [
  { termino: 'Alerta temprana', definicion: 'Aviso que se activa cuando un estudiante cumple una regla fija de rendimiento, asistencia o pago.', fuente: 'Motor de reglas del servicio de riesgos' },
  { termino: 'Riesgo académico', definicion: 'El promedio de notas del estudiante está en el umbral de la regla o por debajo.', como_leerlo: 'El umbral exacto aparece en la tarjeta.' },
  { termino: 'Riesgo de deserción', definicion: 'El estudiante incumple más de lo permitido o figura con deserción o abandono.', como_leerlo: 'El umbral exacto aparece en la tarjeta.' },
  { termino: 'Riesgo financiero', definicion: 'El estudiante acumula cuotas impagas en el umbral de la regla o por encima.', como_leerlo: 'El umbral exacto aparece en la tarjeta.' },
  { termino: 'Alerta crítica', definicion: 'El estudiante cumple dos o más reglas a la vez.' },
  { termino: 'Matriz de intersección', definicion: 'Cuántos estudiantes cumplen a la vez cada combinación de reglas.', como_leerlo: 'Un estudiante puede aparecer en más de una regla; por eso las filas no se suman.' },
  { termino: 'Matrícula activa', definicion: 'Estudiantes con matrícula vigente que el servicio evaluó. Es la base de los porcentajes.' },
];
