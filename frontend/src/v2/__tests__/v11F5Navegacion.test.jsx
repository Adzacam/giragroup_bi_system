// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

let rolActual = 'ADMIN';
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ role: rolActual, logout: vi.fn() }),
}));
vi.mock('../components/GiraAnimatedLogoButton', () => ({
  default: ({ onClick, ariaLabel }) => <button type="button" aria-label={ariaLabel} onClick={onClick}>logo</button>,
}));

import SidebarV2 from '../layout/SidebarV2';
import MobileBottomNavV2 from '../layout/MobileBottomNavV2';
import { construirMigas } from '../../components/navegacion/Migas';
import {
  itemsBarraMovil, seccionesParaRol, NOMBRES_RUTA, AJUSTES_CLUSTER, ETIQUETA_CORTA,
} from '../navigation/rutasMenu';
import fs from 'node:fs';
import path from 'node:path';

afterEach(() => { cleanup(); rolActual = 'ADMIN'; });

const montarMenu = ({ isOpen = true, esMovil = true, onClose = vi.fn() } = {}) => {
  const utils = render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <button data-testid="previo">previo</button>
      <SidebarV2 isOpen={isOpen} esMovil={esMovil} onClose={onClose} navigateV2={vi.fn()} />
    </MemoryRouter>,
  );
  return { ...utils, onClose };
};

describe('F1-NAV-03: menú móvil como diálogo modal', () => {
  it('en móvil abierto es role=dialog aria-modal y enfoca el primer enlace', () => {
    montarMenu();
    const dlg = screen.getByRole('dialog', { name: 'Menú principal' });
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement.textContent).toContain('Cuadro de Mando Integral');
    expect(dlg.contains(document.activeElement)).toBe(true);
  });

  it('Escape cierra el menú', () => {
    const { onClose } = montarMenu();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('el foco queda atrapado: Tab desde el último vuelve al primero y Shift+Tab al revés', () => {
    montarMenu();
    const dlg = screen.getByRole('dialog');
    const lista = [...dlg.querySelectorAll('a[href], button:not([disabled])')];
    const primero = lista[0];
    const ultimo = lista[lista.length - 1];
    ultimo.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(primero);
    primero.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(ultimo);
  });

  it('en escritorio no es modal (sin role dialog) ni roba el foco', () => {
    montarMenu({ esMovil: false });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('cerrado no expone el diálogo', () => {
    montarMenu({ isOpen: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('F1-NAV-01/04/05/06: barra inferior móvil', () => {
  const montarBarra = (props = {}) => render(
    <MemoryRouter initialEntries={['/financiero/metas']}>
      <MobileBottomNavV2 navigateV2={vi.fn()} onOpenMenu={vi.fn()} {...props} />
    </MemoryRouter>,
  );

  it('tiene nav con nombre, enlaces reales y quinto ítem «Más» que abre el menú', () => {
    rolActual = 'ANALISTA_FINANCIERO';
    const onOpenMenu = vi.fn();
    montarBarra({ onOpenMenu });
    const nav = screen.getByRole('navigation', { name: 'Principal móvil' });
    const enlaces = nav.querySelectorAll('a[href]');
    expect(enlaces.length).toBe(4);
    expect(nav.querySelectorAll('button').length).toBe(1);
    const mas = screen.getByRole('button', { name: /Más/ });
    expect(mas.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(mas);
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(nav.querySelector('[aria-current="page"]').getAttribute('href')).toBe('/financiero/metas');
  });

  it('un clic normal navega sin recargar; el clic con Ctrl deja actuar al navegador', () => {
    rolActual = 'ANALISTA_FINANCIERO';
    const navigateV2 = vi.fn();
    montarBarra({ navigateV2 });
    const cartera = screen.getByRole('link', { name: 'Cartera' });
    fireEvent.click(cartera);
    expect(navigateV2).toHaveBeenCalledWith('/financiero/cartera', expect.anything());
    navigateV2.mockClear();
    fireEvent.click(cartera, { ctrlKey: true });
    expect(navigateV2).not.toHaveBeenCalled();
  });

  it.each(['ADMIN', 'AUDITOR_CALIDAD', 'DIRECTOR_ACADEMICO', 'ANALISTA_FINANCIERO', 'ANALISTA_MARKETING'])(
    '%s: 4 rutas + «Más», todas visibles para el rol y con nombre de rutasMenu',
    (rol) => {
      const items = itemsBarraMovil(rol);
      expect(items.length).toBe(4);
      const visibles = new Set(seccionesParaRol(rol).map((s) => s.path));
      for (const it of items) {
        expect(visibles.has(it.path)).toBe(true);
        expect(NOMBRES_RUTA[it.path]).toBeTruthy();
        expect(it.nombre).toBe(NOMBRES_RUTA[it.path]);
        expect(it.label.length).toBeGreaterThan(0);
        expect(it.label).not.toMatch(/KPI-?\d/i);
      }
    },
  );

  it('las etiquetas cortas solo existen para rutas del menú', () => {
    for (const p of Object.keys(ETIQUETA_CORTA)) expect(NOMBRES_RUTA[p]).toBeTruthy();
  });
});

describe('Estilos F5 (v2-layout.css)', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../styles/v2-layout.css'), 'utf8');
  it('ítems táctiles de la barra y del menú de al menos 44 px y etiqueta de 11 px o más', () => {
    expect(css).toMatch(/\.v2-mobile-pill-item \{[^}]*min-height: 44px/);
    expect(css).toMatch(/\.v2-sidebar-link,\s*\.v2-sidebar-group-btn \{\s*min-height: 44px/);
    expect(css).not.toMatch(/\.v2-mobile-pill-item \{[^}]*font-size: 10px/);
  });
  it('define el enlace de salto visible solo con foco', () => {
    expect(css).toContain('.v2-skip-link');
    expect(css).toMatch(/\.v2-skip-link:focus/);
  });
});

describe('F1-NAV-02: saltar al contenido', () => {
  it('MainLayoutV2 pone el enlace primero y apunta a #v2-main-content', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../layout/MainLayoutV2.jsx'), 'utf8');
    const iSalto = src.indexOf('v2-skip-link');
    expect(iSalto).toBeGreaterThan(-1);
    expect(iSalto).toBeLessThan(src.indexOf('<SidebarV2'));
    expect(src).toContain('href="#v2-main-content"');
    expect(src).toContain('id="v2-main-content"');
    expect(src).toContain('Saltar al contenido');
  });
});

describe('F1-NAV-07: grupo Administración', () => {
  it('las migas de Usuarios, Auditoría y Catálogos dicen Administración', () => {
    for (const ruta of ['/admin/usuarios', '/admin/auditoria', '/admin/catalogos']) {
      const migas = construirMigas(ruta).map((m) => m.nombre);
      expect(migas[1]).toBe('Administración');
      expect(migas).not.toContain('Ajustes');
    }
  });
  it('el grupo del menú se rotula Administración y las rutas no cambian', () => {
    expect(AJUSTES_CLUSTER.label).toBe('Administración');
    expect(AJUSTES_CLUSTER.items.map((i) => i.path)).toEqual([
      '/admin/usuarios', '/admin/catalogos', '/admin/auditoria', '/ajustes',
    ]);
  });
});
