import { plural } from '../../utils/plural';
import React, { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, CheckCheck } from 'lucide-react';
import PageHeader from '../../components/shared/PageHeader';
import Paginacion from '../../components/shared/Paginacion';
import BarraFiltros from '../../components/tablero/BarraFiltros';
import EstadoVacio from '../../components/tablero/EstadoVacio';
import { useNotifications } from '../../context/NotificationContext';
import { notificationService } from '../../services/notificationService';
import { useParentChildTransitionV2 } from '../../v2/transitions/useParentChildTransitionV2';
import {
  PERIODOS, FILAS_POR_PAGINA, etiquetaTipo, opcionesTipo, filtrarPorTipoYFecha, enlaceProfundo, paginar,
} from './notificacionesFiltros';
import '../../components/tablero/tablero.css';
import './notificaciones.css';

const NIVELES = [
  { key: 'ALL', label: 'Todas' },
  { key: 'CRITICAL', label: 'Críticas' },
  { key: 'WARNING', label: 'Advertencias' },
  { key: 'INFO', label: 'Informativas' },
];

const FILTROS_VACIOS = { busqueda: '', filtros: {} };

function iconoSeveridad(severity) {
  switch (notificationService.normalizeSeverity(severity)) {
    case 'CRITICAL': return <AlertCircle size={20} color="var(--color-alert-red)" aria-label="Crítica" role="img" />;
    case 'WARNING': return <AlertTriangle size={20} color="var(--color-alert-amber)" aria-label="Advertencia" role="img" />;
    case 'INFO': return <Info size={20} color="var(--sileo-state-info, var(--color-slate-gray))" aria-label="Informativa" role="img" />;
    default: return <CheckCircle2 size={20} color="var(--color-slate-gray)" aria-hidden="true" />;
  }
}

