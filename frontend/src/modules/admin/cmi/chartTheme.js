import { withChartAnimationsV2 } from '../../../v2/motion/chartAnimationsV2';

// V1.1-A1: todos los colores salen de variables CSS de v2-tokens.css (cero literales).
// Canvas no resuelve var(), por eso se lee el valor calculado; si el token falta se prueba
// el token de respaldo y, al final, 'currentcolor'.
function leer(target, name) {
  return getComputedStyle(target).getPropertyValue(name).trim();
}

function cssVar(name, fallbackName) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return `var(${fallbackName || name})`;
  const target = document.querySelector('[data-ui-version]') || document.documentElement;
  return leer(target, name) || (fallbackName && leer(target, fallbackName)) || 'currentcolor';
}

export function getChartTokens(isDark) { // eslint-disable-line no-unused-vars
  return {
    text: cssVar('--v2-tab-text', '--color-ink-black'),
    muted: cssVar('--v2-tab-text-muted', '--color-slate-gray'),
    navy: cssVar('--color-gira-navy', '--v2-seq-navy-5'),
    gold: cssVar('--color-gira-gold', '--v2-seq-gold-1'),
    goldLight: cssVar('--color-gira-gold-light', '--color-gira-gold'),
    ok: cssVar('--v2-tab-ok', '--color-alert-green'),
    warn: cssVar('--v2-tab-warn', '--color-alert-amber'),
    bad: cssVar('--v2-tab-bad', '--color-alert-red'),
    grid: cssVar('--v2-chart-grid', '--color-border'),
    tooltipBg: cssVar('--v2-chart-tooltip-bg', '--color-toast-background'),
    tooltipText: cssVar('--v2-chart-tooltip-text', '--color-alabaster'),
    icBand: cssVar('--v2-chart-band', '--dataops-surface-tint'),
    metaBarBg: cssVar('--v2-chart-meta-bar', '--color-border'),
    surface: cssVar('--v2-tab-surface', '--color-paper-white'),
    border: cssVar('--v2-tab-border', '--color-border'),
    seqNavy: [1, 2, 3, 4, 5].map((n) => cssVar(`--v2-seq-navy-${n}`, '--color-gira-navy')),
    seqGold: [1, 2, 3, 4, 5].map((n) => cssVar(`--v2-seq-gold-${n}`, '--color-gira-gold')),
    divergente: [1, 2, 3, 4, 5, 6, 7].map((n) => cssVar(`--v2-div-${n}`, '--color-slate-gray')),
    categorica: [1, 2, 3, 4, 5, 6].map((n) => cssVar(`--v2-cat-${n}`, '--color-slate-gray')),
  };
}

export function buildChartOptions(isDark, extra = {}) {
  const t = getChartTokens(isDark);
  return withChartAnimationsV2({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top',
        labels: { color: t.muted, font: { family: 'var(--font-sohne)', size: 11 } },
      },
      tooltip: {
        backgroundColor: t.tooltipBg,
        titleColor: t.tooltipText,
        bodyColor: t.tooltipText,
        padding: 10,
        borderRadius: 8,
      },
      ...(extra.plugins || {}),
    },
    scales: {
      x: { grid: { color: t.grid }, ticks: { color: t.muted, font: { family: 'var(--font-sohne)', size: 10 } } },
      y: { grid: { color: t.grid }, ticks: { color: t.muted, font: { family: 'var(--font-sohne)', size: 10 } } },
      ...(extra.scales || {}),
    },
    ...extra,
  });
}
