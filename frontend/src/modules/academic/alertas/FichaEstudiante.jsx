import React from 'react';
import { PanelLateral, formatearNumero } from '../../../components/tablero';
import ResponsiveTable from '../../../components/shared/ResponsiveTable';
import CampoCensurado from '../../../components/shared/CampoCensurado';
import { maskCiCliente } from '../../../utils/censura';
import { mascaraNombre } from '../../finance/cartera/utilCartera';

const maskCi = maskCiCliente;
const traza = (f) => `${f.origen_archivo || 'DW Consolidado'}${f.hash_sha256 ? ` · ${f.hash_sha256.slice(0, 10)}...` : ''}`;

function Dato({ etiqueta, valor, tono }) {
  return (
    <div className="al-dato">
      <div className="al-dato__etiqueta">{etiqueta}</div>
      <div className={`al-dato__valor${tono ? ` al-dato__valor--${tono}` : ''}`}>{valor}</div>
    </div>
  );
}

function Historial({ titulo, columnas, filas, vacio, fila }) {
  return (
    <>
      <h4 className="al-ficha__sub">{titulo}</h4>
      <ResponsiveTable>
        <table className="steep-table">
          <thead><tr>{columnas.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {filas.length === 0
              ? <tr><td colSpan={columnas.length} className="al-vacio">{vacio}</td></tr>
              : filas.map(fila)}
          </tbody>
        </table>
      </ResponsiveTable>
    </>
  );
}

/** Ficha cruzada académico-financiera en panel lateral. Cédula y nombre con revelación auditada (CampoCensurado). */
export default function FichaEstudiante({ abierto, onCerrar, selectedStudentId, ficha, cargando, revelador }) {
  const rr = ficha?.resumen_reglas || {};
  const aca = ficha?.historial_academico || [];
  const fin = ficha?.historial_financiero || [];
  return (
    <PanelLateral abierto={abierto} onCerrar={onCerrar} titulo="Ficha cruzada académico-financiera" className="al-ficha">
      {cargando ? (
        <p className="fa-nota">Consultando tablas de hechos consolidadas...</p>
      ) : !ficha ? (
        <p className="al-error" role="alert">No se pudo cargar la información del estudiante.</p>
      ) : (
        <div className="al-ficha__cuerpo">
          <header className="al-ficha__cab">
            <h3 className="al-ficha__nombre">
              <CampoCensurado id={selectedStudentId} campo="nombre" origen="estudiante" etiqueta="nombre" mascara={ficha.nombre_enmascarado || mascaraNombre(ficha.nombre_completo)} revelador={revelador} />
            </h3>
            <div className="al-ficha__meta">
              <span>
                <CampoCensurado id={selectedStudentId} campo="ci" origen="estudiante" rotulo="CI" etiqueta="cédula" mascara={maskCi(ficha.ci)} revelador={revelador} hayDato={Boolean(ficha.ci) && ficha.ci !== 'S/C'} mono />
              </span>
              <span>Programa de origen: <strong>{ficha.programa_origen}</strong></span>
              <span>Sede o ciudad: <strong>{ficha.ciudad}</strong></span>
            </div>
          </header>

          <div className="al-datos">
            <Dato etiqueta="Promedio de notas" valor={`${rr.promedio_notas ?? 'N/D'} pts`} tono={rr.regla_academico ? 'bad' : 'ok'} />
            <Dato etiqueta="Incumplimiento máximo" valor={`${Number(rr.incumplimiento_max_pct || 0).toFixed(1)}%`} tono={rr.regla_desercion ? 'bad' : null} />
            <Dato etiqueta="Cuotas impagas (mora)" valor={`${rr.cuotas_mora_total || 0} cuotas`} tono={rr.regla_financiero ? 'warn' : null} />
            <Dato etiqueta="Deuda total exigible" valor={`Bs. ${formatearNumero(Number(rr.deuda_total_bs || 0))}`} />
          </div>

          <Historial
            titulo={`1. Historial académico${aca.length > 0 ? ` (${aca.length})` : ''}`}
            columnas={['Periodo', 'Programa / módulo', 'Docente', 'Nota final', '% incumpl.', 'Regla evaluada', 'Trazabilidad SHA-256']}
            filas={aca}
            vacio="Sin registros académicos consolidados."
            fila={(ha) => (
              <tr key={ha.id_hecho_aca}>
                <td className="al-num">{ha.periodo}</td>
                <td><div className="al-prog">{ha.modulo}</div><div className="al-sub">{ha.programa}</div></td>
                <td>{ha.docente}</td>
                <td className={`al-num al-nota${ha.nota_final <= 70 ? ' al-nota--bad' : ' al-nota--ok'}`}>{ha.nota_final}</td>
                <td className="al-num">{ha.incumplimiento_pct}%</td>
                <td className="al-num">{ha.regla_disparada}</td>
                <td className="al-num al-sub">{traza(ha)}</td>
              </tr>
            )}
          />

          <Historial
            titulo={`2. Historial financiero${fin.length > 0 ? ` (${fin.length})` : ''}`}
            columnas={['Periodo', 'Concepto / módulo', 'Pagado (Bs)', 'Deuda (Bs)', 'Cuotas impagas', 'Estado de cartera', 'Trazabilidad SHA-256']}
            filas={fin}
            vacio="Sin registros de mora o obligaciones financieras consolidadas para este estudiante."
            fila={(hf) => (
              <tr key={hf.id_hecho_fin}>
                <td className="al-num">{hf.periodo}</td>
                <td><div className="al-prog">{hf.concepto}</div>{hf.modulo && <div className="al-sub">{hf.modulo}</div>}</td>
                <td className="al-num al-nota--ok">Bs. {formatearNumero(Number(hf.monto_pagado || 0))}</td>
                <td className="al-num al-nota--bad">Bs. {formatearNumero(Number(hf.monto_deuda || 0))}</td>
                <td className="al-num">{hf.cuotas_impagas}</td>
                <td>{hf.estado_cartera}</td>
                <td className="al-num al-sub">{traza(hf)}</td>
              </tr>
            )}
          />
        </div>
      )}
    </PanelLateral>
  );
}