export default function NotificationsPage() {
  const [nivel, setNivel] = useState('ALL');
  const [barra, setBarra] = useState(FILTROS_VACIOS);
  const [pagina, setPagina] = useState(1);
  const [seleccion, setSeleccion] = useState(() => new Set());
  const { notifications, unreadCount, loading, markAsRead, markAllRead } = useNotifications();
  const { triggerParentChild } = useParentChildTransitionV2();

  const tipo = barra.filtros.tipo || '';
  const periodo = barra.filtros.periodo || '';

  const filtrosBarra = useMemo(() => [
    { id: 'tipo', etiqueta: 'Tipo', placeholder: 'Todos los tipos', opciones: opcionesTipo(notifications) },
    { id: 'periodo', etiqueta: 'Fecha', placeholder: 'Todo el historial', opciones: PERIODOS.map((p) => ({ valor: p.valor, etiqueta: p.etiqueta })) },
  ], [notifications]);

  // Los conteos por nivel respetan tipo y fecha; el nivel se aplica encima.
  const baseTipoFecha = useMemo(
    () => filtrarPorTipoYFecha(notifications, { tipo, periodo }),
    [notifications, tipo, periodo],
  );
  const counts = notificationService.getSeverityCounts(baseTipoFecha);
  const filtradas = notificationService.filterNotifications(baseTipoFecha, nivel);
  const pag = paginar(filtradas, pagina, FILAS_POR_PAGINA);
  const agrupadas = notificationService.groupByDate(pag.items);
  const hayFiltros = nivel !== 'ALL' || Boolean(tipo) || Boolean(periodo);

  const noLeidasFiltradas = filtradas.filter((n) => !n.is_read);
  const noLeidasPagina = pag.items.filter((n) => !n.is_read);
  const seleccionadas = noLeidasFiltradas.filter((n) => seleccion.has(n.id));
  const paginaCompletaMarcada = noLeidasPagina.length > 0 && noLeidasPagina.every((n) => seleccion.has(n.id));

  const cambiarBarra = (nuevo) => { setBarra({ busqueda: '', filtros: nuevo.filtros }); setPagina(1); setSeleccion(new Set()); };
  const quitarFiltros = () => { setBarra(FILTROS_VACIOS); setNivel('ALL'); setPagina(1); setSeleccion(new Set()); };
  const alternar = (id) => setSeleccion((prev) => {
    const sig = new Set(prev);
    if (sig.has(id)) sig.delete(id); else sig.add(id);
    return sig;
  });
  const alternarPagina = () => setSeleccion((prev) => {
    const sig = new Set(prev);
    noLeidasPagina.forEach((n) => (paginaCompletaMarcada ? sig.delete(n.id) : sig.add(n.id)));
    return sig;
  });
  const marcarLote = (lista) => {
    lista.forEach((n) => markAsRead(n.id));
    setSeleccion(new Set());
  };

  let cascadeIndex = 0;

  return (
    <div className="notif-pagina">
      <PageHeader
        category="Sistema institucional"
        title="Centro de notificaciones"
        subtitle={unreadCount > 0 ? `Tienes ${unreadCount} ${plural(unreadCount, 'notificación', 'notificaciones')} ${plural(unreadCount, 'no leída', 'no leídas')}` : 'No tienes notificaciones pendientes'}
        action={
          unreadCount > 0 ? (
            <button
              onClick={markAllRead}
              className="btn-pill-dark"
              type="button"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 20px', fontSize: '13px', minHeight: '40px' }}
            >
              <CheckCheck size={16} aria-hidden="true" /> Marcar todas como leídas
            </button>
          ) : null
        }
      />

      <BarraFiltros
        nombre="Filtrar notificaciones por tipo y fecha"
        filtros={filtrosBarra}
        value={barra}
        onChange={cambiarBarra}
        conBusqueda={false}
      />

      <div className="notif-nivel v2-pill-segment" role="group" aria-label="Filtrar notificaciones por nivel">
        {NIVELES.map(({ key, label }) => {
          const activo = nivel === key;
          return (
            <button
              key={key}
              aria-pressed={activo}
              aria-controls="v2-notif-list"
              onClick={(e) =>
                triggerParentChild(e.currentTarget, () => { setNivel(key); setPagina(1); setSeleccion(new Set()); }, {
                  focusTargetId: 'v2-notif-list',
                })
              }
              type="button"
              className={`notif-nivel__btn v2-pill-segment-btn ${activo ? 'is-active' : ''}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 16px',
                borderRadius: '9999px',
                fontSize: '13px',
                fontWeight: activo ? 600 : 500,
                border: activo ? '1.5px solid var(--color-gira-gold)' : '1.5px solid transparent',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                backgroundColor: activo ? 'var(--color-paper-white)' : 'transparent',
                color: activo ? 'var(--color-ink-black)' : 'var(--color-slate-gray)',
                boxShadow: activo ? 'var(--shadow-subtle)' : 'none',
              }}
            >
              <span>{label}</span>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  padding: '1px 7px',
                  borderRadius: '9999px',
                  backgroundColor: activo ? 'var(--color-mist-gray)' : 'var(--color-paper-white)',
                  color: activo ? 'var(--color-ink-black)' : 'var(--color-slate-gray)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {counts[key] ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {!loading && noLeidasFiltradas.length > 0 && (
        <div className="notif-barra" role="region" aria-label="Acciones en lote">
          <label className="notif-barra__todos">
            <input
              type="checkbox"
              className="notif-check"
              checked={paginaCompletaMarcada}
              onChange={alternarPagina}
              disabled={noLeidasPagina.length === 0}
            />
            Seleccionar las no leídas de esta página
          </label>
          <button type="button" className="notif-accion" disabled={seleccionadas.length === 0} onClick={() => marcarLote(seleccionadas)}>
            <CheckCheck size={14} aria-hidden="true" />
            {seleccionadas.length > 0
              ? `Marcar ${seleccionadas.length} como ${plural(seleccionadas.length, 'leída', 'leídas')}`
              : 'Marcar seleccionadas como leídas'}
          </button>
          {hayFiltros && noLeidasFiltradas.length < unreadCount && (
            <button type="button" className="notif-accion" onClick={() => marcarLote(noLeidasFiltradas)}>
              Marcar las {noLeidasFiltradas.length} filtradas como leídas
            </button>
          )}
          <span className="notif-barra__resumen" role="status">
            {filtradas.length} {plural(filtradas.length, 'aviso', 'avisos')}, {noLeidasFiltradas.length} sin leer
          </span>
        </div>
      )}

      <div id="v2-notif-list" className="v2-parent-child-panel" tabIndex={-1} style={{ outline: 'none' }}>
        {loading ? (
          <div role="status" style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--color-slate-gray)' }}>
            Cargando notificaciones...
          </div>
        ) : filtradas.length === 0 ? (
          notifications.length === 0 ? (
            <EstadoVacio
              titulo="Sin notificaciones"
              motivo="Todavía no hay avisos para tu cuenta."
              accion="Cuando el sistema genere un aviso para tu rol, aparecerá aquí."
            />
          ) : (
            <EstadoVacio
              titulo="Ningún aviso coincide con los filtros"
              motivo={`Hay ${notifications.length} ${plural(notifications.length, 'aviso', 'avisos')} en total, pero ninguno cumple ${[
                nivel !== 'ALL' && `el nivel «${NIVELES.find((x) => x.key === nivel).label.toLowerCase()}»`,
                tipo && `el tipo «${etiquetaTipo(tipo)}»`,
                periodo && `el período «${PERIODOS.find((p) => p.valor === periodo)?.etiqueta.toLowerCase()}»`,
              ].filter(Boolean).join(' y ')}.`}
              accion="Quita los filtros para ver todos los avisos."
            >
              <button type="button" className="notif-accion notif-vacio-btn" onClick={quitarFiltros}>
                Ver todas las notificaciones
              </button>
            </EstadoVacio>
          )
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
              {Object.entries(agrupadas).map(([fecha, notifs]) => (
                <section key={fecha} aria-label={`Notificaciones del ${fecha}`}>
                  <h2 className="notif-grupo-titulo">{fecha}</h2>
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {notifs.map((notification) => {
                      const rawTime = notification.created_at || notification.timestamp;
                      const timeStr = rawTime ? new Date(rawTime).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' }) : '';
                      const itemDelay = `${Math.min(cascadeIndex++, 10) * 45}ms`;
                      const sinLeer = !notification.is_read;
                      const ruta = enlaceProfundo(notification);
                      const etiquetaTipoAviso = etiquetaTipo(notification.category);

                      return (
                        <li
                          key={`${nivel}-${notification.id}`}
                          className={`floating-artifact v2-notif-cascade-item notif-tarjeta${sinLeer ? ' is-unread' : ''}`}
                          style={{ animationDelay: itemDelay }}
                        >
                          {sinLeer ? (
                            <input
                              type="checkbox"
                              className="notif-check"
                              checked={seleccion.has(notification.id)}
                              onChange={() => alternar(notification.id)}
                              aria-label={`Seleccionar «${notification.title}»`}
                            />
                          ) : (
                            <span className="notif-check-hueco" aria-hidden="true" />
                          )}
                          <div style={{ flexShrink: 0, marginTop: '2px' }}>{iconoSeveridad(notification.severity)}</div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <h3 className="notif-titulo" style={{ fontWeight: sinLeer ? 700 : 600 }}>
                                  {ruta ? (
                                    <Link
                                      to={ruta}
                                      className="notif-titulo-enlace"
                                      onClick={() => { if (sinLeer) markAsRead(notification.id); }}
                                    >
                                      {notification.title}
                                    </Link>
                                  ) : notification.title}
                                </h3>
                                {etiquetaTipoAviso && <span className="notif-tipo">{etiquetaTipoAviso}</span>}
                              </div>
                              {timeStr && <span className="notif-hora">{timeStr}</span>}
                            </div>
                            <p className="notif-mensaje">{notification.message}</p>
                            {sinLeer && (
                              <button type="button" className="notif-accion" onClick={() => markAsRead(notification.id)}>
                                Marcar como leída
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
            <Paginacion
              pagina={pag.pagina}
              totalPaginas={pag.totalPaginas}
              total={pag.total}
              filasPorPagina={FILAS_POR_PAGINA}
              onChange={(p) => { setPagina(p); setSeleccion(new Set()); }}
            />
          </>
        )}
      </div>
    </div>
  );
}
