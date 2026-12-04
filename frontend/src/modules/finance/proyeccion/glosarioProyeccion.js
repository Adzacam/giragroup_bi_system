// V1.1-D6: definiciones locales de la proyección financiera. Solo definiciones y fórmulas, ninguna cifra.
export const GLOSARIO_PROYECCION = {
  titulo: 'Proyección financiera',
  seccion: 'proyecciones',
  terminos: [
    { termino: 'Proyección mensual', definicion: 'Ingreso esperado de cada mes futuro según el modelo Holt-Winters amortiguado sobre la serie mensual de ingresos.', categoria: 'Proyección' },
    { termino: 'Cierre proyectado del mes', definicion: 'Ingreso con el que el modelo espera terminar el mes de referencia.', categoria: 'Proyección' },
    { termino: 'Cumplimiento proyectado', definicion: 'Cierre proyectado del mes frente a la meta de ese mes.', formula: 'cierre proyectado ÷ meta del mes × 100', como_leerlo: 'Sobre 100 % la proyección supera la meta; bajo 100 % queda por debajo.', categoria: 'Proyección' },
    { termino: 'Banda de confianza', definicion: 'Rango en el que se espera que caiga el ingreso real. La banda de 95 % es más ancha que la de 80 %: cuanto más amplia, más seguro pero menos preciso.', categoria: 'Proyección' },
    { termino: 'Suma de los meses proyectados', definicion: 'Suma simple de los montos proyectados del horizonte elegido. Su rango no es la suma de los límites de cada mes, por eso no se muestra.', formula: 'suma de los montos proyectados de cada mes', categoria: 'Proyección' },
    { termino: 'Tendencia anual OLS', definicion: 'Recta ajustada por mínimos cuadrados sobre los ingresos anuales. Con tres años de historia es solo descriptiva e indicativa: no se calculan intervalos de confianza.', categoria: 'Proyección' },
  ],
};
