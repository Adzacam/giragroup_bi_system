/**
 * A7: conexion unica al WebSocket `/ws/notifications` con reconexion automatica.
 * Backoff exponencial 1 s -> 30 s con jitter (nunca supera el tope) y reinicio al abrir.
 * Acepta frames B8 {tipo,titulo,mensaje,ruta,filtros,nivel,creado_en} y los antiguos
 * {type:'NEW_ALERT',title,message,severity,category}; descarta pong y lo desconocido.
 */
import { useEffect, useRef, useState } from 'react';

export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_TOPE_MS = 30000;
export const PING_MS = 25000;
export const REVISAR_TOKEN_MS = 5000;
export const TIPOS_B8 = ['kpi_semaforo', 'lote_revision', 'carga_consolidada'];
export const NIVELES = ['info', 'exito', 'alerta', 'critico'];

/** Espera antes del intento n (0 = primer reintento). Jitter en la mitad superior: [0.5, 1] x base. */
export const calcularBackoff = (intento, aleatorio = Math.random) => {
  const base = Math.min(BACKOFF_TOPE_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, intento));
  return Math.round(base * (0.5 + 0.5 * aleatorio()));
};

const NIVEL_POR_SEVERIDAD = { CRITICAL: 'critico', ERROR: 'critico', WARNING: 'alerta', SUCCESS: 'exito', INFO: 'info' };

/** Devuelve un evento normalizado {tipo,titulo,mensaje,ruta,filtros,nivel,creado_en} o null si el frame no es un aviso. */
export const normalizarFrame = (frame) => {
  if (!frame || typeof frame !== 'object') return null;
  if (TIPOS_B8.includes(frame.tipo) && (frame.titulo || frame.mensaje)) {
    const ruta = typeof frame.ruta === 'string' && frame.ruta.startsWith('/') ? frame.ruta : null;
    return {
      tipo: frame.tipo,
      titulo: frame.titulo || '',
      mensaje: frame.mensaje || '',
      ruta,
      filtros: frame.filtros && typeof frame.filtros === 'object' ? frame.filtros : {},
      nivel: NIVELES.includes(frame.nivel) ? frame.nivel : 'info',
      creado_en: frame.creado_en || null,
    };
  }
  if (frame.type === 'NEW_ALERT') {
    return {
      tipo: 'alerta_sistema',
      titulo: frame.title || '',
      mensaje: frame.message || '',
      ruta: null,
      filtros: {},
      nivel: NIVEL_POR_SEVERIDAD[String(frame.severity || 'INFO').toUpperCase()] || 'info',
      creado_en: null,
    };
  }
  return null;
};

export const urlNotificaciones = (token) => {
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}/ws/notifications?token=${encodeURIComponent(token)}`;
};

/**
 * @returns {{caido: boolean}} caido = hay sesion y el socket no esta abierto tras un fallo.
 */
const tokenSesion = () => localStorage.getItem('gira_token');

export function useNotificacionesSocket({ onEvento, obtenerToken = tokenSesion, aleatorio = Math.random } = {}) {
  const [caido, setCaido] = useState(false);
  const alEvento = useRef(onEvento);
  alEvento.current = onEvento;

  useEffect(() => {
    if (typeof WebSocket === 'undefined' || typeof window === 'undefined') return undefined;
    let vivo = true;
    let ws = null;
    let intento = 0;
    let timerReintento = null;
    let timerPing = null;

    const limpiarPing = () => { if (timerPing) { clearInterval(timerPing); timerPing = null; } };

    const programar = (ms) => {
      timerReintento = setTimeout(conectar, ms);
    };

    function conectar() {
      timerReintento = null;
      if (!vivo) return;
      const token = obtenerToken();
      if (!token) {
        setCaido(false);
        programar(REVISAR_TOKEN_MS);
        return;
      }
      let socket;
      try {
        socket = new WebSocket(urlNotificaciones(token));
      } catch {
        setCaido(true);
        programar(calcularBackoff(intento++, aleatorio));
        return;
      }
      ws = socket;
      let cerrado = false;
      socket.onopen = () => {
        intento = 0;
        setCaido(false);
        limpiarPing();
        timerPing = setInterval(() => { try { socket.send('ping'); } catch { /* se reintenta al cerrar */ } }, PING_MS);
      };
      socket.onmessage = (ev) => {
        let datos;
        try { datos = JSON.parse(ev.data); } catch { return; }
        const evento = normalizarFrame(datos);
        if (evento) alEvento.current?.(evento);
      };
      const alCaer = () => {
        if (cerrado) return;
        cerrado = true;
        limpiarPing();
        if (!vivo) return;
        setCaido(true);
        programar(calcularBackoff(intento++, aleatorio));
      };
      socket.onerror = alCaer;
      socket.onclose = alCaer;
    }

    conectar();
    return () => {
      vivo = false;
      limpiarPing();
      if (timerReintento) clearTimeout(timerReintento);
      if (ws) { ws.onclose = null; ws.onerror = null; try { ws.close(); } catch { /* ya cerrado */ } }
    };
  }, [obtenerToken, aleatorio]);

  return { caido };
}

export default useNotificacionesSocket;
