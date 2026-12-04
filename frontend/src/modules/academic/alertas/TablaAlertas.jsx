import React from 'react';
import Paginacion from '../../../components/shared/Paginacion';
import ResponsiveTable from '../../../components/shared/ResponsiveTable';
import CampoCensurado from '../../../components/shared/CampoCensurado';
import { FILAS_POR_PAGINA } from '../../../hooks/usePaginacion';
import { maskCiCliente } from '../../../utils/censura';
import { formatearNumero } from '../../../components/tablero';
import { mascaraNombre } from '../../finance/cartera/utilCartera';
import { BotonCsv } from './ExportarAlertas';

const maskCi = maskCiCliente;

// Marca la celda que activó la regla (la condición va en el valor, no solo en el color).
const Disparo = ({ activo, tono, children }) => (activo
  ? <span className={`al-disparo al-disparo--${tono}`}>{children}</span>
  : <span className="al-sin-disparo">{children}</span>);

const claseTag = (tag) => (tag?.includes('+') ? 'al-tag al-tag--critica' : tag === 'F' ? 'al-tag al-tag--warn' : 'al-tag al-tag--bad');

/** Tabla nominal de intervención: paginada en el servidor; cédula y nombre siempre censurados (revelación auditada). */
export default function TablaAlertas({ alertas, revelador }) {
  const { estudiantes, selectedStudentId, pagina, totalPaginas, total } = alertas;
  return (
    <section className="fa-bloque" aria-label="Tabla nominal de intervención">
      <div className="fa-bloque__titulo al-tabla__cab">
        <h3>Tabla nominal de intervención (estudiantes en alerta)</h3>
        <span className="al-total">{formatearNumero(total)} registros en alerta</span>
      </div>
      <p className="fa-nota">
        Los valores resaltados, como{' '}
        <code className="al-codigo">
          [valor]
        </code>
        , indican la condición exacta que activó el umbral determinístico IF/THEN.
      </p>
      <ResponsiveTable className="heavy-section-deferred">
        <table className="steep-table">
          <thead>
            <tr>
              <th>CI</th>
              <th>Estudiante</th>
              <th>Programa / módulo</th>
              <th className="al-centro">Prom. notas</th>
              <th className="al-centro">% incumpl.</th>
              <th className="al-centro">Mora</th>
              <th className="al-centro">Tag</th>
              <th className="al-der">Acción</th>
            </tr>
          </thead>
          <tbody>
            {estudiantes.length === 0 ? (
              <tr>
                <td colSpan="8" className="al-vacio">
                  No se encontraron estudiantes que disparen las reglas determinísticas con los filtros seleccionados.
                </td>
              </tr>
            ) : estudiantes.map((est) => {
              const prom = est.promedio_notas !== null && est.promedio_notas !== undefined ? Number(est.promedio_notas).toFixed(1) : 'N/D';
              return (
                <tr key={est.id_estudiante} className={`al-fila${selectedStudentId === est.id_estudiante ? ' is-activa' : ''}`} onClick={() => alertas.setSelectedStudentId(est.id_estudiante)}>
                  <td onClick={(e) => e.stopPropagation()}>
                    <CampoCensurado id={est.id_estudiante} campo="ci" origen="estudiante" etiqueta="cédula" mascara={maskCi(est.ci)} revelador={revelador} hayDato={Boolean(est.ci) && est.ci !== 'S/C'} mono />
                  </td>
                  <td>
                    <span onClick={(e) => e.stopPropagation()}>
                      <CampoCensurado id={est.id_estudiante} campo="nombre" origen="estudiante" etiqueta="nombre" mascara={est.nombre_enmascarado || mascaraNombre(est.nombre_completo)} revelador={revelador} />
                    </span>
                    <div className="al-sub">Periodo: {est.periodo} · Docente: {est.docente}</div>
                  </td>
                  <td>
                    <div className="al-prog">{est.programa}</div>
                    <div className="al-sub">{est.modulo}</div>
                  </td>
                  <td className="al-centro al-num"><Disparo activo={est.regla_academico} tono="bad">{prom}</Disparo></td>
                  <td className="al-centro al-num"><Disparo activo={est.regla_desercion} tono="bad">{`${Number(est.incumplimiento_pct || 0).toFixed(1)}%`}</Disparo></td>
                  <td className="al-centro al-num"><Disparo activo={est.regla_financiero} tono="warn">{String(est.cuotas_mora || 0)}</Disparo></td>
                  <td className="al-centro"><span className={claseTag(est.tag)}>{est.tag}</span></td>
                  <td className="al-der">
                    <button type="button" className="tb-btn" onClick={(e) => { e.stopPropagation(); alertas.abrirFicha(est.id_estudiante); }}>
                      Ver ficha
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Paginacion pagina={pagina} totalPaginas={totalPaginas} total={total} filasPorPagina={FILAS_POR_PAGINA} onChange={alertas.setPagina} />
      </ResponsiveTable>
      <div className="al-pie">
        <button type="button" className="tb-btn" onClick={() => alertas.abrirFicha(selectedStudentId)} disabled={estudiantes.length === 0}>
          Ver ficha cruzada académico-financiera
        </button>
        <BotonCsv filtros={alertas.filtros} visibles={estudiantes} total={total} />
      </div>
    </section>
  );
}
