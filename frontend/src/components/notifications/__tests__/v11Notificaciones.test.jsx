// @vitest-environment jsdom
// A7: servicio unico de notificaciones (niveles, apilado, agrupacion, enlace profundo, reconexion).
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';

const { sileoMock, navigate } = vi.hoisted(() => ({
  sileoMock: Object.fromEntries(['success', 'error', 'warning', 'info', 'action', 'show', 'dismiss', 'clear', 'promise'].map((k) => [k, vi.fn()])),
  navigate: vi.fn(),
}));
vi.mock('sileo', () => ({ sileo: sileoMock }));
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('../../../services/sonidos', () => ({ reproducir: vi.fn() }));
vi.mock('../../../services/notificationService', () => ({
  notificationService: {
    fetchNotifications: vi.fn(async () => []),
    normalizeSeverity: (s) => s, getUnreadCount: () => 0,
    markAsRead: vi.fn(), markAllAsRead: vi.fn(), createNotification: vi.fn(),
  },
}));

import { NotificationProvider } from '../../../context/NotificationContext';
import { sileoToast } from '../../../services/sileoToast';
import { calcularBackoff, normalizarFrame } from '../../../hooks/useNotificacionesSocket';

class WSFalso {
  static instancias = [];
  constructor(url) { this.url = url; this.send = vi.fn(); this.close = vi.fn(); WSFalso.instancias.push(this); }
  abrir() { this.onopen?.(); }
  mensaje(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
  caer() { this.onclose?.(); }
}
const ultimo = () => WSFalso.instancias.at(-1);

const B8 = (tipo, nivel, extra = {}) => ({
  tipo, titulo: `T-${tipo}`, mensaje: 'm', nivel, creado_en: '2026-12-02T10:00:00+00:00',
  ruta: '/cmi?perspectiva=FINANCIERA&kpi=KPI-05', filtros: { kpi: 'KPI-05' }, ...extra,
});

beforeEach(() => {
  vi.useFakeTimers();
  WSFalso.instancias = [];
  vi.stubGlobal('WebSocket', WSFalso);
  localStorage.setItem('gira_token', 'tok');
  Object.values(sileoMock).forEach((f) => f.mockReset());
  navigate.mockReset();
  sileoToast.clear();
  render(<NotificationProvider><span>app</span></NotificationProvider>);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

describe('A7 niveles y enlace profundo', () => {
  it.each([['info', 'info'], ['exito', 'success'], ['alerta', 'warning'], ['critico', 'error']])('nivel %s -> sileo.%s', (nivel, metodo) => {
    act(() => ultimo().mensaje(B8('kpi_semaforo', nivel)));
    expect(sileoMock[metodo]).toHaveBeenCalledTimes(1);
  });

  it('clic en Ver navega a la ruta con sus query params', () => {
    act(() => ultimo().mensaje(B8('kpi_semaforo', 'critico')));
    const op = sileoMock.error.mock.calls[0][0];
    expect(op.title).toBe('T-kpi_semaforo');
    act(() => op.button.onClick());
    expect(navigate).toHaveBeenCalledWith('/cmi?perspectiva=FINANCIERA&kpi=KPI-05');
  });

  it('frame NEW_ALERT antiguo sigue funcionando (sin enlace)', () => {
    act(() => ultimo().mensaje({ type: 'NEW_ALERT', title: 'Caida', message: 'x', severity: 'CRITICAL', category: 'SYSTEM' }));
    const op = sileoMock.error.mock.calls[0][0];
    expect(op.title).toBe('Caida');
    expect(op.button.title).toBe('Cerrar');
    act(() => ultimo().mensaje({ type: 'pong', payload: 'ping' }));
    expect(sileoMock.error).toHaveBeenCalledTimes(1);
  });

  it('normalizarFrame descarta frames desconocidos y rutas sin barra', () => {
    expect(normalizarFrame({ foo: 1 })).toBeNull();
    expect(normalizarFrame(B8('lote_revision', 'info', { ruta: 'x' })).ruta).toBeNull();
  });
});

describe('A7 apilado y agrupacion', () => {
  it('maximo 3 visibles', () => {
    ['kpi_semaforo', 'lote_revision', 'carga_consolidada', 'kpi_semaforo', 'lote_revision'].forEach((t) => act(() => ultimo().mensaje(B8(t, 'info'))));
    expect(sileoMock.info).toHaveBeenCalledTimes(5);
    expect(sileoToast.getActiveToastsState().zonas.aviso).toBe(3);
  });

  it('seguidos del mismo tipo: un toast con contador', () => {
    [1, 2, 3].forEach(() => act(() => ultimo().mensaje(B8('kpi_semaforo', 'alerta'))));
    const llamadas = sileoMock.warning.mock.calls.map((c) => c[0]);
    expect(llamadas).toHaveLength(3);
    expect(new Set(llamadas.map((o) => o.id)).size).toBe(1); // reutilizan el mismo id
    expect(llamadas.at(-1).title).toBe('T-kpi_semaforo (×3)');
    expect(sileoToast.getActiveToastsState().zonas.aviso).toBe(1);
  });
});

describe('A7.1 reconexion e indicador', () => {
  it('backoff exponencial con tope y jitter acotado', () => {
    const esperas = [0, 1, 2, 3, 4, 5, 6, 10].map((n) => calcularBackoff(n, () => 1));
    expect(esperas).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
    expect(calcularBackoff(0, () => 0)).toBe(500);
  });

  it('al caer aparece Sin conexion, reintenta con backoff creciente y desaparece al abrir', () => {
    const estado = () => screen.getByTestId('indicador-conexion');
    expect(WSFalso.instancias).toHaveLength(1);
    expect(ultimo().url).toContain('/ws/notifications?token=tok');
    act(() => ultimo().abrir());
    expect(screen.queryByText('Sin conexión')).toBeNull();

    act(() => ultimo().caer());
    expect(screen.getByText('Sin conexión')).toBeTruthy();
    expect(estado().getAttribute('role')).toBe('status');
    expect(estado().getAttribute('aria-live')).toBe('polite');

    // 1er reintento en [500, 1000] ms
    act(() => vi.advanceTimersByTime(499));
    expect(WSFalso.instancias).toHaveLength(1);
    act(() => vi.advanceTimersByTime(501));
    expect(WSFalso.instancias).toHaveLength(2);

    // 2do fallo: espera en [1000, 2000] ms -> no reintenta antes de 1000
    act(() => ultimo().caer());
    act(() => vi.advanceTimersByTime(999));
    expect(WSFalso.instancias).toHaveLength(2);
    act(() => vi.advanceTimersByTime(1001));
    expect(WSFalso.instancias).toHaveLength(3);
    expect(screen.getByText('Sin conexión')).toBeTruthy();

    act(() => ultimo().abrir());
    expect(screen.queryByText('Sin conexión')).toBeNull();

    // tras abrir el backoff se reinicia
    act(() => ultimo().caer());
    act(() => vi.advanceTimersByTime(1001));
    expect(WSFalso.instancias).toHaveLength(4);
  });
});
