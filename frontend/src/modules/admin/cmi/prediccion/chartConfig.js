import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { getChartTokens, buildChartOptions } from '../chartTheme';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

export const fmtBs = (v) =>
  v === null || v === undefined || Number.isNaN(Number(v))
    ? '—'
    : Math.round(Number(v)).toLocaleString('es-BO');

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
/** '2027-01' → 'Ene 27' (mismo formato que meses_etiquetas del servicio). */
export function etiquetaMes(periodo) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(periodo));
  return m ? `${MESES[Number(m[2]) - 1]} ${m[1].slice(2)}` : String(periodo);
}

/** Opciones de los gráficos de proyección: la serie inferior de la banda no aparece en la leyenda. */
export function buildPrediccionOptions(isDark) {
  const opts = buildChartOptions(isDark);
  const legend = opts.plugins?.legend || {};
  return {
    ...opts,
    plugins: {
      ...opts.plugins,
      legend: {
        ...legend,
        labels: {
          ...(legend.labels || {}),
          filter: (item, data) => !data?.datasets?.[item.datasetIndex]?.ocultarLeyenda,
        },
      },
    },
  };
}

export function buildCaso1Data(macroData, isDark) {
  const c1 = macroData?.caso1_demanda_global;
  if (!c1) return null;
  const t = getChartTokens(isDark);
  const labels = [...c1.periodos_historicos, ...c1.periodos_proyectados];
  const historicalSeries = [...c1.valores_historicos, ...Array(c1.periodos_proyectados.length).fill(null)];
  const lastHistVal = c1.valores_historicos[c1.valores_historicos.length - 1];
  const hwSeries = [...Array(c1.valores_historicos.length - 1).fill(null), lastHistVal, ...c1.forecast_hw];
  const icUpper = [...Array(c1.valores_historicos.length - 1).fill(null), lastHistVal, ...c1.ic_upper_95];
  const icLower = [...Array(c1.valores_historicos.length - 1).fill(null), lastHistVal, ...c1.ic_lower_95];

  return {
    labels,
    datasets: [
      {
        label: 'Inscritos Históricos',
        data: historicalSeries,
        borderColor: t.navy,
        backgroundColor: t.navy,
        borderWidth: 2.2,
        pointRadius: 2.5,
        tension: 0.2,
      },
      {
        label: 'Proyección Holt-Winters Amortiguado (m=12)',
        data: hwSeries,
        borderColor: t.gold,
        backgroundColor: t.gold,
        borderWidth: 2.6,
        borderDash: [6, 4],
        pointRadius: 4,
        tension: 0.2,
      },
      {
        label: 'Banda de confianza 95 %',
        data: icUpper,
        borderColor: 'transparent',
        backgroundColor: t.icBand,
        pointRadius: 0,
        fill: '+1',
      },
      {
        label: 'Banda de confianza 95 % (inferior, ŷ ≥ 0)',
        data: icLower,
        borderColor: 'transparent',
        backgroundColor: t.icBand,
        pointRadius: 0,
        fill: false,
        ocultarLeyenda: true,
      },
      {
        label: 'Tendencia OLS Indicativa',
        data: c1.recta_ols_full || [],
        borderColor: t.ok,
        borderWidth: 1.6,
        pointRadius: 0,
        borderDash: [2, 3],
        fill: false,
      },
    ],
  };
}

