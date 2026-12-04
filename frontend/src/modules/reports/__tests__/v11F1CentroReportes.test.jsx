// @vitest-environment jsdom
// V1.1-F1 Centro de reportes: etiquetas asociadas, elección única con radios, alcance visible, bitácora legible y sin avisos de clave repetida.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ user: { username: 'a' }, role: 'ADMIN' }) }));
vi.mock('../../../v2/transitions/useParentChildTransitionV2', () => ({
  useParentChildTransitionV2: () => ({ triggerParentChild: (_el, fn) => fn() }),
}));
vi.mock('../../../services/sileoToast', () => ({ sileoToast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../api/catalogApi', () => ({
  catalogApi: {
    getInstitutionalSummary: vi.fn(async () => ({ programas: [{ nombre: 'CURSO REPETIDO' }, { nombre: 'CURSO REPETIDO' }, { nombre: 'OTRO' }] })),
  },
}));
vi.mock('../../../api/reportesApi', () => ({
  reportesApi: {
    getHistorial: vi.fn(async () => ({
      historial: [
        { id: 1, fecha: '2026-11-01T10:00:00', tipo: 'kpis', formato: 'xlsx', usuario: 'admin', rol: 'ADMIN', filas: 12, tiempo_ms: 340 },
      ],
    })),
    exportarReporte: vi.fn(async () => ({ filename: 'x.xlsx' })),
  },
}));

import CentroReportes from '../CentroReportes';

afterEach(cleanup);

const SRC = path.resolve(__dirname, '..', 'CentroReportes.jsx');

describe('V1.1-F1 Centro de reportes', () => {
  it('REP-01: los campos de gestión y programa tienen nombre accesible por etiqueta', async () => {
    render(<CentroReportes />);
    expect(await screen.findByLabelText('Gestión o periodo')).toBeTruthy();
    expect(screen.getByLabelText('Programa académico')).toBeTruthy();
  });

  it('REP-02: tipo y formato son grupos de radios con un solo valor marcado', async () => {
    render(<CentroReportes />);
    await screen.findByLabelText('Gestión o periodo');
    const tipos = screen.getAllByRole('radio').filter((r) => r.name.endsWith('-tipo'));
    const formatos = screen.getAllByRole('radio').filter((r) => r.name.endsWith('-formato'));
    expect(tipos).toHaveLength(3);
    expect(formatos).toHaveLength(2);
    expect(tipos.filter((r) => r.checked)).toHaveLength(1);
    fireEvent.click(tipos[1]);
    expect(tipos[1].checked).toBe(true);
    expect(tipos[0].checked).toBe(false);
    expect(SRC_TEXT()).not.toContain('role="button"');
  });

  it('REP-07: muestra el alcance elegido antes de descargar', async () => {
    render(<CentroReportes />);
    await screen.findByLabelText('Gestión o periodo');
    fireEvent.change(screen.getByLabelText('Gestión o periodo'), { target: { value: '2025' } });
    expect(screen.getByText(/gestión 2025/)).toBeTruthy();
    expect(screen.getByText(/todos los programas/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Descargar reporte \(xlsx\)/ })).toBeTruthy();
  });

  it('REP-03 y REP-06: la bitácora usa el nombre del reporte, no el código, y es una tabla densa', async () => {
    render(<CentroReportes />);
    await waitFor(() => expect(screen.getByRole('table', { name: 'bitácora de exportaciones' })).toBeTruthy());
    expect(screen.getAllByText('Cuadro de mando integral').length).toBeGreaterThan(0);
    expect(screen.queryByText('KPIS')).toBeNull();
    expect(screen.queryByText('XLSX')).toBeNull();
    expect(screen.queryByText('EXITOSO')).toBeNull();
  });

  it('REP-05: el datalist de programas no repite claves', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<CentroReportes />);
    await waitFor(() => expect(document.querySelectorAll('datalist option').length).toBe(2));
    expect(err.mock.calls.filter((c) => String(c[0]).includes('same key'))).toHaveLength(0);
    err.mockRestore();
  });

  it('REP-04: sin hex literales ni mayúsculas forzadas', () => {
    const src = SRC_TEXT();
    expect(src).not.toMatch(/#[0-9A-Fa-f]{6}\b/);
    expect(src).not.toMatch(/toUpperCase\(\)/);
    expect(src).not.toMatch(/GOBERNANZA|ACCESO POR ROL|ESTRATÉGICO/);
  });
});

function SRC_TEXT() { return fs.readFileSync(SRC, 'utf-8'); }
