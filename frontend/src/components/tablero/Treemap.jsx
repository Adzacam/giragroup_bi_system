import React, { useEffect, useRef, useState } from 'react';
import { Chart, LinearScale, Tooltip } from 'chart.js';
import { TreemapController, TreemapElement } from 'chartjs-chart-treemap';
import { getChartTokens } from '../../modules/admin/cmi/chartTheme';
import { formatearNumero } from './formato';

// El controlador treemap usa escalas lineales internas: sin LinearScale registrada, Chart.js lanza al crear el gráfico.
Chart.register(LinearScale, Tooltip, TreemapController, TreemapElement);

/**
 * Treemap de top N (chartjs-chart-treemap, D-B3). items: [{ nombre, valor }].
 * Los nombres completos y valores van también en una lista bajo el gráfico (el lienzo recorta lo que no cabe);
 * el tooltip del gráfico muestra el nombre entero. Sin canvas (p. ej. jsdom) solo se muestra la lista.
 */
export default function Treemap({ nombre, items = [], n = 10, unidad = 'numero', decimales, alto = 260, className = '' }) {
  const canvasRef = useRef(null);
  const [tema, setTema] = useState(() => (typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') : null));
  const top = [...items].sort((a, b) => b.valor - a.valor).slice(0, n);

  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    const obs = new MutationObserver(() => setTema(document.documentElement.getAttribute('data-theme')));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !top.length) return undefined;
    let ctx = null;
    try { ctx = canvas.getContext('2d'); } catch { ctx = null; }
    if (!ctx) return undefined;
    const t = getChartTokens(tema === 'dark');
    const escala = t.seqNavy.slice(1);
    const max = Math.max(...top.map((i) => i.valor));
    let grafico = null;
    try {
    grafico = new Chart(ctx, {
      type: 'treemap',
      data: {
        datasets: [{
          label: nombre,
          tree: top,
          key: 'valor',
          spacing: 1,
          borderWidth: 1,
          borderColor: t.surface,
          backgroundColor: (c) => {
            const v = c.raw?.v ?? 0;
            return escala[Math.min(escala.length - 1, Math.floor((v / max) * escala.length))] ?? escala[0];
          },
          labels: {
            display: true,
            color: t.surface,
            font: { size: 11 },
            overflow: 'hidden',
            formatter: (c) => [c.raw?._data?.nombre ?? '', formatearNumero(c.raw?.v, { unidad, decimales })],
          },
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: t.tooltipBg, titleColor: t.tooltipText, bodyColor: t.tooltipText,
            callbacks: {
              title: (items2) => items2[0]?.raw?._data?.nombre ?? '',
              label: (c) => formatearNumero(c.raw?.v, { unidad, decimales }),
            },
          },
        },
      },
    });
    } catch (e) {
      // Un fallo del lienzo no tumba la vista: queda la lista con nombres y valores debajo.
      console.warn('Treemap: no se pudo dibujar el gráfico; se muestra la lista.', e);
      return undefined;
    }
    return () => grafico?.destroy();
  }, [top.map((i) => `${i.nombre}:${i.valor}`).join('|'), tema, nombre, unidad, decimales]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <figure className={`tb-treemap ${className}`.trim()} aria-label={nombre}>
      {nombre && <figcaption className="tb-fig-titulo">{nombre}</figcaption>}
      <div className="tb-treemap__lienzo" style={{ height: alto }}>
        <canvas ref={canvasRef} role="img" aria-label={`Treemap de ${nombre}: ${top.map((i) => i.nombre).join(', ')}`} />
      </div>
      <ol className="tb-treemap__lista">
        {top.map((i) => <li key={i.nombre}>{i.nombre}: <strong>{formatearNumero(i.valor, { unidad, decimales })}</strong></li>)}
      </ol>
    </figure>
  );
}
