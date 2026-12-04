import { plural } from '../../../utils/plural';
import React, { useEffect } from 'react';
import { useParams, useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import { CheckCircle2, FileSpreadsheet, Layers, PlusCircle } from 'lucide-react';
import Button from '../../../components/shared/Button';
import { GlosarioContextual } from '../../../components/tablero/glosario';
import { EstadoVacio } from '../../../components/tablero';
import { TERMINOS_DATAOPS, TITULO_GLOSARIO_DATAOPS } from '../constants/glosarioDataops';
import BatchFlowHeader from './BatchFlowHeader';
import SystemCapabilitiesStrip from './SystemCapabilitiesStrip';
import BatchFlowStepper from './BatchFlowStepper';
import { useLoteContext } from '../hooks/useLoteContext';
import { clearLoteFlowSession } from '../context/LoteFlowContext';
import { toDataopsPath } from '../../../v2/utils/v2Routes';

export default function BatchFlowLayout({
  currentStep = 1,
  selectedDocId = null,
  onSelectDocId = null,
  showReadOnlyContent = false,
  selectionDisabled = false,
  children,
}) {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const effectiveRouteId = id || searchParams.get('lote');
  let ultimoActivo = null;
  try { ultimoActivo = localStorage.getItem('last_active_batch_id'); } catch { /* sin storage */ }
  const targetId = effectiveRouteId || (currentStep === 1 ? null : ultimoActivo);

  // Contexto del lote en React Query: se comparte entre pasos (sin recargas al retroceder) y se invalida al mutar
  const { data: batchContext = null, isPending, error, refetch } = useLoteContext(targetId);
  // Con un número de lote inexistente el servidor responde con el último lote: no se muestran datos de otro lote (F1-BETO-01, F1-REV-01).
  const loteInexistente = !!effectiveRouteId && effectiveRouteId !== 'latest' && !!batchContext
    && String(batchContext.id_lote ?? batchContext.id_documento) !== String(effectiveRouteId);
  const readOnly = !loteInexistente && batchContext?.estado_flujo === 'CONSOLIDADO';

  useEffect(() => {
    if (!isPending && !error && targetId && !batchContext && currentStep >= 2) {
      clearLoteFlowSession(targetId);
      try { localStorage.removeItem('last_active_batch_id'); } catch { /* sin storage */ }
      navigate(toDataopsPath('/ingesta', location.pathname), { replace: true });
    }
  }, [isPending, error, targetId, batchContext, currentStep, navigate, location.pathname]);

  // Flujo cerrado: se limpia el lote activo para que Ingesta arranque en blanco con archivos nuevos
  const handleNuevoLote = () => {
    clearLoteFlowSession(targetId);
    try { localStorage.removeItem('last_active_batch_id'); } catch { /* sin storage */ }
    navigate(toDataopsPath('/ingesta', location.pathname));
  };

  const handleSelectBatch = () => {
    navigate(toDataopsPath('/ingesta', location.pathname));
  };

  const archivosLote = (!loteInexistente && batchContext?.archivos) || [];

  return (
    <div className="batch-flow-container" style={{ maxWidth: '1440px', margin: '0 auto', padding: '0 8px' }}>
      <BatchFlowHeader
        batchContext={loteInexistente ? null : batchContext}
        currentStep={currentStep}
        onSelectBatch={handleSelectBatch}
      />
      <div className="dataops-ayuda-barra" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginBottom: 10, fontSize: 12.5, color: 'var(--color-slate-gray)' }}>
        <span>Ayuda del flujo de carga</span>
        <GlosarioContextual titulo={TITULO_GLOSARIO_DATAOPS} etiqueta="el flujo de carga" terminos={TERMINOS_DATAOPS} />
      </div>
      <BatchFlowStepper
        currentStep={currentStep}
        batchId={effectiveRouteId || batchContext?.id_lote || batchContext?.id_documento}
        pendientesCount={loteInexistente ? 0 : (batchContext?.pendientes_revision || 0)}
        allCompleted={readOnly}
      />

      {/* Barra de pestañas por archivo dentro del lote para pasos ②, ③ y ④ (#17) */}
      {(!readOnly || showReadOnlyContent) && currentStep >= 2 && archivosLote.length > 0 && typeof onSelectDocId === 'function' && (
        <div
          className="floating-artifact"
          style={{
            padding: '10px 16px',
            marginBottom: '20px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            overflowX: 'auto',
            backgroundColor: 'var(--color-paper-white)',
          }}
        >
          <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--color-slate-gray)', display: 'inline-flex', alignItems: 'center', gap: '6px', marginRight: '4px', whiteSpace: 'nowrap' }}>
            <Layers size={14} color="var(--v2-tab-text)" /> Archivos del lote:
          </span>

          <Button variant="ghost"
            type="button"
            disabled={selectionDisabled}
            onClick={() => onSelectDocId(null)}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: selectedDocId === null ? '700' : '600',
              border: '1px solid',
              borderColor: selectedDocId === null ? 'var(--color-gira-gold)' : 'var(--color-border)',
              backgroundColor: selectedDocId === null ? 'var(--color-gira-gold)' : 'var(--color-mist-gray)',
              color: 'var(--color-ink-black)',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            Todos los archivos{archivosLote.length > 0 ? ` (${archivosLote.length})` : ''}
          </Button>

          {archivosLote.map((arc) => {
            const isSelected = Number(selectedDocId) === Number(arc.id_documento);
            return (
              <Button variant="ghost"
                key={arc.id_documento}
                type="button"
                disabled={selectionDisabled}
                onClick={() => onSelectDocId(arc.id_documento)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: isSelected ? '700' : '600',
                  border: '1px solid',
                  borderColor: isSelected ? 'var(--color-gira-gold)' : 'var(--color-border)',
                  backgroundColor: isSelected ? 'var(--dataops-info-bg)' : 'var(--color-paper-white)',
                  color: isSelected ? 'var(--dataops-info-text)' : 'var(--color-slate-gray)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  whiteSpace: 'nowrap',
                }}
              >
                <FileSpreadsheet size={13} />
                <span>{arc.nombre_archivo}</span>
                <span style={{
                  fontSize: '10.5px',
                  padding: '1px 6px',
                  borderRadius: '999px',
                  backgroundColor: 'var(--color-mist-gray)',
                  color: 'var(--color-ink-black)',
                }}>
                  {arc.total_registros?.toLocaleString('es-BO') ?? 'Sin dato'} registros
                </span>
              </Button>
            );
          })}
        </div>
      )}

      <div className="batch-flow-content v2-parent-child-panel">
        {!loteInexistente && <SystemCapabilitiesStrip step={currentStep} />}
        {loteInexistente ? (
          <div className="floating-artifact" style={{ padding: 8 }}>
            <EstadoVacio
              titulo={`El lote ${effectiveRouteId} no existe`}
              motivo="No hay un lote con ese número, o ya se eliminó."
              accion="Vuelve a Ingesta para elegir un lote del historial o cargar archivos nuevos."
            >
              <Button variant="ghost" className="btn-pill-gold" onClick={handleSelectBatch}>Volver a Ingesta</Button>
            </EstadoVacio>
          </div>
        ) : targetId && isPending ? (
          <div className="floating-artifact" role="status" aria-label="Comprobando el estado del lote" style={{ padding: 24, display: 'grid', gap: 14 }}>
            <div className="skeleton-shimmer" style={{ height: 22, width: '38%', borderRadius: 8 }} />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
              <div className="skeleton-shimmer" style={{ height: 74, borderRadius: 12 }} />
              <div className="skeleton-shimmer" style={{ height: 74, borderRadius: 12 }} />
              <div className="skeleton-shimmer" style={{ height: 74, borderRadius: 12 }} />
            </div>
            <div className="skeleton-shimmer" style={{ height: 140, borderRadius: 12 }} />
          </div>
        )
          : targetId && error ? <div className="floating-artifact" role="alert" style={{ padding: 24 }}>
            <p>No se pudo comprobar el estado del lote.</p><Button variant="ghost" onClick={() => refetch()}>Reintentar</Button>
          </div> : readOnly && !showReadOnlyContent ? (
          <div className="floating-artifact" role="status" style={{ padding: '48px 24px', textAlign: 'center' }}>
            <CheckCircle2 size={48} color="var(--dataops-success-text)" style={{ margin: '0 auto 16px auto', display: 'block' }} />
            <h3 className="serif-heading" style={{ fontSize: '20px', margin: '0 0 8px 0', color: 'var(--color-ink-black)' }}>
              Lote consolidado
            </h3>
            <p style={{ fontSize: '13.5px', color: 'var(--color-slate-gray)', maxWidth: '520px', margin: '0 auto 20px auto' }}>
              {`Ingesta, lectura de BETO y revisión humana terminaron: ${batchContext?.total_registros ?? 0} registros de ${archivosLote.length} ${plural(archivosLote.length, 'archivo', 'archivos')} ${plural(archivosLote.length, 'ya está', 'ya están')} en el Data Warehouse. Este lote quedó cerrado.`}
            </p>
            <Button variant="ghost" className="btn-pill-gold" onClick={handleNuevoLote}>
              <PlusCircle size={15} /> Iniciar nuevo lote
            </Button>
          </div>
        ) : <>
          {readOnly && showReadOnlyContent && <div className="dataops-banner-info" role="status" style={{ marginBottom: 20 }}>
            <span>Lote consolidado. Puedes consultar los resultados; los datos no se pueden modificar.</span>
            <Button variant="ghost" onClick={handleNuevoLote}>Iniciar nuevo lote</Button>
          </div>}
          {children}
        </>}
      </div>
    </div>
  );
}

