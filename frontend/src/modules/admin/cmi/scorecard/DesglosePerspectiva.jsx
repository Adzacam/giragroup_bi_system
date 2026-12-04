import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Bar } from 'react-chartjs-2';
import cmiApi from '../../../../api/cmiApi';
import { useTheme } from '../../../../context/ThemeContext';
import { GlosarioContextual } from '../../../../components/tablero/glosario';
import { SEMAFORO, bandaIndice } from '../cmiFormat';
import { getChartTokens, buildChartOptions } from '../chartTheme';
import { CHART_PLUGINS_V2 } from '../../../../v2/motion/chartAnimationsV2';
import ChartRevealV2 from '../../../../v2/motion/ChartRevealV2';
import AnimatedNumberV2 from '../../../../v2/motion/AnimatedNumberV2';
import { avance } from './TarjetaKpi';
import GraficoPersonalizadoBody from './GraficoPersonalizadoBody';
import KpisPersonalizadosSection from './KpisPersonalizadosSection';
import FilaKpisPerspectiva from '../perspectiva/FilaKpisPerspectiva';
import GraficasPerspectiva from '../perspectiva/GraficasPerspectiva';
import { etiquetaMultilinea } from '../perspectiva/util';
import '../perspectiva/perspectiva.css';

const CHIPS = [
  ['TODOS', 'Todos'],
  ['VERDE', 'En meta'],
  ['AMBAR', 'En alerta'],
  ['ROJO', 'Crítico'],
  ['SIN_DATO', 'Sin dato'],
];

