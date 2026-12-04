import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';

import { FuenteProvider, useFuente } from '../context/FuenteContext';
import { AuthProvider } from '../../context/AuthContext';
import { NotificationProvider } from '../../context/NotificationContext';
import TareasSegundoPlano from '../../components/shared/TareasSegundoPlano';
import { dataopsApi } from '../../api/dataopsApi';

describe('V2 como vista principal y prevención de 401 en login', () => {
  beforeEach(() => {
    const store = {};
    globalThis.localStorage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
      clear: () => {},
    };
  });

  it('FuenteProvider expone la fuente por defecto y no conserva el modo v1 (F4)', () => {
    let captured = null;
    function Probe() {
      captured = useFuente();
      return null;
    }
    renderToStaticMarkup(
      <FuenteProvider>
        <Probe />
      </FuenteProvider>
    );
    expect(captured?.fontPreset).toBe('augen');
    expect(captured).not.toHaveProperty('uiVersion');
  });

  it('TareasSegundoPlano no dispara getTareasActivas sin sesión o en rutas de login', () => {
    const spy = vi.spyOn(dataopsApi, 'getTareasActivas').mockResolvedValue([]);
    renderToStaticMarkup(
      <MemoryRouter initialEntries={['/v2/login']}>
        <AuthProvider>
          <NotificationProvider>
            <TareasSegundoPlano role="ADMIN" />
          </NotificationProvider>
        </AuthProvider>
      </MemoryRouter>
    );
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('App.jsx, LoginPage.jsx y client.js dirigen a rutas raíz oficiales /* por defecto', () => {
    const appSrc = fs.readFileSync(path.resolve(__dirname, '../../App.jsx'), 'utf8');
    expect(appSrc).toContain("V2_ROLE_REDIRECTS[role] || '/dashboard'");
    expect(appSrc).toContain('<Navigate to="/login" replace />');

    const loginSrc = fs.readFileSync(path.resolve(__dirname, '../../modules/auth/LoginPage.jsx'), 'utf8');
    expect(loginSrc).toContain("V2_ROLE_REDIRECTS[userData?.role] || '/dashboard'");

    const clientSrc = fs.readFileSync(path.resolve(__dirname, '../../api/client.js'), 'utf8');
    expect(clientSrc).toContain("window.location.pathname === '/login'");
    expect(clientSrc).toContain("window.location.href = '/login'");
  });
});
