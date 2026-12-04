// V1.1-E1: definiciones de la vista de estudiantes inscritos. Solo definiciones; ninguna cifra.
export const DEFINICION_ESTADO_DESCONOCIDO = 'Estado tal como viene de la fuente.';

const clave = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

const ACADEMICO = {
  aprobado: 'El estudiante terminó el módulo y lo aprobó.',
  reprobado: 'El estudiante terminó el módulo sin alcanzar la nota mínima.',
  'en curso': 'El estudiante está cursando el módulo y aún no tiene resultado final.',
  desercion: 'El estudiante dejó el módulo antes de terminarlo.',
  participo: 'El estudiante asistió al módulo sin buscar calificación.',
};
const ARCA = {
  titulado: 'El estudiante figura como titulado en el registro ARCA.',
  'no titulado': 'El estudiante aún no figura como titulado en el registro ARCA.',
};
const TUTORIA = {
  aprobado: 'El seguimiento de tutoría concluye con el módulo aprobado.',
  'en curso': 'El estudiante sigue en seguimiento de tutoría porque el módulo no ha terminado.',
  'insuficiencia academica': 'Tutoría detectó que el rendimiento del estudiante no alcanza lo requerido.',
  abandono: 'El estudiante dejó de asistir y no retomó el módulo.',
  tutoria: 'El estudiante está en tutoría de apoyo.',
  desercion: 'Tutoría registra que el estudiante se retiró del módulo.',
};
const RESULTADO = {
  aprobado: 'Resultado final del módulo: aprobado.',
  reprobado: 'Resultado final del módulo: reprobado.',
  'sin dato': 'La fuente no trae resultado para este registro.',
  inasistencia: 'El estudiante no asistió lo suficiente para ser evaluado.',
  eximido: 'El estudiante quedó eximido de rendir el módulo.',
};

const GRUPOS = [
  { id: 'academico', cat: 'Estado académico', mapa: ACADEMICO, fuente: 'fact_rendimiento_academico (estado académico)' },
  { id: 'arca', cat: 'Estado ARCA', mapa: ARCA, fuente: 'fact_rendimiento_academico (estado ARCA)' },
  { id: 'tutoria', cat: 'Seguimiento de tutoría', mapa: TUTORIA, fuente: 'fact_rendimiento_academico (seguimiento de tutoría)' },
  { id: 'resultado', cat: 'Resultado del módulo', mapa: RESULTADO, fuente: 'fact_rendimiento_academico (resultado)' },
];

/** Términos del glosario; una etiqueta que no se conozca se define como «tal como viene de la fuente». */
export function terminosInscritos(etiquetasPorBloque = {}) {
  const estados = [];
  for (const g of GRUPOS) {
    const vistos = new Set();
    const lista = [...Object.keys(g.mapa), ...(etiquetasPorBloque[g.id] || []).map(clave)];
    const original = new Map((etiquetasPorBloque[g.id] || []).map((e) => [clave(e), String(e).trim()]));
    for (const k of lista) {
      if (!k || vistos.has(k)) continue;
      vistos.add(k);
      const nombre = original.get(k) || k.replace(/^./, (c) => c.toUpperCase());
      estados.push({
        termino: `${g.cat}: ${nombre}`,
        definicion: g.mapa[k] || DEFINICION_ESTADO_DESCONOCIDO,
        categoria: g.cat,
        fuente: g.fuente,
      });
    }
  }
  return [
    { termino: 'Registro', definicion: 'Una fila de rendimiento: un estudiante en un módulo y periodo. Un estudiante cuenta varias veces si cursó varios módulos.', categoria: 'Unidad' },
    { termino: 'Estudiante', definicion: 'Persona distinta contada una sola vez, sin importar cuántos módulos haya cursado.', categoria: 'Unidad' },
    { termino: 'Porcentajes', definicion: 'Los porcentajes se calculan sobre los registros, no sobre los estudiantes. Son tasas: no se suman entre bloques distintos.', formula: 'registros del estado ÷ registros totales × 100', categoria: 'Unidad' },
    { termino: 'Programa', definicion: 'Programa de origen del estudiante.', categoria: 'Unidad' },
    ...estados,
  ];
}