export default function DesglosePerspectiva({ perspectiva, gestion, onVolver, onAbrirKpi, customChartsSlot = null }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const tokens = useMemo(() => getChartTokens(isDark), [isDark]);

  const [chip, setChip] = useState('TODOS');
  const [orden, setOrden] = useState('indicador');

  const { data: detalle, isLoading: loadingDet } = useQuery({
    queryKey: ['cmi', 'persp-detalle', perspectiva.codigo, gestion],
    queryFn: () => cmiApi.getDetallePerspectiva(perspectiva.codigo, gestion),
    staleTime: 60_000,
  });

  const kpisFiltrados = useMemo(() => (
    perspectiva.kpis
      .filter((k) => {
        if (chip === 'SIN_DATO') return k.valor === null;
        if (chip !== 'TODOS') return k.valor !== null && k.semaforo === chip;
        return true;
      })
      .sort((a, b) => {
        if (orden === 'nombre') return a.nombre.localeCompare(b.nombre, 'es');
        if (orden === 'brecha') return (avance(a) ?? 2) - (avance(b) ?? 2);
        return (a.orden ?? 0) - (b.orden ?? 0) || a.codigo.localeCompare(b.codigo, 'es');
      })
  ), [perspectiva.kpis, chip, orden]);

  const conAvance = useMemo(() => perspectiva.kpis.filter((k) => avance(k) !== null), [perspectiva.kpis]);
  const chartAvance = useMemo(() => {
    if (!conAvance.length) return null;
    return {
      labels: conAvance.map((k) => etiquetaMultilinea(k.nombre, 18)),
      datasets: [{
        label: '% Avance a meta',
        data: conAvance.map((k) => Math.round(avance(k) * 100)),
        backgroundColor: conAvance.map((k) => (k.semaforo === 'VERDE' ? tokens.ok : k.semaforo === 'AMBAR' ? tokens.gold : tokens.bad)),
        borderRadius: 6,
      }],
    };
  }, [conAvance, tokens]);

  const series = detalle?.series || {};
  const chartOpts = useMemo(() => buildChartOptions(isDark), [isDark]);
  const pctOpts = useMemo(() => buildChartOptions(isDark, {
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          title: (items) => conAvance[items[0]?.dataIndex]?.nombre ?? '',
          label: (c) => {
            const k = conAvance[c.dataIndex];
            return `${c.parsed.y} % de la meta${k ? ` (valor ${k.valor}, meta ${k.meta})` : ''}`;
          },
        },
      },
    },
    scales: {
      x: { grid: { color: tokens.grid }, ticks: { color: tokens.muted, font: { size: 10 } } },
      y: { min: 0, max: 110, grid: { color: tokens.grid }, ticks: { color: tokens.muted, font: { size: 10 } } },
    },
  }), [isDark, tokens, conAvance]);

  const banda = bandaIndice(perspectiva.indice);
  return (
    <section className="cmi-drill-wrap" id={`cmi-${perspectiva.codigo}`} aria-labelledby="cmi-drill-title">
      <div className="cmi-drill-top">
        <button type="button" className="cmi-btn" onClick={onVolver}>
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Volver a vista general</span>
        </button>
        <div className="cmi-section-meta">
          <i className="cmi-dot" style={{ background: SEMAFORO[banda].color }} />
          <span>Índice</span>
          <span className="cmi-num">{perspectiva.indice !== null ? <AnimatedNumberV2 value={perspectiva.indice} /> : '—'}</span>
        </div>
      </div>

      <header className="cmi-drill-head">
        <div className="cmi-eyebrow">Perspectiva · peso {perspectiva.peso} %</div>
        <div className="pv-titulo">
          <h2 id="cmi-drill-title">{perspectiva.nombre}</h2>
          <GlosarioContextual seccion={perspectiva.codigo} titulo={perspectiva.nombre} />
        </div>
        <p><strong>Objetivo:</strong> {perspectiva.objetivo}</p>
        {perspectiva.pregunta && <p className="pv-pregunta"><strong>Pregunta estratégica:</strong> {perspectiva.pregunta}</p>}
      </header>

      <div className="cmi-filter-bar" role="region" aria-label="Filtros de indicadores">
        <div className="cmi-chip-group" role="group" aria-label="Filtrar por semáforo">
          {CHIPS.map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              className={`cmi-filter-chip ${chip === val ? 'is-active' : ''}`}
              aria-pressed={chip === val}
              onClick={() => setChip(val)}
            >
              {lbl}
            </button>
          ))}
        </div>
        <select
          className="cmi-input cmi-select-compact"
          aria-label="Ordenar indicadores"
          value={orden}
          onChange={(e) => setOrden(e.target.value)}
        >
          <option value="indicador">Orden: Indicador</option>
          <option value="brecha">Orden: Mayor brecha</option>
          <option value="nombre">Orden: Nombre</option>
        </select>
      </div>

      {kpisFiltrados.length === 0 ? (
        <div className="cmi-card cmi-empty">Ningún indicador coincide con los filtros seleccionados.</div>
      ) : (
        <FilaKpisPerspectiva kpis={kpisFiltrados} onAbrirKpi={onAbrirKpi} />
      )}

      <div className="pv-titulo">
        <h3 className="cmi-eyebrow" style={{ margin: 0 }}>Analítica de la perspectiva</h3>
        <GlosarioContextual seccion="desglose" titulo="Analítica de la perspectiva" />
      </div>

      <div className="cmi-drill-charts">
        <GraficasPerspectiva
          codigo={perspectiva.codigo}
          gestion={gestion}
          series={series}
          cargando={loadingDet}
          tokens={tokens}
          isDark={isDark}
        />

        <article className="cmi-card cmi-ov-card">
          <span className="cmi-eyebrow">Cumplimiento relativo</span>
          <h3>Avance a meta de sus KPI (%)</h3>
          <div className="cmi-ov-chart">
            {chartAvance ? (
              <ChartRevealV2>
                <Bar data={chartAvance} options={pctOpts} plugins={CHART_PLUGINS_V2} />
              </ChartRevealV2>
            ) : (
              <div className="cmi-pred-empty">No hay indicadores con meta y dato en esta gestión.</div>
            )}
          </div>
        </article>

        {customChartsSlot}

        {(detalle?.graficos_personalizados || []).map((g) => (
          <article key={g.id} className="cmi-card cmi-ov-card">
            <span className="cmi-eyebrow">Gráfica personalizada</span>
            <h3>{g.titulo}</h3>
            <div className="cmi-ov-chart">
              <GraficoPersonalizadoBody
                tipo={g.tipo_grafico}
                titulo={g.titulo}
                filas={g.datos?.filas}
                tokens={tokens}
                chartOpts={chartOpts}
              />
            </div>
          </article>
        ))}
      </div>

      <KpisPersonalizadosSection items={detalle?.kpis_personalizados} />
    </section>
  );
}
