// V1.1-E5: definiciones de la vista de catálogo. Los textos de definición de cada top vienen del endpoint.
import { sinCodigos } from '../area/consultas';

export function terminosCatalogo(programas) {
  const defInscritos = sinCodigos(programas?.por_inscritos?.definicion);
  const defIngreso = sinCodigos(programas?.por_ingreso?.definicion);
  return [
    { termino: 'Programa', definicion: 'Oferta académica que la institución ordena por escuela y tipo (diplomado, curso o programa experto).' },
    { termino: 'Módulo', definicion: 'Unidad del catálogo curricular que cursa un estudiante dentro de un programa.' },
    {
      termino: 'Inscritos',
      definicion: 'Estudiantes distintos por programa.',
      como_leerlo: 'Un estudiante cuenta una vez por programa, aunque haya cursado varios módulos.',
      fuente: defInscritos || undefined,
    },
    {
      termino: 'Ingreso',
      definicion: 'Suma del ingreso registrado por módulo.',
      como_leerlo: 'No distingue periodos: es el acumulado de cada módulo.',
      fuente: defIngreso || undefined,
    },
  ];
}
