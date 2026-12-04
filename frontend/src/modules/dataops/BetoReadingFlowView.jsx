import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { ArrowRight, BarChart3, CheckCircle2, Play, AlertTriangle } from 'lucide-react';
import BatchFlowLayout from './components/BatchFlowLayout';
import { usePublicarEstadoPasos } from './components/BatchFlowStepper';
import BetoMetricasModal from './components/BetoMetricasModal';
import BetoCascadaResumen from './components/BetoCascadaResumen';
import ConsolaBeto from './components/ConsolaBeto';
import './PanelAnalisis.css';
import RegistroBetoRow, { ORIGEN_INFO, filaSinModulo } from './components/RegistroBetoRow';
import ProgresoTarea from './components/ProgresoTarea';
import TextoPreparadoTab from './components/TextoPreparadoTab';
import Button from '../../components/shared/Button';
import Paginacion from '../../components/shared/Paginacion';
import { BarraFiltros, EstadoVacio } from '../../components/tablero';
import { TerminoGlosario } from '../../components/tablero/glosario';
import { TERMINOS_DATAOPS, TITULO_GLOSARIO_DATAOPS } from './constants/glosarioDataops';
import { useDraftState, useLoteFlow } from './context/LoteFlowContext';
import useLecturaBeto from './hooks/useLecturaBeto';
import { dataopsApi } from '../../api/dataopsApi';
import { avisarTareaIniciada } from '../../components/shared/TareasSegundoPlano';
import { confirmar, sileoToast } from '../../services/sileoToast';
import { mensajeError } from '../../utils/mensajeError';
import { plural } from '../../utils/plural';
import AnimatedNumberV2 from '../../v2/motion/AnimatedNumberV2';
import { queryClient, DATAOPS_QUERY_KEY } from '../../api/queryClient';
import { toDataopsPath } from '../../v2/utils/v2Routes';
import { useParentChildTransitionV2 } from '../../v2/transitions/useParentChildTransitionV2';

const FILAS_BETO = 20;
const INITIAL = { docId: null, area: 'TODAS', condition: 'ALL', entity: 'TODOS', search: '', page: 1 };
const AREAS = { academica: 'Académica', evaluacion_docente: 'Evaluación docente', financiera: 'Financiera', comercial: 'Comercial', calidad: 'Calidad' };
const fmt = value => typeof value === 'number' ? value.toLocaleString('es-BO') : 'Sin dato';

// Altura reservada del panel de acción: pasar de «listo» a «analizando» o «terminado» no mueve el resto de la página.
const PANEL_MIN_HEIGHT = 188;
const ESTILO_PRINCIPAL = { minHeight: 52, padding: '14px 36px', fontSize: 15 };

function BetoSkeleton() {
  return (
    <div className="floating-artifact" role="status" aria-busy="true" aria-label="Cargando lectura de BETO" style={{ padding: 24, display: 'grid', gap: 12 }}>
      {[1, 2, 3, 4].map((i) => (
        <div key={i} style={{ height: 38, borderRadius: 10, background: 'var(--color-mist-gray)', border: '1px solid var(--color-border)', opacity: 0.7 }} />
      ))}
    </div>
  );
}

/**
 * Fase del panel de acción del Paso 2. Ninguna fase inicia trabajo sola: solo los botones llaman al servidor.
 * Con una tarea EN_CURSO (por ejemplo tras recargar la página) la fase es «analizando» o «consolidando» y se retoma el avance.
 */
