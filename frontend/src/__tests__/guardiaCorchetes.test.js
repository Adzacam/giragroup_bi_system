// PRUEBA GUARDIA (F14-B2): falla si reaparecen corchetes o paréntesis decorativos
// en el texto visible del frontend. Recorre frontend/src (sin __tests__) y busca
// patrones concretos; no intenta interpretar el código.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Patrones de texto visible que no deben reaparecer.
const PATRONES = [
  { nombre: 'plural (s)', re: /[A-Za-zÁÉÍÓÚáéíóúñÑ]\((?:s|es)\)(?=\s|$|[.,:;/<])/ },
  { nombre: 'paréntesis vacíos tras palabra', re: /[A-Za-zÁÉÍÓÚáéíóúñÑ]\s\(\s*\)\s*(?:<|$|\{)/ },
  { nombre: 'corchetes vacíos pegados a una palabra', re: /[A-Za-zÁÉÍÓÚáéíóúñÑ]\[\s*\]/ },
  { nombre: 'etiqueta de color entre corchetes', re: /\[(?:ROJO|ÁMBAR|AMBAR|VERDE)/ },
  { nombre: 'prefijo GIRAGROUP entre corchetes', re: /\[GIRAGROUP\]/ },
  { nombre: 'corchetes alrededor de una expresión', re: /\[\{[A-Za-z_$.?!0-9\[\]]+\}\]/ },
  { nombre: 'botón entre corchetes', re: /\[(?:Ver|Exportar)\s[^\]]*\]/ },
  { nombre: 'acción de auditoría entre corchetes', re: /\[(?:REVELACION_PII|HITL_RESOLUCION_INDIVIDUAL|PREPARACION_REVISION|INGESTA)\]/ },
];

// Casos conservados a propósito (CSV F14-B2, decisión «conservar»).
const CONSERVADOS = [
  // Marcador real de censura en la descripción de reportes (decidir con Lean).
  { archivo: 'modules/reports/CentroReportes.jsx', texto: '[RESTRINGIDO]' },
  // Notación explicada al usuario: «Valores entre corchetes [valor]».
  { archivo: 'modules/academic/RendimientoAlertas.jsx', texto: '[valor]' },
  // Clave de detección de cabecera, no texto visible (CSV: conservar).
  { archivo: 'utils/fileTypeDetector.js', texto: "'apellido(s)'" },
];

function listarFuentes(dir, salida = []) {
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entrada.name === '__tests__') continue;
    const ruta = path.join(dir, entrada.name);
    if (entrada.isDirectory()) listarFuentes(ruta, salida);
    else if (/\.(jsx?|tsx?)$/.test(entrada.name)) salida.push(ruta);
  }
  return salida;
}

function hallazgos() {
  const encontrados = [];
  for (const ruta of listarFuentes(RAIZ_SRC)) {
    const rel = path.relative(RAIZ_SRC, ruta).split(path.sep).join('/');
    const lineas = fs.readFileSync(ruta, 'utf-8').split(/\r?\n/);
    lineas.forEach((linea, i) => {
      const limpia = linea.trim();
      // Comentarios de código (JSDoc o //) no son texto visible.
      if (limpia.startsWith('//') || limpia.startsWith('*') || limpia.startsWith('/*')) return;
      for (const { nombre, re } of PATRONES) {
        if (!re.test(linea)) continue;
        const permitido = CONSERVADOS.some((c) => c.archivo === rel && linea.includes(c.texto));
        if (!permitido) encontrados.push(`${rel}:${i + 1} [${nombre}] ${linea.trim().slice(0, 120)}`);
      }
    });
  }
  return encontrados;
}

describe('guardia de corchetes decorativos (F14-B2)', () => {
  it('no reaparecen corchetes, paréntesis (s)/(es) ni etiquetas decorativas en frontend/src', () => {
    expect(hallazgos()).toEqual([]);
  });

  it('detecta un caso de control (el patrón sí se reconoce)', () => {
    expect(PATRONES.some((p) => p.re.test('Se quitarán 3 archivo(s) pendientes'))).toBe(true);
    expect(PATRONES.some((p) => p.re.test('(s) => s.id === 1'))).toBe(false);
    expect(PATRONES.some((p) => p.re.test('[{item.cuotas_mora}]'))).toBe(true);
    expect(PATRONES.some((p) => p.re.test('Ver campos ()'))).toBe(true);
    expect(PATRONES.some((p) => p.re.test('const x = [];'))).toBe(false);
  });
});
