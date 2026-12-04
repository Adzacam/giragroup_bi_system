import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { notificationService } from '../services/notificationService';
import { sileoToast } from '../services/sileoToast';
import { reproducir } from '../services/sonidos';
import * as Router from 'react-router-dom';
import { useNotificacionesSocket } from '../hooks/useNotificacionesSocket';
import IndicadorConexion from '../components/notifications/IndicadorConexion';

// Algunas pruebas simulan react-router-dom con pocas exportaciones: se leen con guarda.
const leerRouter = (nombre) => { try { return Router[nombre]; } catch { return undefined; } };
const useNavigateRouter = leerRouter('useNavigate');
const useNavegador = () => {
  try { return useNavigateRouter ? useNavigateRouter() : null; } catch { return null; }
};

// nivel del backend -> metodo del servicio de avisos
const METODO_POR_NIVEL = { info: 'info', exito: 'success', alerta: 'warning', critico: 'error' };

const NotificationContext = createContext({
  notifications: [],
  unreadCount: 0,
  loading: false,
  markAsRead: async () => {},
  markAllRead: async () => {},
  refreshNotifications: async () => {},
  notify: () => {},
  mostrarEvento: () => {},
  conexionCaida: false,
});

export function NotificationProvider({ children }) {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const navegar = useNavegador();
  const navegarRef = useRef(navegar);
  navegarRef.current = navegar;
  const ultimoGrupo = useRef(null); // { clave, id, cuenta }
  const secuencia = useRef(0);
  // Base para detectar avisos nuevos de la campana: ids ya vistos y sesion a la que pertenecen.
  const idsVistos = useRef(null);
  const sesionVista = useRef(null);

  // Un solo sonido por tanda: suena segun la severidad mas alta de los avisos nuevos sin leer.
  // La primera carga de cada sesion es la base y no suena.
  const sonarNuevos = useCallback((list) => {
    if (!Array.isArray(list)) return;
    const sesion = localStorage.getItem('gira_token');
    const ids = new Set(list.map((n) => n?.id));
    const hayBase = idsVistos.current !== null && sesionVista.current === sesion;
    const nuevos = hayBase ? list.filter((n) => n && !n.is_read && !idsVistos.current.has(n.id)) : [];
    idsVistos.current = ids;
    sesionVista.current = sesion;
    if (!nuevos.length) return;
    const fuerte = nuevos.some((n) => notificationService.normalizeSeverity(n.severity) !== 'INFO');
    reproducir(fuerte ? 'aviso_warning' : 'aviso_info');
  }, []);

  const refreshNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const list = await notificationService.fetchNotifications();
      setNotifications(list);
      sonarNuevos(list);
    } catch (e) {
      console.error('[NotificationContext] Error cargando notificaciones:', e);
    } finally {
      setLoading(false);
    }
  }, [sonarNuevos]);

  useEffect(() => {
    // Solo consultar si existe token de sesión activo en el navegador
    if (localStorage.getItem('gira_token')) {
      refreshNotifications();
    }
  }, [refreshNotifications]);

  const markAsRead = useCallback(async (id) => {
    setNotifications((prev) => {
      const updated = prev.map((n) => (n.id === id ? { ...n, is_read: true } : n));
      notificationService.markAsRead(id, prev);
      return updated;
    });
  }, []);

  const markAllRead = useCallback(async () => {
    setNotifications((prev) => {
      const updated = prev.map((n) => ({ ...n, is_read: true }));
      notificationService.markAllAsRead(prev);
      return updated;
    });
  }, []);

  const notify = useCallback(({ title, message, category = 'Sistema', severity = 'INFO', link = null }) => {
    const sev = (severity || 'INFO').toUpperCase();
    if (sev === 'CRITICAL' || sev === 'ERROR') {
      sileoToast.error({ title, description: message, position: 'top-center' });
    } else if (sev === 'WARNING') {
      sileoToast.warning({ title, description: message, position: 'top-center' });
    } else if (sev === 'SUCCESS') {
      sileoToast.success({ title, description: message, position: 'top-center' });
    } else {
      sileoToast.info({ title, description: message, position: 'top-center' });
    }

    setNotifications((prev) => {
      const { updatedList } = notificationService.createNotification(
        { title, message, category, severity, link },
        prev
      );

      // Si el navegador tiene permisos de notificación nativa, despacharla también
      if ('Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification(title, {
            body: message,
            icon: '/favicon.ico',
          });
        } catch (e) {
          // Ignore desktop notification error in environments without full support
        }
      }

      return updatedList;
    });
  }, []);

  /** Aviso de un evento normalizado: agrupa seguidos del mismo tipo (contador) y enlaza a `ruta`. */
  const mostrarEvento = useCallback((evento) => {
    const metodo = METODO_POR_NIVEL[evento.nivel] || 'info';
    const previo = ultimoGrupo.current;
    const sigueVisible = previo && previo.clave === evento.tipo
      && sileoToast.getActiveToastsState().ids.aviso.includes(previo.id);
    const grupo = sigueVisible
      ? { ...previo, cuenta: previo.cuenta + 1 }
      : { clave: evento.tipo, id: `gira-evento-${++secuencia.current}`, cuenta: 1 };
    let idReal = grupo.id;
    const opciones = {
      id: grupo.id,
      title: grupo.cuenta > 1 ? `${evento.titulo} (×${grupo.cuenta})` : evento.titulo,
      description: evento.mensaje,
    };
    if (evento.ruta) {
      opciones.button = {
        title: 'Ver',
        onClick: () => { navegarRef.current?.(evento.ruta); sileoToast.dismiss(idReal); },
      };
    }
    // el servicio puede cambiar el id (sufijo si el anterior acaba de cerrarse): se guarda el real
    idReal = sileoToast[metodo](opciones) || idReal;
    ultimoGrupo.current = { ...grupo, id: idReal };
    return ultimoGrupo.current;
  }, []);

  const alEventoSocket = useCallback((evento) => {
    mostrarEvento(evento);
    refreshNotifications();
  }, [mostrarEvento, refreshNotifications]);

  const { caido } = useNotificacionesSocket({ onEvento: alEventoSocket });

  const unreadCount = notificationService.getUnreadCount(notifications);

  const value = useMemo(() => ({
    notifications,
    unreadCount,
    loading,
    markAsRead,
    markAllRead,
    refreshNotifications,
    notify,
    mostrarEvento,
    conexionCaida: caido,
  }), [notifications, unreadCount, loading, markAsRead, markAllRead, refreshNotifications, notify, mostrarEvento, caido]);

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <IndicadorConexion caido={caido} />
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications debe utilizarse dentro de un NotificationProvider');
  }
  return context;
}
