"""
backend/services/cmi_metadatos.py
---------------------------------
V1.1-B3: metadatos de los 23 KPI para el front y el glosario (fórmula, fuente, cómo leerlo, corte de mes cerrado).

Las fórmulas describen en lenguaje claro el SQL de `bi.vw_cmi_valores` (migración del CMI); no lo reemplazan ni lo
recalculan. Sin columnas nuevas en `bi.ref_kpi` (regla 3 del maestro v1.1): nombre, descripción, unidad y sentido siguen
saliendo de la tabla; aquí solo vive el texto explicativo que la tabla no tiene.
"""
from typing import Dict

# corte_mes_cerrado: el KPI solo cuenta meses cerrados (el mes de corte parcial de la fuente no entra).
KPI_META: Dict[str, dict] = {
    "KPI-01": {"formula": "Σ monto pagado ÷ estudiantes distintos con registro financiero en la gestión",
               "fuente": "Situación financiera (cobranzas y cartera)",
               "como_leerlo": "Cuánto paga en promedio cada estudiante en la gestión. Sube si se cobra más por estudiante."},
    "KPI-02": {"formula": "100 × ingreso ejecutado del último mes cerrado ÷ meta mensual de ese mes",
               "fuente": "Rentabilidad (ingresos ejecutados y metas)", "corte_mes_cerrado": True,
               "como_leerlo": "100 % significa que el último mes cerrado alcanzó su meta; el mes en curso no cuenta."},
    "KPI-03": {"formula": "100 × ingreso ejecutado de los meses cerrados ÷ meta de esos meses (más la meta anual si la "
                          "fuente solo trae meta anual)",
               "fuente": "Rentabilidad (ingresos ejecutados y metas)", "corte_mes_cerrado": True,
               "como_leerlo": "Sobre 100 % vamos adelantados respecto a la meta acumulada hasta el último mes cerrado."},
    "KPI-04": {"formula": "Estudiantes distintos con dos o más cuotas impagas en la gestión",
               "fuente": "Situación financiera (cartera)",
               "como_leerlo": "Cantidad de estudiantes en mora; menos es mejor."},
    "KPI-05": {"formula": "100 × estudiantes con dos o más cuotas impagas ÷ estudiantes con cartera",
               "fuente": "Situación financiera (cartera)",
               "como_leerlo": "Qué parte de los estudiantes con cuotas está en mora; menos es mejor."},
    "KPI-06": {"formula": "100 × Σ inscritos de captación ÷ Σ interesados (leads) de captación, en filas con ambos datos",
               "fuente": "Marketing (captación por programa y mes)",
               "como_leerlo": "De cada 100 interesados, cuántos se inscribieron."},
    "KPI-07": {"formula": "Promedio de las notas finales entre 0 y 100, sin inasistencias, eximidos ni módulos sin nota",
               "fuente": "Rendimiento académico (actas de calificaciones)",
               "como_leerlo": "Nota media de la gestión en escala de 100 puntos."},
    "KPI-08": {"formula": "100 × módulos aprobados ÷ (aprobados + reprobados + inasistencias)",
               "fuente": "Rendimiento académico (actas de calificaciones)",
               "como_leerlo": "Qué parte de los resultados con nota terminó en aprobación."},
    "KPI-09": {"formula": "Estudiantes con promedio de notas ≤ 70 en la gestión (regla A de alertas tempranas)",
               "fuente": "Alertas tempranas (riesgo por estudiante)",
               "como_leerlo": "Cantidad de estudiantes que necesitan apoyo académico; menos es mejor."},
    "KPI-10": {"formula": "100 × promedio del índice de confianza de la extracción de calificaciones",
               "fuente": "Rendimiento académico (confianza de la extracción)",
               "como_leerlo": "Qué tan segura fue la lectura automática de los documentos."},
    "KPI-11": {"formula": "100 × registros con confianza ≥ 0,85 ÷ registros con confianza",
               "fuente": "Rendimiento académico (confianza de la extracción)",
               "como_leerlo": "Parte de los registros que se consolidó sin revisión humana."},
    "KPI-12": {"formula": "100 × (ingreso de los meses cerrados ÷ ingreso de los mismos meses de la gestión anterior − 1)",
               "fuente": "Rentabilidad (ingresos ejecutados)", "corte_mes_cerrado": True,
               "como_leerlo": "Positivo: se ingresa más que en los mismos meses del año anterior."},
    "KPI-13": {"formula": "100 × ingreso ejecutado de la gestión ÷ meta de los doce meses",
               "fuente": "Rentabilidad (ingresos ejecutados y metas)",
               "como_leerlo": "Avance hacia la meta anual; durante la gestión es informativo."},
    "KPI-14": {"formula": "máx(meta anual − ingreso ejecutado; 0)",
               "fuente": "Rentabilidad (ingresos ejecutados y metas)",
               "como_leerlo": "Bolivianos que faltan para la meta anual; 0 si ya se superó."},
    "KPI-15": {"formula": "100 × deuda de los estudiantes en mora ÷ deuda total de la cartera",
               "fuente": "Situación financiera (cartera)",
               "como_leerlo": "Qué parte del dinero por cobrar está en mora; menos es mejor."},
    "KPI-16": {"formula": "100 × estudiantes con estado Deserción o Abandono ÷ estudiantes de la gestión",
               "fuente": "Rendimiento académico (estado académico y de tutoría)",
               "como_leerlo": "Parte de los estudiantes que dejó sus estudios; sin dato si ninguna fuente trae el estado."},
    "KPI-17": {"formula": "Estudiantes que cumplen dos o más reglas de riesgo (académico, deserción, financiero)",
               "fuente": "Alertas tempranas (riesgo por estudiante)",
               "como_leerlo": "Casos que requieren atención inmediata; menos es mejor."},
    "KPI-18": {"formula": "Entidades sin resolver en la bandeja de revisión humana, por gestión del dato",
               "fuente": "Bandeja de revisión (staging)",
               "como_leerlo": "Trabajo pendiente de revisión; menos es mejor."},
    "KPI-19": {"formula": "Promedio de 100 × puntuación ÷ escala máxima en preguntas sobre el docente (respuestas de 1 "
                          "a la escala máxima)",
               "fuente": "Evaluación docente (encuestas)",
               "como_leerlo": "Satisfacción de los estudiantes con sus docentes, de 0 a 100."},
    "KPI-20": {"formula": "Promedio de 100 × puntuación ÷ escala máxima en preguntas institucionales (respuestas de 1 "
                          "a la escala máxima)",
               "fuente": "Evaluación docente (encuestas)",
               "como_leerlo": "Satisfacción con la institución, de 0 a 100."},
    "KPI-21": {"formula": "Estudiantes distintos con calificaciones en la gestión",
               "fuente": "Rendimiento académico (actas de calificaciones)",
               "como_leerlo": "Cuántos estudiantes cursaron al menos un módulo en la gestión."},
    "KPI-22": {"formula": "Σ inscritos registrados en los techos de convenio de la gestión",
               "fuente": "Techos de convenio",
               "como_leerlo": "Estudiantes que llegaron por convenios con instituciones."},
    "KPI-23": {"formula": "100 × programas (POS por mes) que iniciaron ÷ programas planificados con estado conocido",
               "fuente": "Planificación de programas",
               "como_leerlo": "Qué parte de lo planificado se pudo abrir."},
}


