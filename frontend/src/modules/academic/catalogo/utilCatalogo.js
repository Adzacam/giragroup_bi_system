// V1.1-E5: lógica pura de la vista de catálogo. No reordena: el orden mostrado es el del endpoint.

/** Top por inscritos: [{ nombre, valor, programa }] en el orden del endpoint. */
export function itemsInscritos(bloque) {
  return (bloque?.filas || []).map((f) => ({ nombre: f.programa, valor: Number(f.inscritos), programa: f.programa }));
}

/** Top por ingreso: [{ nombre, valor, programa }]; `programa` es null si el módulo no está ligado a un programa. */
export function itemsIngreso(bloque) {
  return (bloque?.filas || []).map((f) => ({ nombre: f.modulo, valor: Number(f.ingreso), programa: f.programa ?? null }));
}

/** Facetas {valor, n} → [{ nombre, valor }] en el orden recibido, omitiendo valores vacíos. */
export function itemsFaceta(lista) {
  return (lista || []).filter((x) => x && x.valor != null && x.valor !== '').map((x) => ({ nombre: String(x.valor), valor: Number(x.n) }));
}

/** Motivo literal de la modalidad desde la respuesta de facetas (objeto o lista [{filtro, motivo}]). */
export function motivoModalidad(noAplicables) {
  if (!noAplicables) return null;
  if (Array.isArray(noAplicables)) return noAplicables.find((x) => x?.filtro === 'modalidad')?.motivo ?? null;
  return noAplicables.modalidad ?? null;
}

/** Gestión del filtro compartido → parámetro del listado de módulos (vacío = sin filtro). */
export function gestionParam(filtros) {
  const g = filtros?.gestion;
  return g ? Number(g) : undefined;
}
