import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Shield, ShieldCheck, AlertTriangle, Activity, Download, RefreshCw, Lock,
  FileSpreadsheet, AlertCircle, Users, Database, Terminal,
} from 'lucide-react';
import PageHeader from '../../components/shared/PageHeader';
import { BarraFiltros, TablaDensa, EstadoVacio, Esqueleto, VALOR_VACIO } from '../../components/tablero';
import { auditApi } from '../../api/auditApi';
import { kpiApi } from '../../api/kpiApi';
import { academicApi } from '../../api/academicApi';
import useKineticScroll from '../../hooks/useKineticScroll';
import { sileoToast } from '../../services/sileoToast';
import { useParentChildTransitionV2 } from '../../v2/transitions/useParentChildTransitionV2';
import CampoCensurado, { BotonOcultarTodo } from '../../components/shared/CampoCensurado';
import useRevealEstudiante from '../../hooks/useRevealEstudiante';
import { useRevealCampo } from '../dataops/hooks/useRevealCi';
import { maskCiCliente } from '../../utils/censura';
import KpiAuditoria from './auditoria/KpiAuditoria';
import ModalPipeline from './auditoria/ModalPipeline';
import { PildoraSeveridad, PildoraModulo, PildoraRol, maskNombre, accionSugerida, infoSeveridad } from './auditoria/insignias';
import './auditoria/auditoria.css';

const LIMITE_LOGS = 200;
const PESTANAS = [
  { id: 'trazabilidad', etiqueta: 'Trazabilidad y eventos', icono: Shield },
  { id: 'alertas', etiqueta: 'Reglas de negocio y alertas de riesgo', icono: AlertTriangle },
];

const FILTROS_LOGS = [
  { id: 'modulo', etiqueta: 'Módulo', opciones: [
    { valor: 'Seguridad & 2FA', etiqueta: 'Seguridad y verificación en dos pasos' },
    { valor: 'DataOps', etiqueta: 'Origen documental y DataOps' },
    { valor: 'Usuarios', etiqueta: 'Usuarios' },
  ] },
  { id: 'severidad', etiqueta: 'Nivel', opciones: [
    { valor: 'CRITICAL', etiqueta: 'Crítica' },
    { valor: 'WARNING', etiqueta: 'Advertencia' },
    { valor: 'INFO', etiqueta: 'Informativa' },
    { valor: 'SUCCESS', etiqueta: 'Correcta' },
  ] },
  { id: 'evento', etiqueta: 'Tipo de evento', placeholder: 'Todos los eventos', opciones: [
    { valor: 'APROBACION_BLOQUE', etiqueta: 'Aprobación en bloque' },
    { valor: 'REVELACION', etiqueta: 'Revelación autorizada' },
  ] },
];

const FILTROS_ALERTAS = [
  { id: 'tipo', etiqueta: 'Tipo de regla', placeholder: 'Todos los tipos', opciones: [
    { valor: 'ACADEMICO', etiqueta: 'Rendimiento académico' },
    { valor: 'DESERCION', etiqueta: 'Riesgo de deserción' },
    { valor: 'FINANCIERO', etiqueta: 'Situación financiera' },
    { valor: 'RIESGO_CRUZADO', etiqueta: 'Riesgo cruzado' },
    { valor: 'CALIDAD', etiqueta: 'Calidad de ingesta' },
  ] },
  { id: 'severidad', etiqueta: 'Severidad', placeholder: 'Todas', opciones: [
    { valor: 'CRITICAL', etiqueta: 'Crítica' },
    { valor: 'WARNING', etiqueta: 'Advertencia' },
    { valor: 'INFO', etiqueta: 'Informativa' },
  ] },
];

const esUsuarioGenerico = (v) => !v || /usuario autenticado/i.test(String(v));

