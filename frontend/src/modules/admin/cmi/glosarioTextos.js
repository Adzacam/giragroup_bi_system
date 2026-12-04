// Términos locales del glosario del CMI (V1.1-C3). Solo conceptos de lectura de la pantalla:
// los términos de cada KPI (definición, fórmula, fuente, «cómo leerlo») vienen de GET /glosario
// y NO se duplican aquí (C3.3). Se pasan como `terminos` a GlosarioContextual.
const t = (termino, definicion) => ({ termino, definicion });

export const TERMINOS_LOCALES = {
  general: [
    t('Índice global', 'Promedio ponderado de las perspectivas activas (0 a 100). En meta = 100, en alerta = 60, crítico = 20.'),
    t('Mapa estratégico', 'Relación causa → efecto desde Aprendizaje y Crecimiento hasta la perspectiva Financiera.'),
    t('Semáforo', 'Verde (en meta), Ámbar (en alerta) y Rojo (crítico) según los umbrales configurados para cada indicador.'),
    t('Variación (Δ)', 'Diferencia respecto a la gestión inmediatamente anterior.'),
    t('Sin dato / Sin umbral', 'Sin dato: no hay registros consolidados para la gestión. Sin umbral: hay valor, pero falta meta o umbrales, por lo que no puntúa.'),
  ],
  proyecciones: [
    t('Holt-Winters amortiguado', 'Modelo que proyecta con la tendencia y la estacionalidad anual de la serie. "Amortiguado" significa que la tendencia pierde fuerza con los meses, así que la curva se aplana en lugar de crecer sin límite.'),
    t('Banda de confianza 95 %', 'Rango en el que se espera que caiga el valor real. Cuanto más ancha, más incierta es la proyección.'),
    t('Horizonte', 'Cantidad de meses hacia adelante que se proyectan (de 1 a 6).'),
    t('MAPE', 'Error porcentual medio al comparar el modelo con los últimos meses reales. Menos de 20 % se considera una buena precisión.'),
    t('RMSE', 'Error promedio del modelo expresado en la misma unidad de la serie (estudiantes o bolivianos).'),
    t('CAGR', 'Crecimiento anual compuesto: cuánto creció o decreció la serie por año en promedio.'),
    t('Matriz de viabilidad', 'Recomendación por programa (abrir nueva versión, continuar o reestructurar) según su demanda reciente y su crecimiento.'),
  ],
  configuracion: [
    t('Meta', 'Valor que la dirección quiere alcanzar. Sin meta, el indicador se muestra como informativo y no puntúa.'),
    t('Sentido', '"Más es mejor" o "Menos es mejor". Define cómo se compara el valor con la meta.'),
    t('Umbral verde y ámbar', 'Límites del semáforo: en meta (verde), en alerta (ámbar) y crítico (rojo) cuando no llega al ámbar.'),
    t('Peso', 'Importancia relativa dentro de su perspectiva. Los pesos de las perspectivas activas deberían sumar 100 %.'),
    t('Activo', 'Un indicador desactivado deja de mostrarse y de puntuar, pero conserva su historial.'),
    t('Identificador', 'Código técnico estable del indicador. Se usa en la configuración, la URL y la API; en las pantallas de consulta se muestra el nombre.'),
    t('Agregar un indicador nuevo', 'Un indicador nuevo necesita una fórmula de cálculo sobre los datos consolidados, por lo que se solicita al equipo de datos; una vez creado, aparece aquí para configurarlo.'),
  ],
};
