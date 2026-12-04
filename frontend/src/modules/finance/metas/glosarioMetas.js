// V1.1-D1: definiciones de la vista de metas. Solo definiciones y fórmulas, ninguna cifra.
export const GLOSARIO_METAS = {
  titulo: 'Glosario de metas de gestión',
  seccion: 'financiera-metas',
  terminos: [
    { termino: 'Ejecutado', definicion: 'Ingreso registrado de la gestión en los meses con dato, sin importar si el mes está cerrado.', formula: 'suma del ingreso de cada mes con dato', fuente: 'Rentabilidad de programas, categorías de ingreso', categoria: 'Metas' },
    { termino: 'Meta anual', definicion: 'Objetivo de ingresos de toda la gestión: la suma de las metas de los doce meses.', formula: 'suma de la meta mensual de enero a diciembre', categoria: 'Metas' },
    { termino: 'Meta a la fecha', definicion: 'Parte de la meta anual que corresponde a los meses ya cerrados. No cuenta el mes en curso ni los meses futuros.', formula: 'suma de la meta mensual de los meses cerrados', categoria: 'Metas' },
    { termino: '% de avance anual', definicion: 'Qué parte de la meta de todo el año se ha ejecutado hasta hoy.', formula: 'ejecutado ÷ meta anual × 100', como_leerlo: 'Es el mismo valor que usa el tablero estratégico para el avance anual de ingresos.', categoria: 'Metas' },
    { termino: '% a la fecha', definicion: 'Cumplimiento frente a lo que ya debía haberse logrado: compara solo los meses cerrados.', formula: 'ejecutado de meses cerrados ÷ meta a la fecha × 100', como_leerlo: 'Por encima de 100 % se va adelantado; por debajo de 85 % hay un retraso que conviene revisar.', categoria: 'Metas' },
    { termino: 'Variación interanual comparable', definicion: 'Cambio del ejecutado frente al mismo tramo de meses del año anterior, para no comparar un año completo con uno incompleto.', formula: '(ejecutado − ejecutado de los mismos meses del año anterior) ÷ ejecutado de los mismos meses del año anterior × 100', categoria: 'Metas' },
    { termino: 'Mes cerrado', definicion: 'Mes que ya terminó y cuya cifra no se espera que cambie. El mes en curso se marca «en curso» y no entra en la meta a la fecha.', categoria: 'Metas' },
    { termino: '% ejecutado del mes', definicion: 'Cumplimiento de un mes frente a su meta mensual.', formula: 'ejecutado del mes ÷ meta del mes × 100', como_leerlo: 'Verde desde 100 %, ámbar desde 85 %, rojo por debajo de 85 %. Cada color lleva también su texto.', categoria: 'Metas' },
  ],
};
