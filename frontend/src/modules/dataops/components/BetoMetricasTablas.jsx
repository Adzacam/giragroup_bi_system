import React from 'react';

const NOTA = { fontSize: 12, color: 'var(--color-slate-gray)', margin: '8px 0 0', lineHeight: 1.45 };

export function fmtPct(val, decimals = 2) {
  if (typeof val !== 'number' || Number.isNaN(val)) return 'Sin dato';
  return `${(val * 100).toLocaleString('es-BO', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} %`;
}

export function fmtNum(val, decimals = 4) {
  if (typeof val !== 'number' || Number.isNaN(val)) return 'Sin dato';
  return val.toLocaleString('es-BO', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function fmtInt(val) {
  if (typeof val !== 'number' || Number.isNaN(val)) return 'Sin dato';
  return val.toLocaleString('es-BO');
}

const ORDEN_TIPOS = ['MODULO', 'PER_DOCENTE', 'PER_ESTUDIANTE', 'PROGRAMA'];

// Normaliza las dos formas del JSON de GET /metricas: la de la tesis (por_tipo_estricto)
// y la de un candidato entrenado (gold_510.por_clase, con "f1-score").
export function filasPorTipo(metricas) {
  const m = metricas?.metricas || metricas || {};
  let filas = [];
  if (m.por_tipo_estricto) {
    filas = Object.entries(m.por_tipo_estricto).map(([clase, r]) => ({
      clase, support: r.support, precision: r.precision, recall: r.recall, f1_estricto: r.f1,
    }));
  } else if (m.gold_510?.por_clase) {
    filas = Object.entries(m.gold_510.por_clase).map(([clase, r]) => ({
      clase, support: r.support, precision: r.precision, recall: r.recall, f1_estricto: r['f1-score'] ?? r.f1,
    }));
  }
  const pos = (c) => (ORDEN_TIPOS.includes(c) ? ORDEN_TIPOS.indexOf(c) : 99);
  return filas.sort((a, b) => pos(a.clase) - pos(b.clase));
}

// Tabla única del modal: qué tan bien lee BETO cada tipo de dato, con los datos de la versión activa.
// La matriz de confusión, la curva por época y la ablación quedan en docs/mediciones/.
export default function BetoMetricasTablas({ porClase = [], versionActiva = null, f1Activa = null, f1Tesis = null, versionTesis = 'beto-v2' }) {
  const hayLinea = typeof f1Activa === 'number' && typeof f1Tesis === 'number';
  return (
    <div className="floating-artifact" style={{ padding: 16, marginBottom: 16 }}>
      <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>Precisión por tipo de dato, conjunto gold_510</h3>
      {versionActiva && <p style={{ ...NOTA, margin: '0 0 8px' }}>Versión medida: <strong>{versionActiva}</strong>.</p>}
      {porClase.length === 0 ? (
        <p style={NOTA}>Sin datos de precisión por tipo para esta versión.</p>
      ) : (
        <div style={{ overflowX: 'auto' }} tabIndex={0} role="region" aria-label="Precisión por tipo de dato">
          <table className="dataops-table" style={{ width: '100%', textAlign: 'left', fontSize: 12 }}>
            <thead>
              <tr><th>Tipo de dato</th><th>Ejemplos</th><th>Precisión</th><th>Recall</th><th>F1 estricto</th></tr>
            </thead>
            <tbody>
              {porClase.map((row) => (
                <tr key={row.clase}>
                  <td><strong>{row.clase}</strong></td>
                  <td>{fmtInt(row.support)}</td>
                  <td>{fmtPct(row.precision)}</td>
                  <td>{fmtPct(row.recall)}</td>
                  <td><strong>{fmtPct(row.f1_estricto)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hayLinea && (
        <p style={{ ...NOTA, fontWeight: 600 }}>
          F1 estricto: activa {fmtPct(f1Activa)} · tesis ({versionTesis}) {fmtPct(f1Tesis)}
        </p>
      )}
      <p style={NOTA}>
        Qué significa: la precisión indica cuántos datos que BETO marcó eran correctos; el recall, cuántos de los datos reales encontró.
      </p>
    </div>
  );
}
