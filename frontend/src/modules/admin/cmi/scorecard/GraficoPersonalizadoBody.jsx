import React from 'react';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import '../perspectiva/chartRegistro';
import { CHART_PLUGINS_V2 } from '../../../../v2/motion/chartAnimationsV2';
import ChartRevealV2 from '../../../../v2/motion/ChartRevealV2';

export default function GraficoPersonalizadoBody({ tipo, titulo, filas, tokens, chartOpts }) {
  const visibles = (filas || []).filter((f) => !f.oculto);
  if (!visibles.length) {
    return <div className="cmi-pred-empty">Sin grupos con n ≥ 5 registros para mostrar.</div>;
  }

  if (tipo === 'table') {
    return (
      <div tabIndex={0} role="region" aria-label={titulo} className="cmi-table-wrap" style={{ maxHeight: 240, overflow: 'auto' }}>
        <table className="cmi-table">
          <thead>
            <tr>
              <th scope="col">Categoría</th>
              <th scope="col" className="num-col">Valor</th>
              <th scope="col" className="num-col">Registros</th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((f, idx) => (
              <tr key={idx}>
                <th scope="row" style={{ fontWeight: 500, textAlign: 'left' }}>{f.etiqueta}</th>
                <td className="num-col">{f.valor ?? '—'}</td>
                <td className="num-col">{f.n_registros}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const isArea = tipo === 'area';
  const isLine = tipo === 'line' || isArea;
  const data = {
    labels: visibles.map((f) => f.etiqueta),
    datasets: [{
      label: titulo,
      data: visibles.map((f) => f.valor ?? 0),
      backgroundColor: tipo === 'doughnut'
        ? [tokens.navy, tokens.gold, tokens.ok, tokens.bad]
        : (isArea ? tokens.icBand : tokens.gold),
      borderColor: isLine ? tokens.gold : undefined,
      borderWidth: isLine ? 2 : 0,
      fill: isArea,
      tension: isLine ? 0.3 : 0,
      borderRadius: tipo === 'bar' ? 6 : 0,
    }],
  };

  const total = data.datasets[0].data.reduce((s, v) => s + (Number(v) || 0), 0);
  const opciones = {
    ...chartOpts,
    plugins: {
      ...(chartOpts?.plugins || {}),
      tooltip: {
        ...(chartOpts?.plugins?.tooltip || {}),
        callbacks: {
          label: (c) => {
            const v = c.parsed?.y ?? c.parsed;
            const pct = total > 0 ? ` (${((Number(v) / total) * 100).toFixed(1).replace('.', ',')} %)` : '';
            return `${c.label}: ${v}${pct}`;
          },
        },
      },
    },
  };

  return (
    <ChartRevealV2>
      {tipo === 'doughnut' && (
        <Doughnut data={data} options={{ responsive: true, maintainAspectRatio: false, plugins: opciones.plugins }} plugins={CHART_PLUGINS_V2} />
      )}
      {isLine && (
        <Line data={data} options={opciones} plugins={CHART_PLUGINS_V2} />
      )}
      {tipo === 'bar' && (
        <Bar data={data} options={opciones} plugins={CHART_PLUGINS_V2} />
      )}
    </ChartRevealV2>
  );
}
