// V1.1-D4/D5: lógica pura de rentabilidad y convenios. Ninguna cifra propia: todo sale del endpoint.
export const sinTildes = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export const TOLERANCIA = 0.01;
/** margen = ingreso − egreso (null si falta alguno). */
export const margenDe = (ingreso, egreso) => (ingreso == null || egreso == null ? null : Number(ingreso) - Number(egreso));
/** ¿El margen reportado coincide con ingreso − egreso? */
export const margenCuadra = (f, tol = TOLERANCIA) => {
  const m = margenDe(f?.ingreso, f?.egreso_real);
  return m !== null && f?.margen != null && Math.abs(m - Number(f.margen)) <= tol;
};
/** % margen = margen / ingreso × 100, redondeado a 1 decimal (null si no hay ingreso). */
export const pctMargenDe = (margen, ingreso) => (!ingreso ? null : Math.round((Number(margen) / Number(ingreso)) * 1000) / 10);

export function filtrarProgramas(programas, texto) {
  const q = sinTildes(texto);
  if (!q) return programas || [];
  return (programas || []).filter((p) => sinTildes(p.programa).includes(q));
}

/** Puntos de la dispersión: x = egreso, y = % de margen. */
export function puntosDispersion(programas) {
  return (programas || [])
    .filter((p) => p.egreso_real != null && p.pct_margen != null)
    .map((p) => ({ x: Number(p.egreso_real), y: Number(p.pct_margen), p }));
}

/** Piso del eje Y de la dispersión: un solo programa con −2 000 % aplastaba a los demás contra el 0 %. */
export const PISO_MARGEN = -100;

/**
 * Recorta al piso los puntos con margen menor (se dibujan en el borde con otra forma); el valor real
 * sigue en `p` (tooltip y tabla). Devuelve los puntos para dibujar y cuántos se recortaron.
 */
export function recortarAlPiso(puntos, piso = PISO_MARGEN) {
  let recortados = 0;
  const dibujo = (puntos || []).map((q) => {
    if (q.y >= piso) return { ...q, recortado: false };
    recortados += 1;
    return { ...q, y: piso, recortado: true };
  });
  return { dibujo, recortados };
}

const n0 = (v) => new Intl.NumberFormat('es', { maximumFractionDigits: 0 }).format(v);
/** Frase en lenguaje claro con los programas que no entran al cálculo. */
export function textoExcluidos(ex) {
  if (!ex) return null;
  return `No entran al cálculo: ${n0(ex.solo_ingreso ?? 0)} programas solo con ingreso, ${n0(ex.solo_egreso ?? 0)} solo con egreso y ${n0(ex.sin_ingreso_ni_egreso ?? 0)} sin ninguno de los dos.`;
}

/** Inscritos por institución sumando gestiones, de mayor a menor. */
export function topInstituciones(filas, n = 10) {
  const m = new Map();
  (filas || []).forEach((f) => m.set(f.institucion, (m.get(f.institucion) || 0) + (Number(f.n_inscritos) || 0)));
  return [...m.entries()].map(([nombre, valor]) => ({ nombre, valor })).sort((a, b) => b.valor - a.valor).slice(0, n);
}

/** Barras agrupadas: las `n` instituciones con más inscritos, una serie por gestión. */
export function comparacionPorGestion(filas, n = 8) {
  const top = topInstituciones(filas, n).map((i) => i.nombre);
  const gestiones = [...new Set((filas || []).map((f) => f.gestion))].filter((g) => g != null).sort((a, b) => a - b);
  const series = gestiones.map((g) => ({
    gestion: g,
    datos: top.map((inst) => (filas || []).filter((f) => f.institucion === inst && f.gestion === g).reduce((s, f) => s + (Number(f.n_inscritos) || 0), 0)),
  }));
  return { instituciones: top, gestiones, series };
}
