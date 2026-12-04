// V1.1-E2: definiciones del perfil demográfico. Solo definiciones; ninguna cifra.
export const TERMINOS_PERFIL = [
  { termino: 'Género', definicion: 'Distribución de los estudiantes según el género registrado en la fuente. Solo cuenta a quienes tienen el dato.', categoria: 'Dimensiones' },
  { termino: 'Rango etario', definicion: 'Agrupación de los estudiantes por tramos de edad, según la edad o fecha de nacimiento de la fuente.', categoria: 'Dimensiones' },
  { termino: 'Ciudad', definicion: 'Ciudad de residencia del estudiante tal como viene de la fuente.', categoria: 'Dimensiones' },
  { termino: 'Nivel académico', definicion: 'Máximo nivel de estudios declarado por el estudiante en la fuente.', categoria: 'Dimensiones' },
  { termino: 'Ocupación', definicion: 'Ocupación o profesión declarada por el estudiante en la fuente.', categoria: 'Dimensiones' },
  { termino: 'Con dato', definicion: 'Estudiantes que tienen valor en esa dimensión. El resto no se reparte ni se estima: se declara como sin dato.', como_leerlo: 'Si es cero, la fuente no trae esa información.', categoria: 'Lectura' },
  { termino: 'k mínimo (k-anonimato)', definicion: 'Tamaño mínimo de un grupo para mostrarlo. Los grupos con menos estudiantes se muestran como «< 5» para que nadie pueda ser identificado.', categoria: 'Privacidad' },
  { termino: 'Titulado / no titulado', definicion: 'Estado de titulación que reporta la fuente por módulo. Se cuentan estudiantes distintos por estado: quien tiene módulos en ambos estados aparece en los dos, por eso la suma puede superar el total de estudiantes.', categoria: 'Lectura' },
];
