// Utilidades puras del glosario (V1.1-A4)

export const normalizar = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const PERSPECTIVAS = {
  FINANCIERA: 'Financiera',
  CLIENTES: 'Clientes',
  PROCESOS: 'Procesos internos',
  PROCESOS_INTERNOS: 'Procesos internos',
  APRENDIZAJE: 'Aprendizaje y crecimiento',
  APRENDIZAJE_CRECIMIENTO: 'Aprendizaje y crecimiento',
};

export const etiquetaCategoria = (c) => {
  if (!c) return 'General';
  const k = String(c).toUpperCase().replace(/\s+/g, '_');
  return PERSPECTIVAS[k] || String(c);
};

// Convierte la respuesta del backend en una lista plana de entradas
export function entradasDeBackend(data) {
  if (!data) return [];
  const base = data.titulo || 'General';
  const terminos = (data.terminos || []).map((t) => ({ ...t, categoria: t.categoria || base }));
  const kpis = (data.kpis || []).map((k) => ({
    termino: k.termino,
    definicion: k.definicion,
    formula: k.formula,
    fuente: k.fuente,
    como_leerlo: k.como_leerlo,
    categoria: etiquetaCategoria(k.perspectiva),
    identificador: k.codigo,
  }));
  return [...terminos, ...kpis];
}

// Combina locales + backend sin duplicar (gana el local; mismo término normalizado)
export function combinarTerminos(locales = [], remotos = []) {
  const vistos = new Set();
  const out = [];
  for (const t of [...locales, ...remotos]) {
    if (!t || !t.termino) continue;
    const k = normalizar(t.termino);
    if (vistos.has(k)) continue;
    vistos.add(k);
    out.push({ ...t, categoria: etiquetaCategoria(t.categoria) });
  }
  return out;
}

// Índice precalculado para filtrar rápido
export function indexar(terminos) {
  return terminos.map((t) => ({
    t,
    texto: normalizar(`${t.termino} ${t.definicion || ''} ${t.formula || ''}`),
  }));
}

export function filtrar(indice, consulta, categoria) {
  const q = normalizar(consulta);
  return indice
    .filter(({ t, texto }) => (!categoria || t.categoria === categoria) && (!q || texto.includes(q)))
    .map(({ t }) => t);
}
