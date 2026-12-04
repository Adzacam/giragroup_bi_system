import React, { useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import '../perspectiva/chartRegistro';
import { EstadoVacio } from '../../../../components/tablero';
import { useTheme } from '../../../../context/ThemeContext';
import { getChartTokens, buildChartOptions } from '../chartTheme';
import { SEMAFORO, fmtValor, fmtDelta } from '../cmiFormat';
import { conAlfa } from './util';

// Solo hay evolución por gestión: el endpoint /historial es anual. Si el backend publica una serie mensual
// por KPI (campo `serie_mensual`), añadirla aquí como segundo selector; hasta entonces se omite.

/** Pestaña Evolución: línea por gestión con meta y bandas de umbral, más tabla de valores. */
export default function EvolucionKpi({ kpi, serie }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const puntos = serie.filter((s) => s.valor !== null && s.valor !== undefined);

  const { data, options } = useMemo(() => {
    const t = getChartTokens(isDark);
    const etiquetas = serie.map((s) => String(s.gestion));
    const constante = (v) => etiquetas.map(() => v);
    const verde = kpi.umbral_verde; const ambar = kpi.umbral_ambar;
    const hayBandas = verde != null && ambar != null;
    const min = kpi.sentido === 'MIN';
    const datasets = [];
    if (hayBandas) {
      // MAX: verde arriba de umbral_verde, ámbar entre ambos. MIN: al revés (verde por debajo).
      datasets.push({
        label: 'Zona en meta', data: constante(verde), borderWidth: 0, pointRadius: 0, order: 5,
        fill: min ? 'start' : 'end', backgroundColor: conAlfa(t.ok, 0.14),
      });
      datasets.push({
        label: 'Zona en alerta', data: constante(ambar), borderWidth: 0, pointRadius: 0, order: 6,
        fill: '-1', backgroundColor: conAlfa(t.warn, 0.16),
      });
    }
    if (serie.some((s) => s.meta != null)) {
      datasets.push({
        label: 'Meta', data: serie.map((s) => s.meta ?? null), borderColor: t.muted, borderDash: [6, 4],
        borderWidth: 1.5, pointRadius: 0, fill: false, spanGaps: true, order: 2,
      });
    }
    datasets.push({
      label: 'Valor', data: serie.map((s) => s.valor ?? null), borderColor: t.gold, backgroundColor: t.gold,
      borderWidth: 2.5, tension: 0.25, fill: false, spanGaps: false, order: 1,
      pointRadius: 5, pointHoverRadius: 7,
      pointBackgroundColor: serie.map((s) => (s.valor == null ? t.muted : ({ VERDE: t.ok, AMBAR: t.warn, ROJO: t.bad }[s.semaforo] || t.gold))),
    });
    const opts = buildChartOptions(isDark, {
      plugins: {
        legend: { position: 'bottom', labels: { color: t.muted, font: { size: 11 } } },
        tooltip: {
          backgroundColor: t.tooltipBg, titleColor: t.tooltipText, bodyColor: t.tooltipText, padding: 10,
          callbacks: { label: (c) => `${c.dataset.label}: ${fmtValor(c.parsed.y, kpi.unidad)}` },
        },
      },
      scales: {
        x: { grid: { color: t.grid }, ticks: { color: t.muted } },
        y: { grid: { color: t.grid }, ticks: { color: t.muted, callback: (v) => fmtValor(v, kpi.unidad, { compacto: true }) } },
      },
    });
    return { data: { labels: etiquetas, datasets }, options: opts };
  }, [serie, kpi, isDark]);

  if (puntos.length < 2) {
    return (
      <EstadoVacio
        titulo="Evolución no disponible"
        motivo="Se necesitan al menos dos gestiones con dato para dibujar la evolución."
        accion="Cargue las gestiones anteriores en la fuente del indicador."
      />
    );
  }
  return (
    <div className="drill-evolucion">
      <div className="drill-evolucion__chart" role="img"
        aria-label={`Evolución de ${kpi.nombre} de ${puntos[0].gestion} a ${puntos[puntos.length - 1].gestion}`}>
        <Line data={data} options={options} />
      </div>
      <div className="drill-tabla-wrap">
        <table className="drill-tabla" aria-label={`Valores por gestión de ${kpi.nombre}`}>
          <thead>
            <tr><th scope="col">Gestión</th><th scope="col" className="drill-num">Valor</th><th scope="col" className="drill-num">Meta</th><th scope="col" className="drill-num">Cambio</th><th scope="col">Estado</th></tr>
          </thead>
          <tbody>
            {[...serie].reverse().map((s) => {
              const i = serie.findIndex((x) => x.gestion === s.gestion);
              const previo = serie.slice(0, i).reverse().find((x) => x.valor != null);
              const cambio = s.valor != null && previo ? s.valor - previo.valor : null;
              const sem = SEMAFORO[s.semaforo] || SEMAFORO.SIN_UMBRAL;
              return (
                <tr key={s.gestion}>
                  <td>{s.gestion}</td>
                  <td className="drill-num">
                    {fmtValor(s.valor, kpi.unidad)}
                    {s.n_respuestas != null && <span className="drill-sub">n = {Number(s.n_respuestas).toLocaleString('es-BO')} resp.</span>}
                  </td>
                  <td className="drill-num">{s.meta == null ? 'No definida' : fmtValor(s.meta, kpi.unidad)}</td>
                  <td className="drill-num">{fmtDelta(cambio, kpi.unidad) || '—'}</td>
                  <td><i className="cmi-dot" style={{ background: sem.color }} aria-hidden="true" /> {s.valor == null ? 'Sin dato' : sem.label}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
