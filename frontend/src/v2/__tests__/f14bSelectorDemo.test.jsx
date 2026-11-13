import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DemoAccountsSelector from '../../modules/auth/components/DemoAccountsSelector';
import { DEMO_ACCOUNTS } from '../../constants/systemConstants';

// F14B S3: el selector de cuentas demo no autocompleta la contraseña ni muestra correos completos.
describe('F14B S3 · selector de cuentas demo', () => {
  it('muestra los 5 roles con el correo enmascarado y sin correos completos', () => {
    const html = renderToStaticMarkup(
      <DemoAccountsSelector currentEmail="" onSelectAccount={() => {}} defaultOpen />
    );
    expect(DEMO_ACCOUNTS.length).toBe(5);
    DEMO_ACCOUNTS.forEach((a) => {
      expect(html).toContain(a.label.replace(/&/g, '&amp;'));
      expect(html).not.toContain(a.email);
      expect(html).toContain(`${a.email.split('@')[0].slice(0, 2)}***@${a.email.split('@')[1]}`);
    });
  });

  it('al elegir una cuenta solo entrega el correo: no hay segundo argumento con clave', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../modules/auth/components/DemoAccountsSelector.jsx'), 'utf8');
    expect(src).toContain('onSelectAccount(account.email)');
    expect(src).not.toMatch(/onSelectAccount\(\s*account\.email\s*,/);
    const login = fs.readFileSync(path.resolve(__dirname, '../../modules/auth/LoginPage.jsx'), 'utf8');
    expect(login).toMatch(/handleSelectAccount = \(selectedEmail\) =>/);
    expect(login).not.toContain('selectedPassword');
  });
});