export function resolverFasePaso2({ batchId, error, data, starting = false, consEstado = null, prepEstado = null, readOnly = false }) {
  if (!batchId) return 'sin_lote';
  if (error) return 'error';
  if (!data) return 'cargando';
  if (data.status === 'processing' || starting) return 'analizando';
  if (data.status === 'success') {
    if (consEstado === 'EN_CURSO') return 'consolidando';
    // Al terminar la lectura el servidor encadena la preparación de la revisión: hasta que acaba no se puede consolidar.
    if (prepEstado === 'EN_CURSO' && consEstado !== 'COMPLETADA' && !readOnly) return 'preparando';
    if (consEstado === 'COMPLETADA' || readOnly) return 'consolidado';
    return 'terminado';
  }
  return data.tarea?.estado === 'ERROR' ? 'interrumpido' : 'listo_para_analizar';
}

/** Estado de cada paso para el stepper, derivado de la fase (la vista solo informa; no inicia nada). */
export function estadosPasosDesdeFase(fase, existeLote = true) {
  return {
    1: existeLote ? 'listo' : 'pendiente',
    2: (fase === 'analizando' || fase === 'preparando') ? 'en_curso' : (fase === 'terminado' || fase === 'consolidando' || fase === 'consolidado') ? 'listo' : 'pendiente',
    3: fase === 'consolidando' ? 'en_curso' : 'pendiente',
  };
}

