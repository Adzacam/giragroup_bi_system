// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import useFiltrosUrl from '../../hooks/useFiltrosUrl';
import Migas from '../../components/navegacion/Migas';
import PaletaComandos from '../../components/navegacion/PaletaComandos';
import { seccionesParaRol } from '../navigation/rutasMenu';
import { prefetchOnIntent, _reiniciarPrefetchIntencion } from '../navigation/routeDataPrefetcherV2';

afterEach(() => { cleanup(); vi.useRealTimers(); _reiniciarPrefetchIntencion(); });

const DEFAULTS = { gestion: '2026', escuela: '' };
let ultimaUbicacion;
let ultimoNavigate;
function Sonda() {
  const loc = useLocation();
  ultimaUbicacion = loc;
  ultimoNavigate = useNavigate();
  return null;
}
function Filtros() {
  const { filtros, setFiltro } = useFiltrosUrl(DEFAULTS);
  return (
    <div>
      <span data-testid="g">{filtros.gestion}</span>
      <span data-testid="e">{filtros.escuela || '-'}</span>
      <button onClick={() => setFiltro('gestion', '2025')}>g25</button>
      <button onClick={() => setFiltro('gestion', '2026')}>g26</button>
      <button onClick={() => setFiltro('escuela', 'ING')}>ing</button>
    </div>
  );
}
const montarFiltros = (url) =>
  render(<MemoryRouter initialEntries={[url]}><Sonda /><Filtros /></MemoryRouter>);

describe('useFiltrosUrl', () => {
  it('lee la URL y usa defaults si falta', () => {
    montarFiltros('/cmi?escuela=ECO');
    expect(screen.getByTestId('g').textContent).toBe('2026');
    expect(screen.getByTestId('e').textContent).toBe('ECO');
  });

  it('escribe en la URL, omite defaults y conserva otros parámetros', () => {
    montarFiltros('/cmi?otro=1');
    fireEvent.click(screen.getByText('g25'));
    expect(ultimaUbicacion.search).toContain('gestion=2025');
    expect(ultimaUbicacion.search).toContain('otro=1');
    fireEvent.click(screen.getByText('g26'));
    expect(ultimaUbicacion.search).not.toContain('gestion');
  });

  it('usa replace: el historial no crece', () => {
    montarFiltros('/cmi');
    fireEvent.click(screen.getByText('g25'));
    fireEvent.click(screen.getByText('ing'));
    act(() => { ultimoNavigate(-1); });
    // con replace no hay entrada previa: se sigue en /cmi (MemoryRouter no sale del índice 0)
    expect(ultimaUbicacion.pathname).toBe('/cmi');
  });

  it('recargar (re-montar con la misma URL) conserva los filtros', () => {
    montarFiltros('/cmi');
    fireEvent.click(screen.getByText('g25'));
    const url = `${ultimaUbicacion.pathname}${ultimaUbicacion.search}`;
    cleanup();
    montarFiltros(url);
    expect(screen.getByTestId('g').textContent).toBe('2025');
  });
});

describe('Migas', () => {
  it('marca la página actual con aria-current y nombra la ruta', () => {
    render(<MemoryRouter initialEntries={['/financiero/cartera']}><Migas /></MemoryRouter>);
    const nav = screen.getByRole('navigation', { name: 'Migas de pan' });
    expect(nav).toBeTruthy();
    const actual = nav.querySelector('[aria-current="page"]');
    expect(actual.textContent).toBe('Cartera y Mora');
    expect(screen.getByText('Área Financiera')).toBeTruthy();
  });
});

function Paleta({ role = 'ADMIN' }) {
  const [destino, setDestino] = React.useState('');
  return (
    <div>
      <button>previo</button>
      <PaletaComandos secciones={seccionesParaRol(role)} onNavegar={setDestino} />
      <span data-testid="d">{destino}</span>
    </div>
  );
}

describe('PaletaComandos', () => {
  it('Ctrl+K abre, filtra sin acentos, Enter navega', () => {
    render(<Paleta />);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'proyeccion' } });
    const opciones = screen.getAllByRole('option');
    expect(opciones.length).toBe(2);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.getByTestId('d').textContent).toBe('/financiero/proyeccion');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Esc cierra y devuelve el foco', () => {
    render(<Paleta />);
    const previo = screen.getByText('previo');
    previo.focus();
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(previo);
  });

  it('no lista rutas que el rol no ve', () => {
    render(<Paleta role="ANALISTA_FINANCIERO" />);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    const textos = screen.getAllByRole('option').map((o) => o.textContent).join('|');
    expect(textos).toContain('Cartera');
    expect(textos).not.toContain('Gestión de Usuarios');
    expect(textos).not.toContain('Desempeño Docente');
    expect(seccionesParaRol('ANALISTA_FINANCIERO').map((s) => s.path)).not.toContain('/admin/usuarios');
  });
});

describe('prefetchOnIntent', () => {
  it('hover + foco seguidos disparan una sola precarga', () => {
    vi.useFakeTimers();
    const ejecutar = vi.fn();
    prefetchOnIntent('/financiero/cartera', 'ADMIN', { ejecutar });
    prefetchOnIntent('/financiero/cartera', 'ADMIN', { ejecutar });
    expect(ejecutar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(120);
    expect(ejecutar).toHaveBeenCalledTimes(1);
    prefetchOnIntent('/financiero/cartera', 'ADMIN', { ejecutar });
    vi.advanceTimersByTime(300);
    expect(ejecutar).toHaveBeenCalledTimes(1);
  });
});
