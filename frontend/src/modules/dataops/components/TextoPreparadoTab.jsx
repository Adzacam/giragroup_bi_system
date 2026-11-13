import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import AnimatedNumberV2 from '../../../v2/motion/AnimatedNumberV2';
import { toDataopsPath } from '../../../v2/utils/v2Routes';
import useResumenPreparacion from '../hooks/useResumenPreparacion';
import Button from '../../../components/shared/Button';
import Paginacion from '../../../components/shared/Paginacion';
import { FILAS_POR_PAGINA } from '../../../hooks/usePaginacion';
import useTextoPreparado from '../hooks/useTextoPreparado';
import CampoCensurado, { BotonOcultarTodo } from '../../../components/shared/CampoCensurado';
import { algunaTiene, lineaTieneCelular, lineaTieneCorreo, lineaTieneDocente, partirCeldas } from '../../../utils/censura';
import { useRevealCampo } from '../hooks/useRevealCi';
import { sileoToast } from '../../../services/sileoToast';
import { mensajeError } from '../../../utils/mensajeError';

export default function TextoPreparadoTab({ batchId, selectedDocId, context }) {
  const filterKey = `${batchId}:${selectedDocId}`;
  const [pagination, setPagination] = useState(null);
  const page = pagination?.key === filterKey ? pagination.page : 1;
  const { data, error, isFetching, isPending, refetch } = useTextoPreparado(batchId, selectedDocId, page, !!context);

  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const resumen = useResumenPreparacion(data);
  // Un solo hook para toda la tabla: la línea original revelada se ve en las celdas y en el texto para BETO (F14B-S5).
  const revelador = useRevealCampo();
  const totalObservaciones = data?.kpis?.total_alertas ?? 0;

  const verResultados = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('tab');
    setSearchParams(next, { replace: true });
  };

  const rows = data?.registros || [];
  const total = data?.total ?? 0;
  const pageCount = data?.total_pages ?? 1;

  useEffect(() => {
    if (error) {
      sileoToast.error({
        title: 'No se pudo cargar el texto',
        description: mensajeError(error, 'Pulsa Reintentar para volver a consultar el lote.'),
      });
    }
  }, [error]);

  useEffect(() => {
    if (data && page > pageCount) {
      setPagination({ key: filterKey, page: pageCount });
    }
  }, [data, page, pageCount, filterKey]);

  const refresh = async () => {
    const result = await refetch();
    if (!result.error) {
      sileoToast.success({ title: 'Texto actualizado', description: 'Se volvió a consultar la página seleccionada.' });
    }
  };

  return (
    <>
      <div className="floating-artifact" style={{ padding: 24, marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 className="serif-heading" style={{ fontSize: 18 }}>Del archivo al texto</h3>
            <p style={{ color: 'var(--color-slate-gray)', fontSize: 13, marginTop: 6 }}>
              Compara cada fila con el texto que leerá BETO. Los nombres, documentos y datos de contacto se muestran protegidos.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <BotonOcultarTodo />
            <Button variant="ghost" onClick={refresh} disabled={!context} isLoading={isFetching} loadingText="Actualizando…">
              Actualizar
            </Button>
          </div>
        </div>
      </div>

      {error ? (
        <div className="floating-artifact" role="alert" style={{ padding: 24 }}>
          <p>No se pudo cargar la página. El lote conserva sus datos.</p>
          <Button variant="ghost" onClick={refresh} isLoading={isFetching} loadingText="Reintentando…" style={{ marginTop: 12 }}>
            Reintentar
          </Button>
        </div>
      ) : isPending || isFetching ? (
        <div className="floating-artifact" role="status" aria-live="polite" style={{ padding: 32 }}>
          Cargando página {page}…
        </div>
      ) : (
        <>
          {resumen && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, marginBottom: 20 }}>
              {resumen.map(([label, value]) => (
                <div className="floating-artifact" key={label} style={{ padding: '16px 20px' }}>
                  <p style={{ color: 'var(--color-slate-gray)', fontSize: 12 }}>{label}</p>
                  <p style={{ color: 'var(--color-ink-black)', fontSize: 24, marginTop: 6 }}>
                    {value == null ? 'Sin dato' : <AnimatedNumberV2 value={value.toLocaleString('es-BO')} />}
                  </p>
                </div>
              ))}
            </div>
          )}
          {totalObservaciones > 0 && (
            <p role="status" style={{ color: 'var(--dataops-warning-text)', fontSize: 13, marginBottom: 16 }}>
              <AlertTriangle size={14} aria-hidden="true" /> Algunas filas tienen observaciones; aparecen marcadas junto al texto preparado para que las revises.
            </p>
          )}
          <div className="floating-artifact" style={{ padding: 24 }} aria-busy={isFetching}>
            <div style={{ overflowX: 'auto' }}>
              <table className="dataops-table" style={{ width: '100%', textAlign: 'left', tableLayout: 'fixed' }}>
                <thead>
                  <tr>
                    <th style={{ width: 70 }}>Fila</th>
                    <th>Contenido del archivo</th>
                    <th>Texto para BETO</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    // El endpoint cuenta la línea dentro de su bloque; line_number es global a todo el lote.
                    const rowId = `REG_${row.stg_id}_${row.linea_en_bloque ?? row.line_number}`;
                    const celdas = [row.oracion_beto, ...(Array.isArray(row.fila_original) ? row.fila_original : [])];
                    // La fila original completa: celdas de «Ver campos» y texto para BETO; solo si algo salió enmascarado.
                    const hasRaw = celdas.some((c) => /•/.test(String(c || '')));
                    const rawRev = revelador.getValor(rowId, 'raw');
                    const celdasVistas = rawRev ? partirCeldas(rawRev) : (row.fila_original || []);
                    const oracion = rawRev || row.oracion_beto;
                    const hasCelular = algunaTiene(celdas, lineaTieneCelular);
                    const hasDocente = algunaTiene(celdas, lineaTieneDocente);
                    const hasCorreo = Boolean(
                      row.tiene_correo ||
                      (row.correo_enmascarado && !['No provisto', 'No especificado', 'Sin dato'].includes(row.correo_enmascarado)) ||
                      lineaTieneCorreo(row.oracion_beto) ||
                      (Array.isArray(row.fila_original) && row.fila_original.some((c) => lineaTieneCorreo(c)))
                    );
                    return (
                    <tr key={`${row.stg_id}:${row.line_number}`}>
                      <td>{row.line_number}</td>
                      <td style={{ overflowWrap: 'anywhere', verticalAlign: 'top' }}>
                        <small style={{ color: 'var(--color-slate-gray)' }}>{row.nombre_archivo}</small>
                        <div style={{ display: 'flex', gap: '6px 14px', flexWrap: 'wrap', marginTop: 6, fontSize: 12 }}>
                          <CampoCensurado id={rowId} campo="nombre" rotulo="Nombre" etiqueta="nombre" mascara="••••" revelador={revelador} />
                          {hasCorreo && (
                            <CampoCensurado id={rowId} campo="correo" rotulo="Correo" etiqueta="correo" mascara="••••@••••" revelador={revelador} />
                          )}
                          {hasCelular && (
                            <CampoCensurado id={rowId} campo="celular" rotulo="Celular" etiqueta="celular" mascara="••••" revelador={revelador} mono />
                          )}
                          {hasDocente && (
                            <CampoCensurado id={rowId} campo="docente" rotulo="Docente" etiqueta="docente" mascara="••••" revelador={revelador} />
                          )}
                          {hasRaw && (
                            <CampoCensurado id={rowId} campo="raw" rotulo="Fila original" etiqueta="fila original" mascara="••••" revelador={revelador} sinValor />
                          )}
                        </div>
                        <details style={{ marginTop: 6 }}>
                          <summary style={{ cursor: 'pointer', color: 'var(--dataops-info-text)' }}>
                            Ver campos{celdasVistas.length > 0 ? ` (${celdasVistas.length})` : ''}
                          </summary>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                            {celdasVistas.map((cell, index) => (
                              <span key={index} className="chip-cat" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                                {cell}
                              </span>
                            ))}
                          </div>
                        </details>
                      </td>
                      <td style={{ overflowWrap: 'anywhere', verticalAlign: 'top' }}>
                        <p>{oracion?.length > 300 ? `${oracion.slice(0, 300)}…` : oracion || 'Sin dato'}</p>
                        {oracion?.length > 300 && (
                          <details style={{ marginTop: 8 }}>
                            <summary style={{ cursor: 'pointer', color: 'var(--dataops-info-text)' }}>Ver texto completo</summary>
                            <p style={{ marginTop: 8 }}>{oracion}</p>
                          </details>
                        )}
                        {row.alerta && (
                          <p style={{ color: 'var(--dataops-warning-text)', marginTop: 8, fontSize: 12 }}>
                            <AlertTriangle size={13} aria-hidden="true" /> {row.alerta}
                          </p>
                        )}
                        {row.vista_abreviada && (
                          <p style={{ color: 'var(--color-slate-gray)', marginTop: 8, fontSize: 12 }}>
                            Vista abreviada de una fila extensa.
                          </p>
                        )}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
              {rows.length === 0 && (
                <p role="status" style={{ padding: '20px 0' }}>
                  No hay registros preparados para esta selección.
                </p>
              )}
            </div>
            <Paginacion
              pagina={page}
              totalPaginas={pageCount}
              total={total}
              filasPorPagina={FILAS_POR_PAGINA}
              disabled={isFetching}
              onChange={(next) => setPagination({ key: filterKey, page: next })}
            />
          </div>

          {!!data?.diagnosticos?.length && (
            <details className="floating-artifact" style={{ padding: 20, marginTop: 20 }}>
              <summary style={{ cursor: 'pointer' }}>Detalles de preparación</summary>
              {data.diagnosticos.map((diag) => (
                <p key={diag.id_documento} style={{ marginTop: 12, fontSize: 12, color: 'var(--color-slate-gray)' }}>
                  {context?.archivos?.find((a) => a.id_documento === diag.id_documento)?.nombre_archivo || 'Archivo'} · Fila de encabezados: {diag.fila_cabecera ?? 'Sin dato'} · Subtotales descartados: {diag.filas_subtotales_descartadas ?? 'Sin dato'}
                </p>
              ))}
            </details>
          )}
        </>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginTop: 20 }}>
        <Button variant="ghost" onClick={() => navigate(toDataopsPath('/ingesta', location.pathname))}>
          Volver a carga de archivos
        </Button>
        <Button variant="ghost" className="btn-pill-gold" onClick={verResultados}>
          Ver resultados de la lectura <ArrowRight size={15} />
        </Button>
      </div>
    </>
  );
}
