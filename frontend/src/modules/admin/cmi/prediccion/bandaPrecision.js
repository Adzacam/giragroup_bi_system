// V1.1-C7: banda de precisión del pronóstico según la escala de Lewis (1982) que usa el glosario del backend
// (cmi_metadatos.py, sección «proyecciones»): MAPE < 20 % buena, 20–50 % aceptable, > 50 % débil.
export function bandaMape(mape) {
  if (mape === null || mape === undefined || Number.isNaN(Number(mape))) {
    return { clave: 'sin', tono: 'neutro', glifo: '○', texto: 'Sin banda' };
  }
  const m = Number(mape);
  if (m < 20) return { clave: 'buena', tono: 'ok', glifo: '✓', texto: 'Precisión buena' };
  if (m <= 50) return { clave: 'aceptable', tono: 'warn', glifo: '◐', texto: 'Precisión aceptable' };
  return { clave: 'debil', tono: 'bad', glifo: '▲', texto: 'Precisión débil' };
}