export default function AuditoriaSistema() {
  useKineticScroll();
  const { triggerParentChild } = useParentChildTransitionV2();
  // Revelación auditada de las alertas (F14B-S5): estudiante de la dimensión (riesgos revelar) o caso de staging (dataops revelar-ci).
  const revelarEstudiante = useRevealEstudiante();
  const revelarCaso = useRevealCampo();

  const [activeTab, setActiveTab] = useState('trazabilidad');
  const tabRefs = useRef({});

  // ── Bitácora de eventos (pestaña 1) ──
  const [logs, setLogs] = useState([]);
  const [auditKpis, setAuditKpis] = useState({ total_eventos: 0, eventos_seguridad: 0, ingestas_dataops: 0, alertas_criticas: 0 });
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [filtroLogs, setFiltroLogs] = useState(VALOR_VACIO);
  const [busquedaAplicada, setBusquedaAplicada] = useState('');
  const [dwHealth, setDwHealth] = useState(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const filterModulo = filtroLogs.filtros.modulo || 'Todos';
  const filterSeveridad = filtroLogs.filtros.severidad || 'Todos';
  const filterTipoEvento = filtroLogs.filtros.evento || 'Todos';

  const checkHealth = async () => {
    setCheckingHealth(true);
    try {
      setDwHealth(await auditApi.getHealth());
    } finally {
      setCheckingHealth(false);
    }
  };

  useEffect(() => { checkHealth(); }, []);

  // ── Reglas y alertas (pestaña 2) ──
  const [alertas, setAlertas] = useState([]);
  const [casosCruzados, setCasosCruzados] = useState([]);
  const [isLoadingAlertas, setIsLoadingAlertas] = useState(false);
  const [filtroAlertas, setFiltroAlertas] = useState(VALOR_VACIO);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const botonPipelineRef = useRef(null);

  const loadAuditData = async () => {
    setIsLoadingLogs(true);
    try {
      const res = await auditApi.getLogs({
        modulo: filterModulo !== 'Todos' ? filterModulo : undefined,
        severidad: filterSeveridad !== 'Todos' ? filterSeveridad : undefined,
        busqueda: busquedaAplicada.trim() || undefined,
        limit: LIMITE_LOGS,
      });
      if (res && res.status === 'success') {
        setLogs(res.data || []);
        if (res.kpis) setAuditKpis(res.kpis);
      }
    } catch (err) {
      console.warn('Error al cargar logs de auditoría:', err);
    } finally {
      setIsLoadingLogs(false);
    }
  };

  const loadAlertasData = async () => {
    setIsLoadingAlertas(true);
    try {
      const [alertasRes, cruzadoRes] = await Promise.allSettled([
        kpiApi.getAlertas(),
        academicApi.getRiesgoCruzado(70.0, 2),
      ]);
      if (alertasRes.status === 'fulfilled' && alertasRes.value?.data) setAlertas(alertasRes.value.data);
      if (cruzadoRes.status === 'fulfilled' && cruzadoRes.value?.data) setCasosCruzados(cruzadoRes.value.data);
    } catch (err) {
      console.warn('Error al cargar alertas del motor de reglas:', err);
    } finally {
      setIsLoadingAlertas(false);
    }
  };

  // La búsqueda se envía al servidor con una pequeña espera para no consultar en cada tecla.
  useEffect(() => {
    const t = setTimeout(() => setBusquedaAplicada(filtroLogs.busqueda), 400);
    return () => clearTimeout(t);
  }, [filtroLogs.busqueda]);

  useEffect(() => {
    if (activeTab === 'trazabilidad') loadAuditData();
  }, [activeTab, filterModulo, filterSeveridad, busquedaAplicada]);

  useEffect(() => {
    if (activeTab === 'alertas' && alertas.length === 0) loadAlertasData();
  }, [activeTab]);

  // ── Exportación CSV de la bitácora cargada ──
  const handleExportCSV = () => {
    setIsExporting(true);
    try {
      const headers = ['ID', 'Fecha y hora', 'Módulo', 'Usuario y rol', 'Acción o evento', 'IP o canal', 'Severidad', 'Detalles'];
      const rows = filteredLogs.map((log) => [
        `"${log.id || ''}"`,
        `"${log.timestamp || ''}"`,
        `"${log.modulo || ''}"`,
        `"${log.usuario_rol || ''}"`,
        `"${(log.accion || '').replace(/"/g, '""')}"`,
        `"${log.ip_canal || ''}"`,
        `"${log.severidad || ''}"`,
        `"${(log.detalles || '').replace(/"/g, '""')}"`,
      ]);
      const csvContent = '﻿' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `auditoria_sistema_${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      sileoToast.icon({
        title: 'Auditoría exportada',
        description: `Se descargó un CSV con ${filteredLogs.length} eventos.`,
        icon: <Download size={16} color="var(--color-alert-green)" />,
      });
    } catch (err) {
      console.error('Error al exportar CSV:', err);
    } finally {
      setIsExporting(false);
    }
  };

  // ── Filtrado en memoria ──
  const filteredAlertas = useMemo(() => {
    const tipo = filtroAlertas.filtros.tipo;
    const sev = filtroAlertas.filtros.severidad;
    const q = filtroAlertas.busqueda.trim().toLowerCase();
    return alertas.filter((al) => {
      if (tipo && al.tipo !== tipo) return false;
      if (sev && al.severidad !== sev) return false;
      if (q) {
        return (al.estudiante || '').toLowerCase().includes(q)
          || (al.codigo_estudiante || '').toLowerCase().includes(q)
          || (al.regla || '').toLowerCase().includes(q)
          || (al.modulo || '').toLowerCase().includes(q);
      }
      return true;
    });
  }, [alertas, filtroAlertas]);

  const filteredLogs = useMemo(() => {
    if (filterTipoEvento === 'Todos') return logs;
    return logs.filter((l) => {
      const txt = `${l.etapa || ''} ${l.evento || ''} ${l.mensaje || ''} ${l.accion || ''}`.toUpperCase();
      if (filterTipoEvento === 'APROBACION_BLOQUE') return txt.includes('APROBACION_EN_BLOQUE') || txt.includes('APROBACION_BLOQUE');
      if (filterTipoEvento === 'REVELACION') return txt.includes('REVELACION');
      return true;
    });
  }, [logs, filterTipoEvento]);

  const totalCriticasAlertas = alertas.filter((a) => a.severidad === 'CRITICAL').length;
  const totalWarningAlertas = alertas.filter((a) => a.severidad === 'WARNING').length;
  const sinUsuarioEnLogs = logs.length > 0 && logs.every((l) => esUsuarioGenerico(l.usuario_rol));
  const totalEventos = Number(auditKpis.total_eventos) || 0;

  const columnasLogs = useMemo(() => [
    { id: 'timestamp', titulo: 'Fecha y hora', valor: (f) => f.timestamp, render: (f) => <span className="aud-mono">{f.timestamp}</span> },
    { id: 'modulo', titulo: 'Módulo', valor: (f) => f.modulo, render: (f) => <PildoraModulo modulo={f.modulo} /> },
    { id: 'usuario_rol', titulo: 'Usuario y rol', valor: (f) => (esUsuarioGenerico(f.usuario_rol) ? 'Sesión autenticada (usuario no registrado)' : f.usuario_rol) },
    { id: 'accion', titulo: 'Acción o evento', valor: (f) => f.accion },
    { id: 'severidad', titulo: 'Severidad', valor: (f) => infoSeveridad(f.severidad).etiqueta, render: (f) => <PildoraSeveridad severidad={f.severidad} /> },
  ], []);

  const columnasAlertas = useMemo(() => [
    { id: 'regla', titulo: 'Regla disparada', valor: (al) => al.regla, render: (al) => <span className="aud-mono">{al.regla}</span> },
    { id: 'severidad', titulo: 'Severidad', valor: (al) => infoSeveridad(al.severidad).etiqueta, render: (al) => <PildoraSeveridad severidad={al.severidad} /> },
    {
      id: 'estudiante',
      titulo: 'Estudiante',
      valor: (al) => maskNombre(al.estudiante),
      render: (al) => (
        <>
          {al.id_estudiante != null ? (
            <strong><CampoCensurado id={al.id_estudiante} campo="nombre" origen="estudiante" etiqueta="nombre" mascara={maskNombre(al.estudiante)} revelador={revelarEstudiante} /></strong>
          ) : al.id_staging != null ? (
            <strong><CampoCensurado id={al.id_staging} campo="nombre" etiqueta="nombre" mascara={maskNombre(al.estudiante)} revelador={revelarCaso} /></strong>
          ) : (
            <strong>{maskNombre(al.estudiante)}</strong>
          )}
          {al.codigo_estudiante && (
            <div className="aud-mono" style={{ color: 'var(--v2-tab-text-muted)' }}>
              {al.id_estudiante != null ? (
                <CampoCensurado id={al.id_estudiante} campo="codigo_estudiante" origen="estudiante" etiqueta="código" mascara={maskCiCliente(al.codigo_estudiante)} revelador={revelarEstudiante} mono />
              ) : al.id_staging != null ? (
                <CampoCensurado id={al.id_staging} campo="ci" etiqueta="cédula" mascara={maskCiCliente(al.codigo_estudiante)} revelador={revelarCaso} mono />
              ) : (
                maskCiCliente(al.codigo_estudiante)
              )}
            </div>
          )}
        </>
      ),
    },
    {
      id: 'metrica',
      titulo: 'Métrica',
      valor: (al) => textoMetrica(al),
      render: (al) => <span className="aud-mono" style={{ fontWeight: 600 }}>{renderMetrica(al, revelarCaso)}</span>,
    },
    { id: 'rol', titulo: 'Rol destinatario', valor: (al) => al.role_target, render: (al) => <PildoraRol rol={al.role_target} /> },
  ], [revelarEstudiante, revelarCaso]);

  const alTeclaPestana = (e, i) => {
    const mover = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: PESTANAS.length - 1 }[e.key];
    if (mover === undefined) return;
    e.preventDefault();
    const destino = PESTANAS[(mover + PESTANAS.length) % PESTANAS.length];
    setActiveTab(destino.id);
    tabRefs.current[destino.id]?.focus();
  };

  const cargando = isLoadingLogs || isLoadingAlertas;

  return (
    <div className="aud-raiz">
      <PageHeader
        category="Gobernanza y cumplimiento institucional"
        title="Auditoría, trazabilidad y alertas"
        subtitle="Registro cronológico de eventos, reglas de riesgo y alertas. Esta pantalla es de consulta."
        action={
          <div className="aud-acciones">
            <button
              onClick={activeTab === 'trazabilidad' ? loadAuditData : loadAlertasData}
              disabled={cargando}
              type="button"
              className="btn-pill-ghost aud-btn"
              title="Actualizar el registro"
            >
              <RefreshCw size={15} className={cargando ? 'spin' : ''} aria-hidden="true" />
              Refrescar
            </button>
            {activeTab === 'trazabilidad' && (
              <button
                onClick={handleExportCSV}
                disabled={isExporting || filteredLogs.length === 0}
                type="button"
                className="btn-pill-dark aud-btn aud-btn--solido"
              >
                <Download size={15} aria-hidden="true" />
                {isExporting ? 'Generando…' : 'Exportar auditoría'}
              </button>
            )}
          </div>
        }
      />

      <div className="aud-estado">
        <div className="aud-pestanas" role="tablist" aria-label="Secciones de auditoría">
          {PESTANAS.map((p, i) => {
            const Icono = p.icono;
            return (
              <button
                key={p.id}
                ref={(el) => { tabRefs.current[p.id] = el; }}
                type="button"
                role="tab"
                id={`aud-tab-${p.id}`}
                aria-selected={activeTab === p.id}
                aria-controls={`aud-panel-${p.id}`}
                tabIndex={activeTab === p.id ? 0 : -1}
                className="aud-pestana v2-pill-segment-btn"
                onClick={(e) => triggerParentChild(e.currentTarget, () => setActiveTab(p.id))}
                onKeyDown={(e) => alTeclaPestana(e, i)}
              >
                <Icono size={16} aria-hidden="true" />
                {p.etiqueta}
              </button>
            );
          })}
        </div>
        {dwHealth && (
          <div className="aud-salud" style={{ '--aud-acento': dwHealth.healthy ? 'var(--v2-tab-ok)' : 'var(--v2-tab-bad)' }} title={`Última verificación: ${dwHealth.checkedAt}`}>
            <Database size={14} aria-hidden="true" />
            <span>{dwHealth.healthy ? 'Almacén de datos conectado' : 'Almacén de datos sin conexión'}</span>
            <span className="aud-salud__medida">{dwHealth.latencyMs} ms · {dwHealth.checkedAt}</span>
            <button type="button" onClick={checkHealth} disabled={checkingHealth} aria-label="Volver a verificar la conexión al almacén de datos">
              <RefreshCw size={13} className={checkingHealth ? 'spin' : ''} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <div className="v2-parent-child-panel">
        {activeTab === 'trazabilidad' && (
          <div role="tabpanel" id="aud-panel-trazabilidad" aria-labelledby="aud-tab-trazabilidad">
            <div className="aud-kpis">
              <KpiAuditoria icono={Activity} etiqueta="Total de eventos registrados" valor={auditKpis.total_eventos} unidad="eventos" nota="En toda la bitácora, no solo los cargados abajo" />
              <KpiAuditoria icono={Lock} acento="var(--v2-cat-4)" etiqueta="Seguridad y verificación en dos pasos" valor={auditKpis.eventos_seguridad} unidad="registros" nota="Accesos, contraseñas y roles" />
              <KpiAuditoria icono={FileSpreadsheet} acento="var(--v2-cat-1)" etiqueta="Origen documental y lotes" valor={auditKpis.ingestas_dataops} unidad="lotes" nota="Procesamientos, normalización y registros de ingesta" />
              <KpiAuditoria icono={AlertTriangle} acento="var(--v2-tab-bad)" etiqueta="Alertas críticas" valor={auditKpis.alertas_criticas} unidad="críticas" nota="Severidad crítica en DataOps o seguridad" />
            </div>

            <div className="aud-bloque">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
                <div style={{ flex: '1 1 480px' }}>
                  <BarraFiltros
                    nombre="Filtros de la bitácora"
                    filtros={FILTROS_LOGS}
                    value={filtroLogs}
                    onChange={setFiltroLogs}
                    etiquetaBusqueda="Buscar por usuario, IP o acción"
                  />
                </div>
                <BotonOcultarTodo />
              </div>
            </div>

            <div className="aud-bloque">
              <div className="aud-bloque__cab">
                <h2 className="aud-bloque__titulo"><Shield size={16} aria-hidden="true" /> Bitácora de eventos de auditoría</h2>
                <span className="aud-bloque__nota">
                  {isLoadingLogs ? 'Consultando…'
                    : `${filteredLogs.length} ${filteredLogs.length === 1 ? 'evento' : 'eventos'} en la vista`
                      + (totalEventos > logs.length ? ` · últimos ${logs.length} de ${totalEventos} en total` : '')}
                </span>
              </div>
              {sinUsuarioEnLogs && (
                <p className="aud-aviso" role="note">
                  El registro actual no guarda el nombre de la persona: solo indica que la sesión estaba autenticada.
                </p>
              )}
              {isLoadingLogs && !logs.length ? (
                <Esqueleto nombre="bitácora de auditoría" lineas={5} />
              ) : !filteredLogs.length ? (
                <EstadoVacio titulo="Sin eventos para estos filtros" motivo="Ningún registro de auditoría coincide con los filtros aplicados." accion="Quita algún filtro o cambia la búsqueda." />
              ) : (
                <TablaDensa
                  nombre="bitácora de auditoría"
                  columnas={columnasLogs}
                  filas={filteredLogs}
                  idFila={(f, i) => f.id ?? i}
                  tamPagina={10}
                  expandible={(f) => (
                    <dl className="aud-detalle">
                      <div><dt>IP o canal</dt><dd className="aud-mono">{f.ip_canal || 'Sin dato'}</dd></div>
                      <div><dt>Detalles</dt><dd>{f.detalles || 'Sin detalles'}</dd></div>
                    </dl>
                  )}
                />
              )}
            </div>
          </div>
        )}

        {activeTab === 'alertas' && (
          <div role="tabpanel" id="aud-panel-alertas" aria-labelledby="aud-tab-alertas">
            <div className="aud-kpis">
              <KpiAuditoria icono={Activity} etiqueta="Alertas evaluadas" valor={alertas.length} unidad="alertas" nota="Reglas fijas del tipo si-entonces" />
              <KpiAuditoria icono={AlertTriangle} acento="var(--v2-tab-bad)" etiqueta="Alertas críticas" valor={totalCriticasAlertas} unidad="críticas" nota="Requieren acción prioritaria" />
              <KpiAuditoria icono={AlertCircle} acento="var(--v2-tab-warn)" etiqueta="Advertencias preventivas" valor={totalWarningAlertas} unidad="preventivas" nota="Riesgo temprano detectable" />
              <KpiAuditoria icono={Users} acento="var(--v2-tab-bad)" etiqueta="Casos con riesgo cruzado" valor={casosCruzados.length} unidad="estudiantes" nota="Bajo rendimiento y cuotas en mora" />
            </div>

            <div className="aud-bloque">
              <BarraFiltros
                nombre="Filtros de alertas"
                filtros={FILTROS_ALERTAS}
                value={filtroAlertas}
                onChange={setFiltroAlertas}
                etiquetaBusqueda="Buscar estudiante, regla o código"
              />
            </div>

            <div className="aud-bloque">
              <div className="aud-bloque__cab">
                <h2 className="aud-bloque__titulo"><ShieldCheck size={16} aria-hidden="true" /> Matriz de reglas disparadas</h2>
                <span className="aud-bloque__nota">
                  {filteredAlertas.length} {filteredAlertas.length === 1 ? 'registro' : 'registros'} · cédulas y nombres enmascarados
                </span>
              </div>
              {isLoadingAlertas && !alertas.length ? (
                <Esqueleto nombre="reglas de riesgo" lineas={5} />
              ) : !filteredAlertas.length ? (
                <EstadoVacio titulo="Sin alertas para estos filtros" motivo="El motor de reglas no detectó alertas con los filtros elegidos." accion="Quita algún filtro para ver todas." />
              ) : (
                <TablaDensa
                  nombre="reglas disparadas"
                  columnas={columnasAlertas}
                  filas={filteredAlertas}
                  idFila={(al, i) => `${al.regla}-${al.id_estudiante ?? al.id_staging ?? 'x'}-${i}`}
                  tamPagina={10}
                  nombreArchivo="reglas-disparadas-censuradas"
                  expandible={(al) => (
                    <dl className="aud-detalle">
                      <div><dt>Umbral</dt><dd className="aud-mono">{al.umbral_disparador ?? 'Sin dato'}</dd></div>
                      <div><dt>Acción sugerida</dt><dd>{accionSugerida(al)}</dd></div>
                    </dl>
                  )}
                />
              )}
            </div>
          </div>
        )}
      </div>

      <div className="aud-avanzado">
        <p>
          <strong>Procesamiento manual.</strong> Para cargar un archivo o reprocesar un documento sin esperar al ciclo normal. Cambia datos del almacén; pide confirmación antes de ejecutar.
        </p>
        <button
          ref={botonPipelineRef}
          onClick={() => setIsModalOpen(true)}
          type="button"
          className="btn-pill-ghost aud-btn"
          title="Ejecutar una ingesta manual hacia el almacén de datos"
        >
          <Terminal size={15} aria-hidden="true" />
          Ejecutar pipeline bajo demanda…
        </button>
      </div>

      <ModalPipeline
        abierto={isModalOpen}
        onCerrar={() => setIsModalOpen(false)}
        onEjecutado={() => { loadAuditData(); loadAlertasData(); }}
      />
    </div>
  );
}

/** Texto plano (y enmascarado) de la métrica para ordenar y exportar. */
function textoMetrica(al) {
  const m = al.metrica_valor;
  if (typeof m === 'object' && m !== null) {
    if (m.cuotas_impagas !== undefined) return `${m.cuotas_impagas} ctas · Bs. ${Number(m.deuda || 0).toLocaleString('es-BO')}`;
    if (m.score_fuzzy !== undefined) return `${m.score_fuzzy}%${m.mejor_candidato ? ` (${maskNombre(m.mejor_candidato)})` : ''}`;
    if (m.nota_actual !== undefined) return `Nota ${m.nota_actual} · ${m.cuotas_mora} ctas`;
    return JSON.stringify(m);
  }
  return String(m ?? '—');
}

function renderMetrica(al, revelarCaso) {
  const m = al.metrica_valor;
  if (typeof m === 'object' && m !== null && m.score_fuzzy !== undefined) {
    return (
      <>
        {`${m.score_fuzzy}%`}
        {m.mejor_candidato && (al.id_staging != null
          ? <> <CampoCensurado id={al.id_staging} campo="sugerencia" etiqueta="nombre del padrón" mascara={maskNombre(m.mejor_candidato)} revelador={revelarCaso} /></>
          : ` (${maskNombre(m.mejor_candidato)})`)}
      </>
    );
  }
  return textoMetrica(al);
}
