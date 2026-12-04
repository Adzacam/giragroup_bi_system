// @vitest-environment jsdom
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const loginStep1 = vi.fn();
vi.mock('../../../api/authApi', () => ({ authApi: { loginStep1: (...a) => loginStep1(...a), verifyOTP: vi.fn(), resendOTP: vi.fn() } }));
vi.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ login: vi.fn() }) }));
vi.mock('../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));
vi.mock('../../../v2/context/FuenteContext', () => ({ useFuente: () => ({ fontPreset: 'default' }) }));
vi.mock('../../../services/sileoToast', () => ({ sileoToast: { error: vi.fn(), icon: vi.fn(), info: vi.fn() } }));

import LoginPage from '../LoginPage';
import OtpInputForm from '../components/OtpInputForm';

const leer = (rel) => fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
afterEach(() => { cleanup(); loginStep1.mockReset(); });

describe('F1-LOG', () => {
  it('LOG-02/05/07: recordar equipo desmarcado y explicado; botón activo; foco inicial en el correo', () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    const recordar = screen.getByLabelText('Recordar este equipo');
    expect(recordar.checked).toBe(false);
    expect(screen.getByText(/No pedirá el código de verificación durante 30 días/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Iniciar sesión/ }).disabled).toBe(false);
    expect(document.activeElement).toBe(document.getElementById('login-email'));
  });

  it('LOG-05: enviar vacío muestra mensajes por campo, sin llamar a la API', () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /Iniciar sesión/ }));
    expect(screen.getByText('Escriba su correo institucional.')).toBeTruthy();
    expect(document.getElementById('login-email').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(document.getElementById('login-email'), { target: { value: 'a@b.co' } });
    fireEvent.click(screen.getByRole('button', { name: /Iniciar sesión/ }));
    expect(screen.getByText('Escriba su contraseña.')).toBeTruthy();
    expect(loginStep1).not.toHaveBeenCalled();
  });

  it('LOG-01: el error de credenciales se anuncia con role=alert', async () => {
    loginStep1.mockRejectedValue({ response: { status: 401 } });
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    fireEvent.change(document.getElementById('login-email'), { target: { value: 'a@b.co' } });
    fireEvent.change(document.getElementById('login-password'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: /Iniciar sesión/ }));
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toContain('Credenciales incorrectas');
  });

  it('LOG-03: el primer dígito del código declara one-time-code', () => {
    render(<OtpInputForm email="a@b.co" otp={['', '', '', '', '', '']} onOtpChange={() => {}} onOtpKeyDown={() => {}}
      onOtpPaste={() => {}} otpRefs={{ current: [] }} onSubmit={() => {}} onBack={() => {}} otpTimeLeft={100}
      resendCooldown={0} onResend={() => {}} isLoading={false} formatTime={String} />);
    expect(screen.getByLabelText('Dígito OTP 1').getAttribute('autocomplete')).toBe('one-time-code');
    expect(screen.getByLabelText('Recordar este equipo por 30 días').checked).toBe(false);
  });

  it('LOG-04/06/08: sin versión escrita, sin gris claro de apoyo, sin hex ni mayúsculas en modules/auth', () => {
    const login = leer('../LoginPage.jsx');
    expect(login).not.toContain('v1.0.4');
    expect(login).not.toContain('Docker Cloud');
    expect(login).not.toContain('--color-ash-gray');
    for (const f of ['../LoginPage.jsx', '../components/LoginHeroPane.jsx', '../components/OtpInputForm.jsx',
      '../components/DemoAccountsSelector.jsx', '../components/ForgotPasswordModal.jsx']) {
      const src = leer(f);
      expect(src, f).not.toMatch(/#[0-9a-fA-F]{6}\b/);
      expect(src, f).not.toContain("textTransform: 'uppercase'");
    }
    expect(leer('../../../styles/v2-login.css')).toMatch(/\.login-brand span\[style\*="gira-gold"\]/);
  });

  it('LOG-07: el foco de los campos tiene contorno propio en el CSS del login', () => {
    expect(leer('../../../styles/v2-login.css')).toMatch(/\.form-input:focus-visible[\s\S]*outline: 2px solid/);
  });
});
