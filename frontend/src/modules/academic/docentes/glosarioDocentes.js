// V1.1-E3: definiciones de la vista de evaluación docente. Solo definiciones y fórmulas; ninguna cifra.
import { bandasDe } from './utilDocentes';
import { sinCodigos } from '../area/consultas';

const FUENTE = 'fact_evaluacion_docente';

/** Los textos de las bandas salen de `bandas` del endpoint (o del respaldo) para que no se desalineen. */
export function terminosDocentes({ bandas, formula, criterio } = {}) {
  const textoCriterio = sinCodigos(criterio);
  return [
    {
      termino: '% de satisfacción',
      definicion: 'Qué parte de la puntuación máxima posible recibieron los docentes de parte de los estudiantes. Es una tasa: no se suma ni se promedia entre filas.',
      formula: formula || '% satisfacción = 100 x Σ puntuacion / Σ escala_max',
      como_leerlo: 'Mientras más alto, mejor. Se compara contra las bandas de diagnóstico.',
      categoria: 'Evaluación', fuente: FUENTE,
    },
    { termino: 'Promedio', definicion: 'Puntuación media de las respuestas, en la escala de la fuente (suma de puntuaciones dividida entre el número de respuestas).', formula: 'Σ puntuacion / n', categoria: 'Evaluación', fuente: FUENTE },
    { termino: 'Respuestas (n)', definicion: 'Cantidad de respuestas válidas de estudiantes que entran al cálculo.', categoria: 'Evaluación', fuente: FUENTE },
    ...(textoCriterio ? [{ termino: 'Respuesta válida', definicion: `Entra al cálculo la respuesta con ${textoCriterio}.`, categoria: 'Evaluación', fuente: FUENTE }] : []),
    ...bandasDe(bandas).reverse().map((b) => ({
      termino: `Diagnóstico ${b.diagnostico}`,
      definicion: b.descripcion,
      como_leerlo: 'Banda en la que cae el % de satisfacción.',
      categoria: 'Diagnóstico',
    })),
    { termino: 'Muestra insuficiente', definicion: 'Fila con menos de 5 respuestas: se muestra el dato, pero no se emite diagnóstico porque una muestra tan pequeña no es confiable.', categoria: 'Diagnóstico' },
    { termino: 'Tipo de pregunta Docente', definicion: 'Preguntas sobre el desempeño del docente en el módulo.', categoria: 'Tipo de pregunta' },
    { termino: 'Tipo de pregunta Institucional', definicion: 'Preguntas sobre la institución, la plataforma y la gestión del programa.', categoria: 'Tipo de pregunta' },
    { termino: 'Tipo de pregunta NPS', definicion: 'Preguntas de recomendación (probabilidad de recomendar el programa).', categoria: 'Tipo de pregunta' },
    { termino: 'CSAT, CES y NPS', definicion: 'No se calculan hasta que exista la pregunta de la encuesta que los defina (decisión D-B2). Hoy solo se muestra el % de satisfacción.', categoria: 'Alcance' },
    { termino: 'Bloque de la encuesta', definicion: 'La fuente no trae una categoría de bloque: cada pregunta se muestra con su texto completo.', categoria: 'Alcance' },
  ];
}
