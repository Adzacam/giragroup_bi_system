// @vitest-environment jsdom
// V1.1-F1 Ajustes: sin ajustes huérfanos, estado de botones expuesto, zona de riesgo y diagnóstico rotulado como de diseño.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';

const setTheme = vi.fn();
const toggleCanvas = vi.fn();
vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', toggleTheme: vi.fn(), setTheme, canvasEnabled: false, toggleCanvas }),
}));
vi.mock('../../../context/NotificationContext', () => ({ useNotifications: () => ({ refreshNotifications: vi.fn() }) }));
vi.mock('../../../api/dataopsApi', () => ({ dataopsApi: { purgeStagingCache: vi.fn() } }));
vi.mock('../../../services/sileoToast', () => ({ sileoToast: { success: vi.fn(), info: vi.fn(), error: vi.fn() }, confirmar: vi.fn(async () => false) }));
vi.mock('../../../hooks/useKineticScroll', () => ({ default: () => {} }));
vi.mock('../../../hooks/useSonidoPreferencias', () => ({
  default: () => ({ silenciado: false, volumen: 0.5, alternarSilencio: vi.fn(), cambiarVolumen: vi.fn(), probar: vi.fn() }),
}));

import AjustesSistema from '../AjustesSistema';

afterEach(cleanup);
const SRC = path.resolve(__dirname, '..', 'AjustesSistema.jsx');

describe('V1.1-F1 Ajustes del sistema', () => {
  it('AJU-01: ya no ofrece ajustes sin efecto (severidad de campanilla ni frecuencia de actualización)', () => {
    render(<AjustesSistema />);
    expect(screen.queryByText(/Filtro de Severidad/i)).toBeNull();
    expect(screen.queryByText(/Frecuencia de Actualización/i)).toBeNull();
    const src = fs.readFileSync(SRC, 'utf-8');
    expect(src).not.toContain('gira_notify_level');
    expect(src).not.toContain('autoRefresh');
    const tema = fs.readFileSync(path.resolve(__dirname, '../../../context/ThemeContext.jsx'), 'utf-8');
    expect(tema).not.toContain('gira_auto_refresh');
  });

  it('AJU-04: tema y fondo animado exponen su estado con aria-pressed', () => {
    render(<AjustesSistema />);
    expect(screen.getByRole('button', { name: /Modo claro/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /Modo oscuro/ }).getAttribute('aria-pressed')).toBe('false');
    const fondo = screen.getByRole('button', { name: /Activar fondo/ });
    expect(fondo.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(fondo);
    expect(toggleCanvas).toHaveBeenCalled();
  });

  it('AJU-06: restablecer todo vive en una zona de riesgo que nombra lo que se pierde', () => {
    render(<AjustesSistema />);
    const zona = screen.getByRole('region', { name: 'Zona de riesgo' });
    expect(zona.textContent).toMatch(/preferencias/);
    expect(zona.textContent).toMatch(/lotes en preparación/);
    expect(zona.textContent).toMatch(/cierra tu sesión/);
    expect(zona.querySelector('button').textContent).toMatch(/Restablecer todo y cerrar sesión/);
  });

  it('AJU-02: el diagnóstico dice que son datos de diseño, no lecturas en vivo', () => {
    render(<AjustesSistema />);
    expect(screen.getByText(/no son lecturas en vivo/)).toBeTruthy();
    expect(screen.queryByText(/Aceleración CUDA/)).toBeNull();
    expect(screen.queryByText(/BETO v2\.4/)).toBeNull();
  });

  it('AJU-03: el cuadro de almacenamiento usa tokens, no un fondo claro literal', () => {
    const src = fs.readFileSync(SRC, 'utf-8');
    expect(src).not.toContain('rgba(242, 242, 243');
    expect(src).not.toMatch(/#[0-9a-fA-F]{6}\b/);
  });
});
