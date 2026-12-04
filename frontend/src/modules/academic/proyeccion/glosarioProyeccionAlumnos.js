// V1.1-E6: definiciones locales de la proyección de alumnos. Solo definiciones, fórmulas y escalas; ninguna cifra de datos.
export const GLOSARIO_PROYECCION_ALUMNOS = {
  titulo: 'Proyección de alumnos',
  seccion: 'proyecciones',
  terminos: [
    { termino: 'Proyección de alumnos', definicion: 'Inscritos que el modelo espera en cada mes futuro, a partir de la demanda mensual histórica.', categoria: 'Proyección' },
    { termino: 'Holt-Winters amortiguado', definicion: 'Modelo que combina nivel, tendencia amortiguada y estacionalidad anual (m = 12). La tendencia pierde fuerza con el horizonte para no extrapolar de más.', categoria: 'Proyección' },
    { termino: 'Banda de confianza 95 %', definicion: 'Rango en el que se espera que caiga la matrícula real con 95 % de confianza. Cuanto más ancha, más incierta es la proyección.', categoria: 'Proyección' },
    { termino: 'MAPE', definicion: 'Error porcentual medio absoluto del modelo sobre los últimos 6 meses retenidos.', formula: 'promedio de |real − proyectado| ÷ real × 100', como_leerlo: 'Menos de 20 % es buena; de 20 a 50 %, aceptable; más de 50 %, débil.', categoria: 'Precisión' },
    { termino: 'RMSE', definicion: 'Error típico del modelo, en alumnos por mes.', formula: 'raíz del promedio de (real − proyectado)²', como_leerlo: 'Cuanto menor, más cerca están las proyecciones de lo ocurrido.', categoria: 'Precisión' },
    { termino: 'Tendencia lineal OLS', definicion: 'Recta ajustada por mínimos cuadrados sobre la serie mensual. Es solo descriptiva: resume hacia dónde apunta la serie, no proyecta.', categoria: 'Proyección' },
    { termino: 'CAGR', definicion: 'Tasa de crecimiento anual compuesta de los inscritos de un programa entre dos años.', formula: '(inscritos año actual ÷ inscritos año anterior) − 1', categoria: 'Viabilidad' },
    { termino: 'Viabilidad por programa', definicion: 'Dictamen sugerido para cada programa según su demanda histórica, su crecimiento y su proyección a 6 meses.', categoria: 'Viabilidad' },
  ],
};
