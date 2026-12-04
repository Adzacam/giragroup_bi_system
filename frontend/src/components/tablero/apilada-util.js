export { NAVY } from './formato';
export const formatearPct = (p, d = 1) => `${new Intl.NumberFormat('es', { minimumFractionDigits: d, maximumFractionDigits: d }).format(p)} %`;
