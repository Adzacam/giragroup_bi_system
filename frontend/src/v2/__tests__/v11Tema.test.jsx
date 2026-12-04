// @vitest-environment jsdom
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { ThemeProvider, useTheme } from '../../context/ThemeContext';

const CLASE_TRANSICION = 'gira-theme-transition';

function Sonda() {
  const { theme, toggleTheme } = useTheme();
  return <button type="button" onClick={toggleTheme}>{theme}</button>;
}

function mockMatchMedia(oscuroDelSistema) {
  window.matchMedia = vi.fn((query) => ({
    matches: query === '(prefers-color-scheme: dark)' ? oscuroDelSistema : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
}

function limpiarRaiz() {
  const raiz = document.documentElement;
  raiz.removeAttribute('data-theme');
  raiz.style.colorScheme = '';
  raiz.classList.remove(CLASE_TRANSICION);
}

beforeEach(() => {
  localStorage.clear();
  limpiarRaiz();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  limpiarRaiz();
});

describe('V1.1-A8 tema claro/oscuro', () => {
  it('una preferencia guardada manda sobre el sistema', () => {
    localStorage.setItem('gira_theme', 'dark');
    mockMatchMedia(false);

    render(<ThemeProvider><Sonda /></ThemeProvider>);

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByRole('button').textContent).toBe('dark');
  });

  it('sin preferencia guardada usa prefers-color-scheme del sistema', () => {
    mockMatchMedia(true);
    const { unmount } = render(<ThemeProvider><Sonda /></ThemeProvider>);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    unmount();

    limpiarRaiz();
    mockMatchMedia(false);
    render(<ThemeProvider><Sonda /></ThemeProvider>);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('no escribe preferencia al cargar; solo cuando el usuario elige', () => {
    mockMatchMedia(true);
    render(<ThemeProvider><Sonda /></ThemeProvider>);
    expect(localStorage.getItem('gira_theme')).toBeNull();

    fireEvent.click(screen.getByRole('button'));
    expect(localStorage.getItem('gira_theme')).toBe('light');
  });

  it('color-scheme de <html> se actualiza al alternar', () => {
    localStorage.setItem('gira_theme', 'light');
    mockMatchMedia(false);
    render(<ThemeProvider><Sonda /></ThemeProvider>);
    expect(document.documentElement.style.colorScheme).toBe('light');

    fireEvent.click(screen.getByRole('button'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('la clase de transición no está en la carga inicial y sí tras alternar, quitándose al terminar', () => {
    vi.useFakeTimers();
    mockMatchMedia(false);
    render(<ThemeProvider><Sonda /></ThemeProvider>);
    expect(document.documentElement.classList.contains(CLASE_TRANSICION)).toBe(false);

    fireEvent.click(screen.getByRole('button'));
    expect(document.documentElement.classList.contains(CLASE_TRANSICION)).toBe(true);

    act(() => { vi.advanceTimersByTime(300); });
    expect(document.documentElement.classList.contains(CLASE_TRANSICION)).toBe(false);
  });

  it('el script inline de index.html aplica la preferencia antes de React', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../../../index.html'), 'utf8');
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

    localStorage.setItem('gira_theme', 'dark');
    mockMatchMedia(false);
    new Function(script)();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');

    limpiarRaiz();
    localStorage.clear();
    mockMatchMedia(true);
    new Function(script)();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