export function PanelAnalisis({ fase, contexto, readOnly = false, tarea = null, consTask = null, prepTask = null, starting = false, consolidating = false, cancelingTask = false, errorLectura = null, onRetry, onVolver, onStart, onCancel, onConsolidate, onVerRevision }) {
  const archivos = contexto?.archivos?.length || 0;
  const registros = contexto?.total_registros;
  const resumenLote = archivos
    ? `${archivos.toLocaleString('es-BO')} ${plural(archivos, 'archivo', 'archivos')}${typeof registros === 'number' ? ` y ${registros.toLocaleString('es-BO')} ${plural(registros, 'registro', 'registros')}` : ''} ${plural(archivos, 'espera', 'esperan')} el análisis.`
    : 'El lote espera el análisis.';
  const cancelada = !!tarea?.resultado?.cancelada;
  let cuerpo;
  if (fase === 'cargando') {
    cuerpo = (
      <div role="status" aria-busy="true" aria-label="Comprobando el estado del análisis" style={{ display: 'grid', gap: 12 }}>
        <div className="skeleton-shimmer" style={{ height: 22, width: '34%', borderRadius: 8 }} />
        <div className="skeleton-shimmer" style={{ height: 14, width: '62%', borderRadius: 8 }} />
        <div className="skeleton-shimmer" style={{ height: 52, width: 230, borderRadius: 999 }} />
      </div>
    );
  } else if (fase === 'error') {
    // Un solo aviso en línea con su acción; no se duplica con un toast (F1-BETO-01).
    cuerpo = (
      <div role="alert">
        <h2 className="serif-heading" style={{ fontSize: 18, marginBottom: 8 }}>No se pudo consultar la lectura de este lote</h2>
        <p style={{ color: 'var(--color-slate-gray)', fontSize: 13 }}>{mensajeError(errorLectura, 'El servidor no respondió.')} Vuelve a intentarlo o regresa a Ingesta.</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
          {onRetry && <Button variant="ghost" className="btn-pill-gold" onClick={onRetry}>Reintentar</Button>}
          {onVolver && <Button variant="ghost" onClick={onVolver}>Volver a Ingesta</Button>}
        </div>
      </div>
    );
  } else if (fase === 'listo_para_analizar' || fase === 'interrumpido') {
    const reintento = fase === 'interrumpido';
    cuerpo = (
      <>
        <h2 className="serif-heading" style={{ fontSize: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
          {reintento && <AlertTriangle size={18} aria-hidden="true" color="var(--dataops-warning-text)" />}
          {reintento ? (cancelada ? 'Cancelaste el análisis' : 'El análisis se interrumpió') : 'Listo para analizar'}
        </h2>
        <p style={{ color: 'var(--color-slate-gray)', fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>
          {readOnly
            ? 'Este lote está cerrado. Puedes consultar su resumen en Revisión.'
            : reintento
              ? 'Puedes reintentarlo cuando quieras: el análisis no se repite solo.'
              : `${resumenLote} Nada empieza hasta que pulses el botón.`}
        </p>
        {!readOnly && (
          <div style={{ marginTop: 18 }}>
            <Button variant="ghost" className="btn-pill-gold" style={ESTILO_PRINCIPAL} onClick={onStart} isLoading={starting} loadingText="Iniciando…">
              <Play size={17} aria-hidden="true" /> {reintento ? 'Reintentar análisis' : 'Comenzar análisis'}
            </Button>
          </div>
        )}
      </>
    );
  } else if (fase === 'analizando') {
    cuerpo = (
      <>
        <h2 className="serif-heading" style={{ fontSize: 20, marginBottom: 12 }}>Analizando</h2>
        <ProgresoTarea titulo="Leyendo registros con BETO…" tarea={tarea} nota="El proceso sigue en segundo plano. Puedes cambiar de página; al volver verás el avance." onCancel={tarea?.id ? onCancel : undefined} canceling={cancelingTask} cancelLabel="Cancelar análisis" />
      </>
    );
  } else if (fase === 'preparando') {
    cuerpo = (
      <>
        <h2 className="serif-heading" style={{ fontSize: 20, marginBottom: 12 }}>Preparando la revisión</h2>
        <ProgresoTarea titulo="Armando la bandeja de revisión…" tarea={prepTask} nota="La lectura terminó. En cuanto acabe este paso podrás consolidar el lote." />
      </>
    );
  } else if (fase === 'terminado') {
    cuerpo = (
      <>
        <h2 className="serif-heading" style={{ fontSize: 20, display: 'flex', alignItems: 'center', gap: 8 }}><CheckCircle2 size={19} aria-hidden="true" color="var(--dataops-success-text)" /> Análisis terminado</h2>
        <p style={{ color: 'var(--color-slate-gray)', fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>
          Revisa los resultados de abajo. Al preparar la revisión, los registros aceptados pasan al Data Warehouse y los dudosos quedan listos para que los decidas en el paso ③. El lote se cierra allí con «Consolidar lote».
          {consTask?.estado === 'ERROR' ? ' La preparación anterior se interrumpió: puedes prepararla de nuevo.' : ''}
        </p>
        <div style={{ marginTop: 18 }}>
          <Button variant="ghost" className="btn-pill-gold" style={ESTILO_PRINCIPAL} onClick={onConsolidate} isLoading={consolidating} loadingText="Guardando…">Guardar aceptados y preparar revisión</Button>
        </div>
      </>
    );
  } else if (fase === 'consolidando') {
    cuerpo = (
      <>
        <h2 className="serif-heading" style={{ fontSize: 20, marginBottom: 12 }}>Preparando la revisión</h2>
        <ProgresoTarea titulo="Guardando los registros aceptados en el Data Warehouse…" tarea={consTask} nota="Insertando hechos y preparando la bandeja de revisión." />
      </>
    );
  } else if (fase === 'consolidado') {
    cuerpo = (
      <>
        <h2 className="serif-heading" style={{ fontSize: 20, display: 'flex', alignItems: 'center', gap: 8 }}><CheckCircle2 size={19} aria-hidden="true" color="var(--dataops-success-text)" /> {readOnly ? 'Lote consolidado' : 'Revisión preparada'}</h2>
        <p style={{ color: 'var(--color-slate-gray)', fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>Los registros aceptados ya están en el Data Warehouse. Revisa los casos que necesitan tu decisión.</p>
        <div style={{ marginTop: 18 }}>
          <Button variant="ghost" className="btn-pill-gold" style={ESTILO_PRINCIPAL} onClick={onVerRevision}>Ver revisión <ArrowRight size={17} aria-hidden="true" /></Button>
        </div>
      </>
    );
  } else {
    cuerpo = <p style={{ color: 'var(--color-slate-gray)' }}>Selecciona un lote desde el historial de carga.</p>;
  }
  return (
    <section className="floating-artifact" aria-label="Análisis de BETO" data-fase={fase} style={{ padding: 24, marginBottom: 20, minHeight: PANEL_MIN_HEIGHT }}>
      <style>{`@keyframes f14-fase-entra{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}.f14-fase{animation:f14-fase-entra .22s ease-out}@media (prefers-reduced-motion: reduce){.f14-fase{animation:none!important}}`}</style>
      <div key={fase} className="f14-fase">{cuerpo}</div>
    </section>
  );
}

function LecturaBeto({ batchId }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') === 'texto' ? 'texto' : 'resultados';
  const setActiveTab = (nextTab) => {
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'texto') next.set('tab', 'texto');
    else next.delete('tab');
    setSearchParams(next, { replace: true });
  };
  const { contexto, readOnly } = useLoteFlow();
  const [filters, setFilters] = useDraftState('beto.filters.v3', INITIAL);
  const [input, setInput] = useState(filters.search || '');
  const [starting, setStarting] = useState(false);
  const [tareaInicial, setTareaInicial] = useState(null);
  const [consolidating, setConsolidating] = useState(false);
  const [cancelingTask, setCancelingTask] = useState(false);
  const [metricasOpen, setMetricasOpen] = useState(false);
  const startLock = useRef(false);
  const { triggerParentChild } = useParentChildTransitionV2();
  const { data, error, isFetching, refetch } = useLecturaBeto(batchId, filters, !!contexto || !!batchId);
  const { data: consTask } = useQuery({
    queryKey: [...DATAOPS_QUERY_KEY, 'consolidacion-task', String(batchId || '')],
    queryFn: () => dataopsApi.getTareaLote(batchId, 'CONSOLIDACION'),
    enabled: !!batchId,
    refetchInterval: q => q.state.data?.estado === 'EN_CURSO' ? 2000 : false,
  });
  const { data: prepTask } = useQuery({
    queryKey: [...DATAOPS_QUERY_KEY, 'preparacion-task', String(batchId || '')],
    queryFn: () => dataopsApi.getTareaLote(batchId, 'PREPARACION_REVISION'),
    enabled: !!batchId,
    refetchInterval: q => q.state.data?.estado === 'EN_CURSO' ? 2000 : false,
  });
  const consPrevRef = useRef(null);
  useEffect(() => {
    if (consPrevRef.current === 'EN_CURSO' && consTask?.estado === 'COMPLETADA') {
      queryClient.invalidateQueries({ queryKey: DATAOPS_QUERY_KEY });
      sileoToast.success({ title: `Revisión del lote #${batchId} preparada`, description: 'Ya puedes revisar los casos pendientes.' });
    }
    consPrevRef.current = consTask?.estado;
  }, [consTask?.estado, batchId]);
  const lecturaPrevRef = useRef(null);
  useEffect(() => {
    // Al terminar la lectura se refresca el contexto del lote (estado del flujo) una sola vez.
    let reintento = null;
    if (lecturaPrevRef.current === 'processing' && data?.status === 'success') {
      queryClient.invalidateQueries({ queryKey: DATAOPS_QUERY_KEY });
      // La preparación de la revisión se crea justo después de la lectura: se vuelve a consultar una vez más poco después.
      reintento = setTimeout(() => queryClient.invalidateQueries({ queryKey: [...DATAOPS_QUERY_KEY, 'preparacion-task', String(batchId || '')] }), 1500);
    }
    lecturaPrevRef.current = data?.status;
    return () => { if (reintento) clearTimeout(reintento); };
  }, [data?.status, batchId]);
  const ready = data?.status === 'success';
  const summary = data?.resumen_ejecutivo;
  const pagination = data?.pagination;
  const fase = resolverFasePaso2({ batchId, error, data, starting, consEstado: consTask?.estado, prepEstado: prepTask?.estado, readOnly });
  usePublicarEstadoPasos(2, estadosPasosDesdeFase(fase, Boolean(contexto && !error)));
  const setFilter = (key, value) => setFilters(prev => ({ ...prev, [key]: value, page: 1 }));
  useEffect(() => {
    const timer = setTimeout(() => {
      if (input.trim() !== filters.search) setFilters(prev => ({ ...prev, search: input.trim(), page: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [input, filters.search, setFilters]);
  useEffect(() => {
    if (ready && pagination && filters.page > pagination.total_pages) setFilters(prev => ({ ...prev, page: pagination.total_pages }));
  }, [ready, pagination, filters.page, setFilters]);
  const start = async () => {
    if (startLock.current || readOnly || !batchId) return;
    startLock.current = true;
    setStarting(true);
    try {
      const result = await dataopsApi.startBatchReading(batchId);
      if (result.status === 'processing') { setTareaInicial(result.tarea || null); avisarTareaIniciada(); }
      sileoToast.info({ title: result.status === 'ready' ? 'Resultados disponibles' : 'Análisis iniciado', description: result.status === 'ready' ? 'Se mostrarán los resultados guardados.' : 'Puedes seguir usando el sistema. El avance y el resultado aparecerán en las notificaciones.' });
      await queryClient.invalidateQueries({ queryKey: DATAOPS_QUERY_KEY });
    } catch (err) {
      sileoToast.error({ title: 'No se pudo iniciar el análisis', description: mensajeError(err) });
      if (err.response?.status === 409) queryClient.invalidateQueries({ queryKey: DATAOPS_QUERY_KEY });
    } finally { startLock.current = false; setStarting(false); }
  };
  const cancelReading = async () => {
    const tid = data?.tarea?.id;
    if (!tid || cancelingTask) return;
    if (!await confirmar({ title: 'Cancelar análisis en curso', description: 'Se detendrá la lectura de BETO para este lote. Podrás reintentarla o reiniciar el lote.', confirmText: 'Cancelar análisis' })) return;
    setCancelingTask(true);
    try {
      await dataopsApi.cancelarTarea(tid);
      sileoToast.info({ title: 'Análisis cancelado', description: 'La tarea se detuvo. Puedes reintentar o reiniciar el lote.' });
      setTareaInicial(null);
      await queryClient.invalidateQueries({ queryKey: DATAOPS_QUERY_KEY });
      await refetch();
    } catch (err) {
      sileoToast.error({ title: 'No se pudo cancelar el análisis', description: mensajeError(err) });
    } finally { setCancelingTask(false); }
  };
  const refresh = async () => {
    const result = await refetch();
    if (!result.error) sileoToast.success({ title: 'Lectura actualizada', description: 'Se consultaron los resultados guardados.' });
  };
  const consolidarDesdePaso2 = async () => {
    if (consolidating || readOnly || !batchId) return;
    setConsolidating(true);
    try {
      await dataopsApi.confirmDwInsert({ id_lote: Number(batchId), solo_revision: false, en_segundo_plano: true });
      avisarTareaIniciada();
      sileoToast.info({ title: 'Preparación de la revisión iniciada', description: 'Insertando registros al DW y preparando casos pendientes.' });
      await queryClient.invalidateQueries({ queryKey: DATAOPS_QUERY_KEY });
    } catch (err) {
      if (err.response?.status === 409) {
        // El servidor aún prepara la revisión o ya consolida: se actualiza el estado y se pide esperar.
        sileoToast.warning({ title: 'Aún se prepara la revisión', description: 'Espera unos segundos y vuelve a pulsar Guardar aceptados y preparar revisión.' });
        queryClient.invalidateQueries({ queryKey: DATAOPS_QUERY_KEY });
      } else {
        sileoToast.error({ title: 'No se pudo preparar la revisión', description: mensajeError(err) });
      }
    } finally { setConsolidating(false); }
  };
  const irARevision = (event) => triggerParentChild(event?.currentTarget, () => navigate(toDataopsPath(`/lote/${batchId}/revision?vista=PENDIENTES`, location.pathname)));

  return (
    <BatchFlowLayout currentStep={2} showReadOnlyContent selectedDocId={filters.docId} onSelectDocId={value => setFilter('docId', value)}>
      {/* La acción principal del paso va primero: «Comenzar análisis» queda lo más arriba posible. */}
      <PanelAnalisis
        fase={fase} contexto={contexto} readOnly={readOnly} tarea={data?.tarea || tareaInicial} consTask={consTask} prepTask={prepTask}
        starting={starting} consolidating={consolidating} cancelingTask={cancelingTask}
        errorLectura={error} onRetry={() => refetch()} onVolver={() => navigate(toDataopsPath('/ingesta', location.pathname))}
        onStart={start} onCancel={cancelReading} onConsolidate={consolidarDesdePaso2} onVerRevision={irARevision}
      />

      {fase !== 'error' && <>
      {/* Punto de montaje de la consola de BETO. Datos disponibles aquí: batchId, fase (resolverFasePaso2) y data?.tarea (tarea LECTURA_BETO). */}
      <div data-slot="f14-consola-beto">
        <ConsolaBeto tarea={data?.tarea || tareaInicial} />
      </div>

      {/* Los resultados medidos de BETO (Modo A frente a Modo B) viven solo en el modal de métricas. */}
      <div className="floating-artifact" style={{ padding: 24, marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <div><h2 className="serif-heading" style={{ fontSize: 20 }}>Lectura de BETO</h2><p style={{ color: 'var(--color-slate-gray)', fontSize: 13, marginTop: 6 }}>BETO identifica los datos de cada fila. Consultar esta página no inicia otro análisis.</p></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', minHeight: 38, flexShrink: 0, alignItems: 'center' }}>
            <Button variant="ghost" type="button" onClick={() => setMetricasOpen(true)} title="Métricas del Modelo BETO" style={{ flexShrink: 0 }}>
              <BarChart3 size={15} /> Métricas del Modelo BETO
            </Button>
            {!!batchId && activeTab === 'resultados' && <Button variant="ghost" isLoading={isFetching} loadingText="Consultando…" disabled={!contexto} onClick={refresh} style={{ minWidth: 112, flexShrink: 0 }}>Actualizar</Button>}
          </div>
        </div>
      </div>

      {!!batchId && (
        <div className="floating-artifact" style={{ padding: 24, marginBottom: 20 }}>
          <div role="group" aria-label="Vistas de lectura" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {[['resultados', 'Resultados'], ['texto', 'Texto preparado']].map(([tabId, label]) => (
              <Button key={tabId} variant="ghost" type="button" aria-pressed={activeTab === tabId} onClick={() => setActiveTab(tabId)} style={{ borderColor: activeTab === tabId ? 'var(--color-gira-gold)' : 'var(--color-border)', background: activeTab === tabId ? 'var(--dataops-info-bg)' : undefined, color: activeTab === tabId ? 'var(--dataops-info-text)' : undefined }}>
                {label}
              </Button>
            ))}
          </div>
          {activeTab === 'resultados' && (
            <>
              <p style={{ marginTop: 12, fontSize: 12.5, color: 'var(--color-slate-gray)' }}><TerminoGlosario termino="Umbral del 85 %" titulo={TITULO_GLOSARIO_DATAOPS} terminos={TERMINOS_DATAOPS}>Umbral del 85 %</TerminoGlosario>: 85 % o más: directo · 60 % a menos de 85 %: marcado para revisión · Menos de 60 %: bandeja.</p>
              <details style={{ marginTop: 16 }}><summary style={{ cursor: 'pointer', color: 'var(--dataops-info-text)' }}>Cómo se decide el destino de un registro</summary>
                <ul style={{ paddingLeft: 20, marginTop: 10, lineHeight: 1.7 }}>
                  <li><strong>85 % o más:</strong> aceptación directa cuando cumple las reglas de validación.</li>
                  <li><strong>Desde 60 % y menos de 85 %:</strong> se incorpora marcado para revisión al consolidar.</li>
                  <li><strong>Menos de 60 %:</strong> queda en la bandeja para revisión.</li>
                </ul><p style={{ fontSize: 12, marginTop: 8, color: 'var(--color-slate-gray)' }}>Si falta un dato obligatorio o hay una inconsistencia, se requiere revisión aunque el índice alcance el 85 %. El botón Guardar aceptados y preparar revisión guarda en el Data Warehouse lo aceptado y deja listos los casos dudosos; el lote se cierra en el paso ③.</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 10, fontSize: 12 }}>
                  <span style={{ color: 'var(--color-slate-gray)', fontWeight: 600 }}><TerminoGlosario termino="Cascada de resolución" titulo={TITULO_GLOSARIO_DATAOPS} terminos={TERMINOS_DATAOPS}>Cascada de resolución</TerminoGlosario>:</span>
                  {['CI_EXACTA', 'REGLA_ENCABEZADO', 'FUZZY', 'REGEX', 'BETO'].map((k, i) => (
                    <React.Fragment key={k}>
                      {i > 0 && <span aria-hidden="true" style={{ color: 'var(--color-slate-gray)' }}>→</span>}
                      <span style={{ padding: '2px 8px', borderRadius: 999, background: ORIGEN_INFO[k].bg, color: ORIGEN_INFO[k].color, fontSize: 11 }}>{ORIGEN_INFO[k].label}</span>
                    </React.Fragment>
                  ))}
                </div>
              </details>
            </>
          )}
        </div>
      )}

      {!batchId ? null
        : activeTab === 'texto' ? <TextoPreparadoTab batchId={batchId} selectedDocId={filters.docId} context={contexto} />
        : ready ? <>
          <p style={{ fontSize: 12, color: 'var(--color-slate-gray)', marginBottom: 10 }}>{filters.docId ? 'Resumen del archivo seleccionado.' : 'Resumen del lote.'} Los filtros se aplican a la lista de resultados.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 16, marginBottom: 20 }}>
            {[['Analizados', summary?.total_procesados], ['Aceptación directa', summary?.aceptados_automaticamente], ['En revisión', summary?.por_revisar, 'Banda 60–85 % de lectura; el paso ③ agrupa también casos por identidad o catálogo.'], ['Con incidencias', summary?.con_incidencias]].map(([label, value, nota]) => <div className="floating-artifact" key={label} style={{ padding: 18 }}><p style={{ fontSize: 12, color: 'var(--color-slate-gray)' }}>{label}</p><p style={{ fontSize: 25, marginTop: 6 }}>{isFetching ? 'Consultando…' : <AnimatedNumberV2 value={fmt(value)} animateOnceKey={`beto-${batchId}-${label}`} />}</p>{nota && <p style={{ fontSize: 11, color: 'var(--color-slate-gray)', marginTop: 6, lineHeight: 1.4 }}>{nota}</p>}</div>)}
          </div>
          <BetoCascadaResumen cascada={data?.resumen_cascada} />
          <div className="floating-artifact" style={{ padding: 20, marginBottom: 20 }}>
            <BarraFiltros
              nombre="Filtros de la lectura"
              etiquetaBusqueda="Buscar en la lectura"
              filtros={[
                { id: 'area', etiqueta: 'Área', placeholder: 'Todas', opciones: Object.entries(AREAS).map(([valor, etiqueta]) => ({ valor, etiqueta })) },
                { id: 'condition', etiqueta: 'Condición', placeholder: 'Todas', opciones: [['BAJA_CONFIANZA', 'Confianza menor al 85 %'], ['CONFLICTOS', 'En revisión o con incidencias'], ['CATALOGO', 'Sin coincidencia en catálogo'], ['ABANDONO', 'Alerta de abandono']].map(([valor, etiqueta]) => ({ valor, etiqueta })) },
                { id: 'entity', etiqueta: 'Dato identificado', placeholder: 'Todos', opciones: [['ESTUDIANTE', 'Estudiante o cédula'], ['MODULO', 'Módulo'], ['DOCENTE', 'Docente'], ['CALIFICACION', 'Nota'], ['MONTO', 'Monto o concepto'], ['ASISTENCIA', 'Asistencia']].map(([valor, etiqueta]) => ({ valor, etiqueta })) },
              ]}
              value={{ busqueda: input, filtros: {
                ...(filters.area !== 'TODAS' ? { area: filters.area } : {}),
                ...(filters.condition !== 'ALL' ? { condition: filters.condition } : {}),
                ...(filters.entity !== 'TODOS' ? { entity: filters.entity } : {}),
              } }}
              onChange={(v) => {
                setInput(v.busqueda ?? '');
                const area = v.filtros?.area || 'TODAS';
                const condition = v.filtros?.condition || 'ALL';
                const entity = v.filtros?.entity || 'TODOS';
                if (area !== filters.area || condition !== filters.condition || entity !== filters.entity) setFilters(prev => ({ ...prev, area, condition, entity, page: 1 }));
              }}
            />
          </div>
          <div className="floating-artifact" style={{ padding: 20 }} aria-busy={isFetching}>
            {!isFetching && (data.registros || []).filter(filaSinModulo).length > 0 && (
              <p style={{ fontSize: 12.5, color: 'var(--color-slate-gray)', margin: '0 0 10px' }} role="note">
                En esta página, {(data.registros || []).filter(filaSinModulo).length.toLocaleString('es-BO')} de {(data.registros || []).length.toLocaleString('es-BO')} filas no traen módulo ni concepto identificado; se marcan como «Sin módulo».
              </p>
            )}
            {isFetching ? <BetoSkeleton /> : <div style={{ overflowX: 'auto' }} tabIndex={0} role="region" aria-label="Resultados de lectura BETO"><table className="dataops-table" style={{ width: '100%', tableLayout: 'fixed', textAlign: 'left' }}><thead><tr><th>Fila y documento</th><th>Módulo o concepto</th><th style={{ width: 100 }}>Índice</th><th>Resultado</th></tr></thead><tbody>{(data.registros || []).map(record => <RegistroBetoRow key={record.id} record={record} />)}</tbody></table>{!data.registros?.length && <EstadoVacio titulo="No hay registros para estos filtros" motivo="Ningún registro de la lectura coincide con el área, la condición, el dato o la búsqueda elegidos." accion="Cambia o limpia los filtros." />}</div>}
            <Paginacion pagina={filters.page} totalPaginas={pagination?.total_pages || 1} total={pagination?.total_items || 0} filasPorPagina={FILAS_BETO} disabled={isFetching} onChange={value => setFilters(prev => ({ ...prev, page: value }))} />
          </div>
        </> : null}
      </>}
      {fase !== 'error' && <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginTop: 20 }}>
        <Button variant="ghost" onClick={() => navigate(toDataopsPath('/ingesta', location.pathname))}>Volver a carga de archivos</Button>
        {!!batchId && fase !== 'consolidado' && <Button variant="ghost" onClick={irARevision}>Ver revisión <ArrowRight size={15} /></Button>}
      </div>}
      <BetoMetricasModal isOpen={metricasOpen} onClose={() => setMetricasOpen(false)} />
    </BatchFlowLayout>
  );
}

export default function BetoReadingFlowView() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const batchId = id || search.get('lote') || localStorage.getItem('last_active_batch_id');
  return <LecturaBeto key={batchId || 'sin-lote'} batchId={batchId} />;
}
