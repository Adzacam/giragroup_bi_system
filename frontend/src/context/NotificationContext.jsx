import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { notificationService } from '../services/notificationService';
import { sileoToast } from '../services/sileoToast';
import { reproducir } from '../services/sonidos';

const NotificationContext = createContext({
  notifications: [],
  unreadCount: 0,
  loading: false,
  markAsRead: async () => {},
  markAllRead: async () => {},
  refreshNotifications: async () => {},
  notify: () => {},
});

export function NotificationProvider({ children }) {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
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

  const unreadCount = notificationService.getUnreadCount(notifications);

  const value = useMemo(() => ({
    notifications,
    unreadCount,
    loading,
    markAsRead,
    markAllRead,
    refreshNotifications,
    notify,
  }), [notifications, unreadCount, loading, markAsRead, markAllRead, refreshNotifications, notify]);

  return (
    <NotificationContext.Provider value={value}>
      {children}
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
