// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const markAsRead = vi.fn();
const markAllRead = vi.fn();
let lista = [];

vi.mock('../../../context/NotificationContext', () => ({
  useNotifications: () => ({
    notifications: lista,
    unreadCount: lista.filter((n) => !n.is_read).length,
    loading: false,
    markAsRead,
    markAllRead,
  }),
}));
vi.mock('../../../v2/transitions/useParentChildTransitionV2', () => ({
  useParentChildTransitionV2: () => ({ triggerParentChild: (_el, fn) => fn() }),
}));

import NotificationsPage from '../NotificationsPage';
import { filtrarPorTipoYFecha, enlaceProfundo, paginar, opcionesTipo } from '../notificacionesFiltros';

const ahora = new Date();
const haceDias = (d) => new Date(ahora.getTime() - d * 86400000).toISOString();
const montar = () => render(<MemoryRouter><NotificationsPage /></MemoryRouter>);

beforeEach(() => {
  markAsRead.mockClear();
  markAllRead.mockClear();
  lista = [
    { id: 1, title: 'Mora alta', message: 'm1', severity: 'CRITICAL', category: 'FINANCIERO', is_read: false, created_at: haceDias(0), link: '/financiero/cartera?x=1' },
    { id: 2, title: 'Lote listo', message: 'm2', severity: 'INFO', category: 'DATAOPS', is_read: false, created_at: haceDias(3) },
    { id: 3, title: 'Antiguo', message: 'm3', severity: 'WARNING', category: 'FINANCIERO', is_read: true, created_at: haceDias(40), link: '//malo.example' },
  ];
});
afterEach(cleanup);

describe('F1-NOT / F3 notificaciones', () => {
  it('lógica: tipo, período, enlace seguro y paginación', () => {
    expect(opcionesTipo(lista).map((o) => o.valor)).toEqual(['DATAOPS', 'FINANCIERO']);
    expect(filtrarPorTipoYFecha(lista, { tipo: 'FINANCIERO' })).toHaveLength(2);
    expect(filtrarPorTipoYFecha(lista, { periodo: '7d' }).map((n) => n.id)).toEqual([1, 2]);
    expect(filtrarPorTipoYFecha(lista, { periodo: 'hoy' }).map((n) => n.id)).toEqual([1]);
    expect(enlaceProfundo(lista[0])).toBe('/financiero/cartera?x=1');
    expect(enlaceProfundo(lista[2])).toBeNull();
    expect(enlaceProfundo({ link: 'https://x.com' })).toBeNull();
    const grande = Array.from({ length: 45 }, (_, i) => ({ id: i }));
    expect(paginar(grande, 3).items).toHaveLength(5);
    expect(paginar(grande, 9).pagina).toBe(3);
  });

  it('F1-NOT-02: el título con ruta es un enlace profundo y marca leída al abrir; sin ruta es texto', () => {
    montar();
    const enlace = screen.getByRole('link', { name: 'Mora alta' });
    expect(enlace.getAttribute('href')).toBe('/financiero/cartera?x=1');
    fireEvent.click(enlace);
    expect(markAsRead).toHaveBeenCalledWith(1);
    expect(screen.queryByRole('link', { name: 'Lote listo' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Antiguo' })).toBeNull();
  });

  it('F1-NOT-03: los niveles son botones con aria-pressed, sin roles tab', () => {
    montar();
    expect(document.querySelector('[role="tablist"]')).toBeNull();
    const todas = screen.getByRole('button', { name: /^Todas/ });
    expect(todas.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Críticas/ }));
    expect(screen.getByRole('button', { name: /^Críticas/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Lote listo')).toBeNull();
  });

  it('F3: filtra por tipo y por fecha con la barra de filtros', () => {
    montar();
    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: 'DATAOPS' } });
    expect(screen.getByText('Lote listo')).toBeTruthy();
    expect(screen.queryByText('Mora alta')).toBeNull();
    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '7d' } });
    expect(screen.queryByText('Antiguo')).toBeNull();
    expect(screen.getByText('Mora alta')).toBeTruthy();
  });

  it('F1-NOT-05: vacío explicado con motivo y acción para quitar filtros', () => {
    montar();
    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: 'DATAOPS' } });
    fireEvent.click(screen.getByRole('button', { name: /^Críticas/ }));
    expect(screen.getByText('Ningún aviso coincide con los filtros')).toBeTruthy();
    expect(screen.getByText(/Hay 3 avisos en total/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ver todas las notificaciones' }));
    expect(screen.getByText('Mora alta')).toBeTruthy();
  });

  it('F1-NOT-06: selección por tarjeta y marcado en lote; las filtradas se marcan sin tocar el resto', () => {
    montar();
    expect(screen.getByRole('button', { name: 'Marcar seleccionadas como leídas' }).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Seleccionar «Mora alta»'));
    fireEvent.click(screen.getByLabelText('Seleccionar «Lote listo»'));
    fireEvent.click(screen.getByRole('button', { name: 'Marcar 2 como leídas' }));
    expect(markAsRead.mock.calls.map((c) => c[0]).sort()).toEqual([1, 2]);

    markAsRead.mockClear();
    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: 'DATAOPS' } });
    fireEvent.click(screen.getByRole('button', { name: 'Marcar las 1 filtradas como leídas' }));
    expect(markAsRead.mock.calls.map((c) => c[0])).toEqual([2]);
  });

  it('F1-NOT-06/07: sin enlace subrayado de 12 px ni categorías en mayúsculas ni hex literales', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const src = fs.readFileSync(path.resolve(__dirname, '../NotificationsPage.jsx'), 'utf8');
    const css = fs.readFileSync(path.resolve(__dirname, '../notificaciones.css'), 'utf8');
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(src).not.toContain("textTransform: 'uppercase'");
    expect(css).toMatch(/\.notif-accion[^}]*min-height: 32px/s);
  });

  it('F3: pagina a 20 avisos por página', () => {
    lista = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, title: `Aviso ${i + 1}`, message: 'x', severity: 'INFO', category: 'SISTEMA', is_read: true, created_at: haceDias(0) }));
    montar();
    expect(screen.getByText('Aviso 20')).toBeTruthy();
    expect(screen.queryByText('Aviso 21')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Página siguiente' }));
    expect(screen.getByText('Aviso 21')).toBeTruthy();
    expect(within(document.body).queryByText('Aviso 1')).toBeNull();
  });
});