export function buildCaso3Data(macroData, isDark) {
  const c3 = macroData?.caso3_metas_mensuales;
  if (!c3) return null;
  const t = getChartTokens(isDark);
  const base = c3.meses_etiquetas || [];
  const proy = c3.proyecciones_hw || [];
  const pad = Array(base.length).fill(null);
  const bandaProy = (campo) => [...pad, ...proy.map((p) => p[campo] ?? null)];
  const proyDatasets = proy.length ? [
    {
      type: 'line',
      label: 'Proyección Holt-Winters (Bs)',
      data: [...pad, ...proy.map((p) => p.monto_proyectado_bs)],
      borderColor: t.gold,
      backgroundColor: t.gold,
      borderWidth: 2.4,
      borderDash: [6, 4],
      pointRadius: 3,
      tension: 0.2,
    },
    {
      type: 'line',
      label: 'Banda de confianza 95 %',
      data: bandaProy('ic95_upper'),
      borderColor: 'transparent',
      backgroundColor: t.icBand,
      pointRadius: 0,
      fill: '+1',
    },
    {
      type: 'line',
      label: 'Banda de confianza 95 % (inferior)',
      data: bandaProy('ic95_lower'),
      borderColor: 'transparent',
      backgroundColor: t.icBand,
      pointRadius: 0,
      fill: false,
      ocultarLeyenda: true,
    },
  ] : [];
  return {
    labels: [...base, ...proy.map((p) => etiquetaMes(p.periodo))],
    datasets: [
      {
        type: 'bar',
        label: 'Meta Presupuestaria de Catálogo (Bs)',
        data: c3.meta_catalogo_bs,
        backgroundColor: t.metaBarBg,
        borderColor: t.navy,
        borderWidth: 1,
        borderRadius: 6,
      },
      {
        type: 'line',
        label: 'Recaudación Ejecutada Real (Bs)',
        data: c3.ejecutado_real_bs,
        borderColor: isDark ? t.goldLight : t.navy,
        backgroundColor: isDark ? t.goldLight : t.navy,
        borderWidth: 2.4,
        pointRadius: 3,
        tension: 0.2,
      },
      ...proyDatasets,
    ],
  };
}

export function buildCaso4Data(macroData, isDark) {
  const c4 = macroData?.caso4_metas_anuales;
  if (!c4) return null;
  const t = getChartTokens(isDark);
  const hist = c4.valores_historicos_bs || [];
  const proy = c4.proyecciones_ols || [];
  if (hist.length === 0 && proy.length === 0) return null;
  const labels = [...(c4.anios_historicos || []).map(String), ...proy.map((p) => `${p.periodo} (Proy OLS)`)];
  const histData = [...hist, ...Array(proy.length).fill(null)];
  const proyData = hist.length
    ? [...Array(hist.length - 1).fill(null), hist[hist.length - 1], ...proy.map((p) => p.monto_proyectado_bs)]
    : proy.map((p) => p.monto_proyectado_bs);

  const bandaCampo = (campo) => (hist.length
    ? [...Array(hist.length - 1).fill(null), hist[hist.length - 1], ...proy.map((p) => p[campo] ?? null)]
    : proy.map((p) => p[campo] ?? null));
  const hayBanda = proy.some((p) => p.ic_upper != null && p.ic_lower != null);
  const banda = hayBanda ? [
    {
      label: 'Banda indicativa (solo descriptiva)',
      data: bandaCampo('ic_upper'),
      borderColor: 'transparent',
      backgroundColor: t.icBand,
      pointRadius: 0,
      fill: '+1',
    },
    {
      label: 'Banda indicativa (inferior)',
      data: bandaCampo('ic_lower'),
      borderColor: 'transparent',
      backgroundColor: t.icBand,
      pointRadius: 0,
      fill: false,
      ocultarLeyenda: true,
    },
  ] : [];
  return {
    labels,
    datasets: [
      {
        label: 'Recaudación Anual Real (Bs)',
        data: histData,
        borderColor: t.navy,
        backgroundColor: t.navy,
        borderWidth: 2.6,
        pointRadius: 5,
      },
      {
        label: 'Tendencia Lineal OLS (Bs)',
        data: proyData,
        borderColor: t.gold,
        backgroundColor: t.gold,
        borderWidth: 2.6,
        borderDash: [5, 4],
        pointRadius: 5,
      },
      ...banda,
    ],
  };
}

export { buildChartOptions };
