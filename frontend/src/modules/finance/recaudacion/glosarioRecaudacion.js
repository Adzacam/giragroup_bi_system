// V1.1-D3: términos de la vista de recaudación. Solo definiciones y fórmulas; ninguna cifra.
export const TERMINOS_RECAUDACION = [
  { termino: 'Cobrado', definicion: 'Dinero que los estudiantes ya pagaron en el periodo.', como_leerlo: 'Es lo que efectivamente entró a caja.', fuente: 'Pagos del mes registrados en la situación financiera', categoria: 'Recaudación' },
  { termino: 'Deuda en cartera', definicion: 'Saldo que los estudiantes todavía deben, incluidas cuotas que aún no vencen.', como_leerlo: 'No es lo mismo que mora: la mora cuenta solo lo vencido.', fuente: 'Situación de cartera registrada', categoria: 'Recaudación' },
  { termino: 'Facturado', definicion: 'Importe que la institución debía cobrar según lo emitido en el periodo.', como_leerlo: 'Es la base para saber qué parte de lo debido se cobró. Hoy no tiene fuente de datos.', categoria: 'Recaudación' },
  { termino: 'Precio de lista', definicion: 'Precio oficial de un programa antes de descuentos o becas.', como_leerlo: 'Permite comparar lo cobrado con lo que correspondía cobrar. Hoy el endpoint no lo entrega.', categoria: 'Recaudación' },
  { termino: '% de cobro', definicion: 'Parte de lo facturado que ya se cobró.', formula: 'cobrado / facturado × 100, con 1 decimal', como_leerlo: 'Sin facturado no se puede calcular y no se estima.', categoria: 'Recaudación' },
  { termino: 'Fuente', definicion: 'Tabla del almacén de datos de la que sale cada cifra; se indica al pie de la vista.', categoria: 'Recaudación' },
];
export default TERMINOS_RECAUDACION;
