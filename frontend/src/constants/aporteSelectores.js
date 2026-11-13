// Lectores de frontend/src/constants/aporteMedido.json (generado por scripts/generar_aporte_front.py)
// y de betoMetricas.json (generado por scripts/generar_beto_metricas_front.py).
// Ninguna cifra se escribe aqui: si una clave no existe en el JSON, devuelve null y la pantalla no la muestra.
import aporte from './aporteMedido.json';
import betoMetricas from './betoMetricas.json';

const INDICE = new Map(aporte.cifras.map((c) => [c.clave, c]));

export function leerCifra(clave) {
  const c = INDICE.get(clave);
  if (!c) return null;
  return {
    clave,
    valor: c.valor,
    texto: c.texto,
    unidad: c.unidad,
    base: c.base,
    fuente: c.archivo_fuente,
  };
}

// Quita el signo inicial de un texto como "-65,2 %" para usarlo dentro de una frase.
export function sinSigno(texto) {
  return String(texto ?? '').replace(/^[-+−]\s*/, '');
}

export function fmtPorcentaje(v, decimales = 2) {
  if (typeof v !== 'number' || Number.isNaN(v)) return null;
  return `${(v * 100).toLocaleString('es-BO', { minimumFractionDigits: decimales, maximumFractionDigits: decimales })} %`;
}

// El numero de libros de la carga historica fria sale del detalle de la discrepancia del propio JSON.
function librosCargaFria() {
  const d = (aporte.discrepancias || []).find((x) => /RNF-03/.test(x.detalle || ''));
  const m = d && /(\d+)\s+libros/.exec(d.detalle);
  return m ? m[1] : null;
}

// Descripcion en palabras de cada base; la base cruda del JSON se usa si no hay descripcion.
export function descripcionBase(base) {
  if (!base) return null;
  if (base.startsWith('f9_aporte')) return base.replace(/^f9_aporte\s*/, '').trim() || base;
  if (base === 'f9_completo') {
    const n = librosCargaFria();
    return n ? `carga histórica fría de ${n} libros` : 'carga histórica fría';
  }
  if (base === 'f11_lote1_predefensa') return 'carga del Lote #1 previa a la defensa';
  if (base === 'f12_bandeja_lote1') return 'bandeja de revisión del Lote #1';
  return base;
}

export function nombreArchivo(ruta) {
  return String(ruta || '').split('/').pop();
}

// Comparacion Modo A frente a Modo B y tiempo de carga RNF-03 para BETO.
export function datosBeto() {
  const modoC = betoMetricas?.gold_510_modo_c;
  const f1Estricto = fmtPorcentaje(modoC?.estricto?.f1);
  const f1Relajado = fmtPorcentaje(modoC?.relajado?.f1);
  const ciclo = leerCifra('f9_completo.tiempo_ciclo_rnf03_s');
  const umbral = leerCifra('f9_completo.umbral_rnf03_s');
  return {
    bandejaA: leerCifra('f9_aporte.bandeja_pendientes_modo_A'),
    bandejaB: leerCifra('f9_aporte.bandeja_pendientes_modo_B'),
    reduccion: leerCifra('f9_aporte.reduccion_bandeja_modo_A_a_B_pct'),
    tiempoA: leerCifra('f9_aporte.tiempo_modo_A_s'),
    tiempoB: leerCifra('f9_aporte.tiempo_modo_B_s'),
    incremento: leerCifra('f9_aporte.incremento_tiempo_modo_B_vs_A_pct'),
    acuerdos: leerCifra('f9_aporte.acuerdos_modo_B'),
    comparadas: leerCifra('f9_aporte.comparadas_acuerdo_modo_B'),
    tasa: leerCifra('f9_aporte.tasa_acuerdo_modo_B_pct'),
    ciclo,
    umbral,
    proporcionUmbral: leerCifra('f9_completo.ciclo_sobre_umbral_rnf03_pct'),
    f1: f1Estricto ? { estricto: f1Estricto, relajado: f1Relajado, entidades: modoC?.estricto?.support, fuentes: betoMetricas.fuentes } : null,
  };
}

// Proporcion de a respecto del mayor de los dos; las barras nacen siempre en cero.
export function proporcion(valor, maximo) {
  if (typeof valor !== 'number' || typeof maximo !== 'number' || maximo <= 0) return 0;
  return Math.min(1, Math.max(0, valor / maximo));
}
