// V1.1-A2.2: mapa único y estable escuela -> color categórico (--v2-cat-1…6).
// El orden es fijo para todas las vistas; no depende del orden de llegada de los datos.
export const ESCUELAS_ORDEN = [
  'Negocios',
  'Tecnología',
  'Salud',
  'Leyes',
  'Ciencias Sociales',
  'Sin asignar',
];

export const normalizarEscuela = (nombre) =>
  String(nombre ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

// «Tecnología» y «Tecnologia e Ingeniería» son la misma escuela.
const INDICE = {
  negocios: 1,
  tecnologia: 2,
  'tecnologia e ingenieria': 2,
  ingenieria: 2,
  salud: 3,
  leyes: 4,
  'ciencias sociales': 5,
  'sin asignar': 6,
};

/** Índice 1..6 de la escuela; cualquier otra o vacía cae en 6 (neutro). */
export function indiceEscuela(nombre) {
  return INDICE[normalizarEscuela(nombre)] ?? 6;
}

/** `var(--v2-cat-n)` de la escuela. */
export function colorEscuela(nombre) {
  return `var(--v2-cat-${indiceEscuela(nombre)})`;
}
