// V1.1-E3: lógica pura de la vista de evaluación docente. Ninguna cifra propia: todo sale del endpoint.
export const K_MIN = 5;
export const TEXTO_INSUFICIENTE = 'Muestra insuficiente';

/** Respaldo si el endpoint no trae `bandas` (mismos cortes y textos que el servicio). */
export const BANDAS_RESPALDO = [
  { desde: 85, diagnostico: 'Fortaleza', descripcion: 'Satisfacción igual o superior a 85 %' },
  { desde: 70, diagnostico: 'Adecuado', descripcion: 'Satisfacción desde 70 % y menor a 85 %' },
  { desde: 0, diagnostico: 'Por mejorar', descripcion: 'Satisfacción menor a 70 %' },
];

/** Bandas ordenadas de menor a mayor corte; usa el respaldo si el endpoint no las trae. */
export function bandasDe(bandas) {
  const lista = Array.isArray(bandas) && bandas.length ? bandas : BANDAS_RESPALDO;
  return [...lista].sort((a, b) => a.desde - b.desde);
}

/** % de satisfacción = 100 · Σ puntuación / Σ escala_max (E3.1). Sin sumas válidas usa el valor del endpoint. */
export function pctSatisfaccion(fila) {
  if (!fila) return null;
  const sp = Number(fila.suma_puntuacion);
  const sm = Number(fila.suma_escala_max);
  if (fila.suma_puntuacion != null && fila.suma_escala_max != null && sm > 0) return (100 * sp) / sm;
  return fila.pct_satisfaccion ?? null;
}

export const esInsuficiente = (fila) => Boolean(fila) && (fila.muestra_insuficiente === true || Number(fila.n) < K_MIN);

/** Diagnóstico por banda (la banda más alta cuyo corte alcanza el %). */
export function diagnosticoDe(pct, bandas) {
  if (pct == null) return null;
  const ord = bandasDe(bandas);
  const b = [...ord].reverse().find((x) => pct >= x.desde) ?? ord[0];
  return b.diagnostico;
}

/** Tono por posición de la banda: la más baja 'bad', la más alta 'ok', las de en medio 'warn'. */
export function tonoDiagnostico(nombre, bandas) {
  const ord = bandasDe(bandas);
  const i = ord.findIndex((b) => b.diagnostico === nombre);
  if (i < 0) return 'neutro';
  if (i === 0) return 'bad';
  if (i === ord.length - 1) return 'ok';
  return 'warn';
}

/** Bandas del Gauge: cada una llega hasta el corte de la siguiente; la última hasta 100. */
export function bandasGauge(bandas) {
  const ord = bandasDe(bandas);
  return ord.map((b, i) => ({
    hasta: i === ord.length - 1 ? 100 : ord[i + 1].desde,
    tono: tonoDiagnostico(b.diagnostico, ord),
    texto: b.diagnostico,
  }));
}

/** Quita la numeración inicial de la pregunta («1. », «12) »). El resto va tal cual viene de la fuente. */
export function etiquetaPregunta(texto) {
  return String(texto ?? '').replace(/^\s*\d+\s*[.)-]\s*/, '').trim();
}

/** Diagnóstico a mostrar de una fila: nulo si la muestra es insuficiente. */
export function diagnosticoFila(fila, bandas) {
  if (esInsuficiente(fila)) return null;
  return fila.diagnostico ?? diagnosticoDe(pctSatisfaccion(fila), bandas);
}

/** Las `n` mejor y las `n` peor evaluadas entre las preguntas con muestra suficiente; sin repetir. */
export function extremosPreguntas(preguntas = [], n = 10) {
  const validas = preguntas.filter((p) => !esInsuficiente(p) && pctSatisfaccion(p) != null);
  const desc = [...validas].sort((a, b) => pctSatisfaccion(b) - pctSatisfaccion(a));
  const mejores = desc.slice(0, n);
  const usadas = new Set(mejores);
  const peores = [...desc].reverse().filter((p) => !usadas.has(p)).slice(0, n);
  return { mejores, peores };
}

/** Opciones del selector de docente: solo docentes con id; etiqueta tal cual la entrega el endpoint. */
export function opcionesDocente(porDocente = []) {
  return porDocente.filter((d) => d.id_docente != null).map((d) => ({ valor: String(d.id_docente), etiqueta: d.docente }));
}

/** Escala media de la fuente = Σ escala_max ÷ n (para decir «sobre qué escala» está el promedio). */
export function escalaMedia(total) {
  const n = Number(total?.n);
  const sm = Number(total?.suma_escala_max);
  return n > 0 && sm > 0 ? sm / n : null;
}

export const TIPOS_PREGUNTA = [
  { valor: '', etiqueta: 'Todos' },
  { valor: 'DOCENTE', etiqueta: 'Docente' },
  { valor: 'INSTITUCIONAL', etiqueta: 'Institucional' },
  { valor: 'NPS', etiqueta: 'NPS' },
];
