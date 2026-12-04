import { academicApi } from '../../../api/academicApi';
import { maskCiCliente } from '../../../utils/censura';
import { armarParams } from './reglas';

const CABECERAS = [
  'ID_ESTUDIANTE', 'CI', 'ESTUDIANTE', 'PROGRAMA', 'MODULO', 'DOCENTE', 'PERIODO', 'PROMEDIO_NOTAS',
  'INCUMPLIMIENTO_PCT', 'CUOTAS_MORA', 'DEUDA_MORA_BS', 'TAG_REGLAS', 'PRIORIDAD',
];
const escapar = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** CSV de las alertas: la CI sale enmascarada (idempotente) y el nombre tal como lo entrega el servicio (ya censurado). */
export function construirCsv(filas) {
  const lineas = filas.map((e) => [
    e.id_estudiante, maskCiCliente(e.ci), e.nombre_enmascarado || e.nombre_completo, e.programa, e.modulo, e.docente, e.periodo,
    e.promedio_notas !== null && e.promedio_notas !== undefined ? e.promedio_notas.toFixed(1) : 'N/D',
    Number(e.incumplimiento_pct || 0).toFixed(1), e.cuotas_mora || 0, Number(e.deuda_mora_bs || 0).toFixed(2), e.tag, e.prioridad,
  ].map(escapar).join(','));
  return ['\uFEFF' + CABECERAS.join(','), ...lineas].join('\n');
}

/** Descarga el listado filtrado completo (hasta 5000 filas) o, si falla, la página visible. */
export async function descargarCsv({ filtros, visibles, total }) {
  let filas = visibles;
  if (total > filas.length) {
    try {
      const todo = await academicApi.getAlertasTempranas(armarParams(filtros, { limit: 5000, offset: 0 }));
      if (todo?.estudiantes?.length) filas = todo.estudiantes;
    } catch (err) {
      console.error('Error al obtener listado completo para CSV:', err);
    }
  }
  if (filas.length === 0) return;
  const blob = new Blob([construirCsv(filas)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `alertas_tempranas_if_then_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
