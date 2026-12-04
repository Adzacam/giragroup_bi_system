// V1.1-D4/D5: definiciones de la vista de rentabilidad y convenios. Solo definiciones y fórmulas; ninguna cifra.
export const GLOSARIO_MARGEN = {
  titulo: 'Rentabilidad de programas',
  terminos: [
    { termino: 'Ingreso operativo', definicion: 'Ingreso del programa tal como lo reporta la fuente, en bolivianos.', categoria: 'Rentabilidad', fuente: 'fact_costo_programa + dim_modulo' },
    { termino: 'Egreso operativo (egreso real)', definicion: 'Costo real acumulado del programa, sin fecha, en bolivianos.', categoria: 'Rentabilidad', fuente: 'fact_costo_programa + dim_modulo' },
    { termino: 'Margen bruto', definicion: 'Lo que queda del ingreso después de restar el egreso real del programa.', formula: 'ingreso − egreso', como_leerlo: 'Positivo, el programa deja margen; negativo, cuesta más de lo que ingresa.', categoria: 'Rentabilidad' },
    { termino: '% margen', definicion: 'Qué parte del ingreso queda como margen. Es una tasa: no se suma entre programas.', formula: 'margen ÷ ingreso × 100', categoria: 'Rentabilidad' },
    { termino: 'Programas excluidos', definicion: 'Programas que la fuente trae solo con ingreso, solo con egreso o sin ninguno de los dos; no tienen margen calculable y no entran a los totales.', categoria: 'Rentabilidad' },
    { termino: 'No es EBITDA', definicion: 'El sistema no tiene gastos indirectos, depreciación ni impuestos, por eso no se calcula EBITDA. El margen bruto solo compara ingreso con egreso real del programa.', categoria: 'Rentabilidad' },
  ],
};

export const GLOSARIO_CONVENIOS = {
  titulo: 'Convenios',
  terminos: [
    { termino: 'Techo de convenio', definicion: 'Monto máximo acordado con una institución para sus inscritos en un programa, según la fuente.', categoria: 'Convenios' },
    { termino: 'Institución', definicion: 'Entidad con la que se firmó el convenio, tal como viene escrita en la fuente.', categoria: 'Convenios' },
    { termino: 'Inscritos por convenio', definicion: 'Estudiantes inscritos bajo un convenio con una institución.', categoria: 'Convenios' },
    { termino: 'Monto de convenio', definicion: 'Suma en bolivianos de los techos de convenio de la institución en la gestión.', categoria: 'Convenios' },
  ],
};