def meta(codigo: str) -> dict:
    """Metadatos explicativos de un KPI con valores por defecto (KPP y códigos desconocidos)."""
    m = KPI_META.get(codigo, {})
    return {"formula": m.get("formula"), "fuente": m.get("fuente"), "como_leerlo": m.get("como_leerlo"),
            "corte_mes_cerrado": bool(m.get("corte_mes_cerrado", False))}


# ── Textos de sección del glosario (términos que no son KPI) ──

SECCIONES: Dict[str, dict] = {
    "general": {
        "titulo": "Cómo leer el Cuadro de Mando Integral",
        "intro": "El cuadro consolida el desempeño institucional en cuatro perspectivas con metas y semáforos unificados.",
        "terminos": [
            ("Índice global", "Promedio ponderado de las perspectivas activas (0 a 100). En meta = 100, en alerta = 60, "
                              "crítico = 20."),
            ("Mapa estratégico", "Relación causa → efecto desde Aprendizaje y crecimiento hasta la perspectiva Financiera."),
            ("Semáforo", "Verde (en meta), ámbar (en alerta) y rojo (crítico) según los umbrales de cada indicador."),
            ("Variación (Δ)", "Diferencia respecto a la gestión inmediatamente anterior."),
            ("Sin dato", "El indicador no se puede calcular en la gestión; el motivo se muestra junto al indicador."),
            ("Cobertura", "Indicadores evaluados frente a los que no tienen dato o no tienen umbral."),
        ],
    },
    "desglose": {
        "titulo": "Cómo leer el desglose de un indicador",
        "intro": "El desglose reparte el valor del indicador entre programas, meses u otras dimensiones.",
        "terminos": [
            ("Aporte %", "En montos y conteos, parte del total que aporta la fila. En tasas y promedios, peso de la "
                         "fila en la base (por ejemplo, estudiantes o respuestas); las tasas no se suman."),
            ("Reconcilia", "Las filas vuelven a dar el valor del cuadro de mando. Si no, se muestra un aviso."),
            ("Sin asignar", "Registros a los que la fuente no les asigna esa dimensión."),
            ("Mes cerrado", "Mes con ingreso registrado que no es el mes de corte parcial de la fuente."),
        ],
    },
    "proyecciones": {
        "titulo": "Cómo leer la analítica predictiva",
        "intro": "Las proyecciones se calculan con los datos ya consolidados y se actualizan al cargar nuevas fuentes.",
        "terminos": [
            ("Banda de confianza 95 %", "Rango en el que se espera que caiga el valor real. Más ancha = más incierta."),
            ("Horizonte", "Cantidad de meses hacia adelante que se proyectan (de 1 a 6)."),
            ("MAPE", "Error porcentual medio frente a los últimos meses reales. Escala de Lewis (1982): menos de 20 % "
                     "buena precisión, de 20 % a 50 % aceptable y más de 50 % débil."),
            ("RMSE", "Error promedio del modelo en la misma unidad de la serie (estudiantes o bolivianos)."),
        ],
    },
    "proyecciones_caso1": {
        "titulo": "Demanda de estudiantes",
        "intro": "Proyección mensual de estudiantes con Holt-Winters amortiguado.",
        "terminos": [
            ("Holt-Winters amortiguado", "Proyecta con la tendencia y la estacionalidad anual (m = 12); la tendencia "
                                         "pierde fuerza con los meses y la curva se aplana."),
            ("Hold-out de 6 meses", "Los últimos 6 meses reales se reservan para medir el error del modelo."),
        ],
    },
    "proyecciones_caso2": {
        "titulo": "Programas",
        "intro": "Demanda reciente y crecimiento por programa para decidir su continuidad.",
        "terminos": [
            ("Matriz de viabilidad", "Recomendación por programa (abrir nueva versión, continuar o reestructurar) según "
                                     "su demanda reciente y su crecimiento."),
            ("CAGR", "Crecimiento anual compuesto: cuánto creció o decreció la serie por año en promedio."),
        ],
    },
    "proyecciones_caso3": {
        "titulo": "Metas mensuales",
        "intro": "Ingreso mensual proyectado frente a la meta con regresión lineal mensual.",
        "terminos": [
            ("OLS mensual", "Regresión lineal por mínimos cuadrados sobre 40 meses de historia."),
            ("Brecha proyectada", "Diferencia entre la meta del mes y el valor proyectado."),
        ],
    },
    "proyecciones_caso4": {
        "titulo": "Tendencia anual",
        "intro": "Recta de tendencia sobre los totales anuales; es descriptiva, no un pronóstico.",
        "terminos": [
            ("OLS anual descriptiva", "Recta ajustada a los totales por gestión para ver la dirección de la serie; con "
                                      "pocas gestiones no se usa para pronosticar."),
        ],
    },
    "configuracion": {
        "titulo": "Cómo configurar los indicadores",
        "intro": "Aquí se ajusta cómo se evalúa cada indicador. Los cambios se reflejan al actualizar el cuadro.",
        "terminos": [
            ("Meta", "Valor que la dirección quiere alcanzar. Sin meta, el indicador es informativo y no puntúa."),
            ("Sentido", "«Más es mejor» o «Menos es mejor». Define cómo se compara el valor con la meta."),
            ("Umbral verde y ámbar", "Límites del semáforo: en meta, en alerta y crítico cuando no llega al ámbar."),
            ("Peso", "Importancia relativa dentro de su perspectiva."),
            ("Activo", "Un indicador desactivado deja de mostrarse y de puntuar, pero conserva su historial."),
            ("Identificador", "Código interno del indicador (KPI-NN), útil para cruzarlo con la documentación."),
        ],
    },
}

PERSPECTIVAS = ("FINANCIERA", "CLIENTES", "PROCESOS_INTERNOS", "APRENDIZAJE")
