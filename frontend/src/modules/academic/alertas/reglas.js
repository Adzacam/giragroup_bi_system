// V1.1-E4: reglas IF/THEN de alertas tempranas. Solo estructura y cálculo; ninguna regla ni umbral se define aquí:
// los umbrales vienen en `regla_texto` de la respuesta del backend.
export const TODOS = 'TODOS';

/** Tarjetas de regla: la clave es la del backend; `codigo` es el valor de `regla_filtro`. */
export const REGLAS = [
  { clave: 'riesgo_academico', codigo: 'ACADEMICO', nombre: 'Riesgo académico', severidad: 'Rojo', tono: 'bad' },
  { clave: 'riesgo_desercion', codigo: 'DESERCION', nombre: 'Riesgo de deserción', severidad: 'Rojo', tono: 'bad' },
  { clave: 'riesgo_financiero', codigo: 'FINANCIERO', nombre: 'Riesgo financiero', severidad: 'Ámbar', tono: 'warn' },
  { clave: 'alerta_critica', codigo: 'CRITICA', nombre: 'Alerta crítica', severidad: 'Crítica', tono: 'bad' },
];

const tarjetaVacia = (codigo, regla_texto, extra = {}) => ({
  codigo, regla_texto, total_alumnos: 0, porcentaje_matricula: 0, subtitulo_secundario: '', ...extra,
});

/** Respuesta por defecto mientras llega la primera (misma forma que la del backend, sin cifras). */
export const ALERTAS_VACIAS = {
  motor_reglas: 'DETERMINISTICO_IF_THEN_ESTRICTO',
  total_matricula_activa: 0,
  tarjetas: {
    riesgo_academico: tarjetaVacia('ACADEMICO', 'Regla: Promedio <= 70', { subtitulo_secundario: '0.0% de matrícula' }),
    riesgo_desercion: tarjetaVacia('DESERCION', 'Regla: Incumpl. > 30% o Deserción/Abandono', { subtitulo_secundario: '0.0% de matrícula' }),
    riesgo_financiero: tarjetaVacia('FINANCIERO', 'Regla: Mora >= 2 Cuot.', { monto_mora_bs: 0, subtitulo_secundario: '0 Bs en mora' }),
    alerta_critica: tarjetaVacia('CRITICA', '(2 o + Reglas)', { subtitulo_secundario: 'Prioridad Alta' }),
  },
  matriz_interseccion: [
    { codigo: 'A+D', etiqueta: 'Académico + Deserción (A+D)', total_alumnos: 0 },
    { codigo: 'D+F', etiqueta: 'Deserción + Financiero (D+F)', total_alumnos: 0 },
    { codigo: 'A+F', etiqueta: 'Académico + Financiero (A+F)', total_alumnos: 0 },
    { codigo: 'A+D+F', etiqueta: 'Triple Alerta (A+D+F)', total_alumnos: 0 },
  ],
  top_programas: [],
  filtros_disponibles: { periodos: [], programas: [], modulos: [], docentes: [] },
  total_estudiantes_filtrados: 0,
  estudiantes: [],
};

/** Parámetros exactos que recibe `academicApi.getAlertasTempranas` (no cambian respecto de la vista original). */
export function armarParams(f, { limit, offset }) {
  return {
    periodo: f.periodo,
    programa: f.programa,
    modulo: f.modulo,
    docente: f.docente,
    regla_filtro: f.reglaFiltro,
    busqueda: f.busqueda || undefined,
    limit,
    offset,
  };
}

/** Porcentaje con un decimal; null si la base no es positiva. */
export const porcentaje = (parte, base) => (Number(base) > 0 ? Math.round((Number(parte) / Number(base)) * 1000) / 10 : null);

/**
 * Resumen por regla sobre la matrícula activa: por cada regla y por cada intersección,
 * alumnos en alerta + alumnos sin ella = matrícula activa (Σ), y su porcentaje.
 * Una persona puede caer en varias reglas: las filas no se suman entre sí.
 */
export function resumenReglas(datos) {
  const base = Number(datos?.total_matricula_activa) || 0;
  const fila = (id, nombre, total) => {
    const n = Math.max(0, Number(total) || 0);
    return { id, nombre, total: n, resto: Math.max(0, base - n), base, pct: porcentaje(n, base) };
  };
  const tarjetas = datos?.tarjetas || {};
  return {
    base,
    reglas: REGLAS.map((r) => fila(r.codigo, r.nombre, tarjetas[r.clave]?.total_alumnos)),
    cruces: (datos?.matriz_interseccion || []).map((m) => fila(m.codigo, m.etiqueta, m.total_alumnos)),
  };
}

/** Filas de BarraApilada100: cada una con sus dos partes, que suman la matrícula activa. */
export const itemsResumen = (filas) => filas.map((f) => ({
  nombre: f.nombre,
  tramos: [{ nombre: 'Con la alerta', valor: f.total }, { nombre: 'Sin la alerta', valor: f.resto }],
}));
