// @vitest-environment jsdom
// V1.1-F1 Administración: usuarios, auditoría (diálogo accesible, pestañas, alcance) y catálogos maestros.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '../../..');
const leer = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf-8');

vi.mock('../../../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'admin' }, role: 'ADMIN', isAuthenticated: true }),
}));
vi.mock('../../../hooks/useKineticScroll', () => ({ default: () => {} }));
vi.mock('../../../v2/transitions/useParentChildTransitionV2', () => ({
  useParentChildTransitionV2: () => ({ triggerParentChild: (_el, fn) => fn() }),
}));
vi.mock('../../../services/sileoToast', () => ({
  sileoToast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), icon: vi.fn() },
  confirmar: vi.fn(async () => false),
}));
vi.mock('../../../api/usersApi', () => ({
  usersApi: {
    getUsers: vi.fn(async () => ([
      { id: 1, username: 'admin', email: '••••@giragroup.bo', role: 'ADMIN', is_active: true },
      { id: 2, username: 'marta', email: '••••@giragroup.bo', role: 'ANALISTA_FINANCIERO', is_active: true },
    ])),
    createUser: vi.fn(), deleteUser: vi.fn(),
  },
  revelarCorreoUsuario: vi.fn(),
}));
vi.mock('../../../hooks/useRevealUsuario', () => ({ default: () => ({}) }));
vi.mock('../../../hooks/useRevealEstudiante', () => ({ default: () => ({}) }));
vi.mock('../../dataops/hooks/useRevealCi', () => ({ useRevealCampo: () => ({}) }));
vi.mock('../../../components/shared/CampoCensurado', () => ({
  default: ({ mascara }) => <span>{mascara}</span>,
  BotonOcultarTodo: () => null,
}));
vi.mock('../../../components/profile/ProfileModal', () => ({ default: () => null }));
vi.mock('../../../api/auditApi', () => ({
  auditApi: {
    getHealth: vi.fn(async () => ({ healthy: true, latencyMs: 5, checkedAt: '10:00:00' })),
    getLogs: vi.fn(async () => ({
      status: 'success',
      kpis: { total_eventos: 700, eventos_seguridad: 3, ingestas_dataops: 4, alertas_criticas: 1 },
      data: [
        { id: 1, timestamp: '2026-11-01 10:00', modulo: 'Seguridad & 2FA', usuario_rol: 'Usuario Autenticado', accion: 'Inicio de sesión', ip_canal: '10.0.0.1', severidad: 'INFO', detalles: 'ok' },
      ],
    })),
    triggerManualPipeline: vi.fn(),
  },
}));
vi.mock('../../../api/kpiApi', () => ({ kpiApi: { getAlertas: vi.fn(async () => ({ data: [] })) } }));
vi.mock('../../../api/academicApi', () => ({ academicApi: { getRiesgoCruzado: vi.fn(async () => ({ data: [] })) } }));
vi.mock('../../dataops/MasterDataView', () => ({ default: () => <p>pantalla maestra</p> }));
vi.mock('../../../api/catalogApi', () => ({
  catalogApi: { getFinancialConcepts: vi.fn(async () => ([{ id_concepto: 1, codigo_canonico: 'C1', nombre_canonico: 'Cuota', tipo_movimiento: 'Ingreso', categoria_contable: 'Matrícula' }])) },
}));

import GestionUsuarios from '../GestionUsuarios';
import AuditoriaSistema from '../AuditoriaSistema';
import CatalogosMaestros from '../CatalogosMaestros';
import ModalPipeline from '../auditoria/ModalPipeline';

afterEach(cleanup);

describe('V1.1-F1 Gestión de usuarios', () => {
  it('USU-01: «Perfil» deja de estar en cada fila; solo la cuenta propia ofrece «Mi perfil»', async () => {
    render(<GestionUsuarios />);
    await screen.findByText('marta');
    expect(screen.getAllByRole('button', { name: /Mi perfil/ })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Perfil$/ })).toBeNull();
  });

  it('USU-04: cada eliminación nombra al usuario en su etiqueta accesible', async () => {
    render(<GestionUsuarios />);
    await screen.findByText('marta');
    expect(screen.getByRole('button', { name: 'Eliminar usuario marta' })).toBeTruthy();
  });

  it('USU-02: las celdas llevan data-label para mostrarse como tarjetas en pantallas angostas', async () => {
    const { container } = render(<GestionUsuarios />);
    await screen.findByText('marta');
    const etiquetas = [...container.querySelectorAll('tbody tr:first-child td')].map((td) => td.getAttribute('data-label'));
    expect(etiquetas).toEqual(['ID', 'Usuario', 'Correo', 'Rol', 'Estado', 'Acciones']);
    expect(leer('modules/admin/GestionUsuarios.css')).toMatch(/max-width: 640px/);
  });

  it('USU-03 y USU-05: sin hex literales ni bloques fijos de error y éxito', () => {
    const src = leer('modules/admin/GestionUsuarios.jsx');
    expect(src).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    expect(src).not.toContain('setErrorMsg');
    expect(src).not.toContain('setSuccessMsg');
  });
});

describe('V1.1-F1 Auditoría del sistema', () => {
  it('AUD-06: las secciones son pestañas reales con tabpanel', async () => {
    render(<AuditoriaSistema />);
    const tablist = await screen.findByRole('tablist', { name: 'Secciones de auditoría' });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel')).toBeTruthy();
  });

  it('AUD-03: rotula el alcance de la bitácora (últimos N de total)', async () => {
    render(<AuditoriaSistema />);
    expect(await screen.findByText(/últimos 1 de 700 en total/)).toBeTruthy();
  });

  it('AUD-04: declara que el registro no guarda el nombre cuando todo es «Usuario Autenticado»', async () => {
    render(<AuditoriaSistema />);
    expect(await screen.findByText(/no guarda el nombre de la persona/)).toBeTruthy();
  });

  it('AUD-05: el buscador tiene nombre accesible', async () => {
    render(<AuditoriaSistema />);
    expect(await screen.findByLabelText('Buscar por usuario, IP o acción')).toBeTruthy();
  });

  it('AUD-02: la cabecera solo conserva Refrescar y Exportar; el pipeline queda en una acción aparte', async () => {
    render(<AuditoriaSistema />);
    await screen.findByRole('tablist');
    expect(screen.getByRole('button', { name: 'Refrescar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Exportar auditoría/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Ejecutar pipeline bajo demanda/ })).toBeTruthy();
    expect(screen.queryByText('Ejecutar Pipeline Bajo Demanda')).toBeNull();
  });

  it('AUD-01: el diálogo del pipeline tiene role=dialog, foco inicial, Escape, retorno del foco y pide confirmación', async () => {
    const onCerrar = vi.fn();
    const abrir = document.createElement('button');
    document.body.appendChild(abrir);
    abrir.focus();
    const { rerender } = render(<ModalPipeline abierto onCerrar={onCerrar} />);
    const dialogo = screen.getByRole('dialog', { name: 'Ejecutar pipeline bajo demanda' });
    expect(dialogo.getAttribute('aria-modal')).toBe('true');
    await waitFor(() => expect(dialogo.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCerrar).toHaveBeenCalled();
    // Sin datos no avanza a la confirmación.
    fireEvent.submit(dialogo.querySelector('form'));
    expect(screen.queryByText(/Confirma la ejecución/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/documento existente/), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Revisar y ejecutar' }));
    expect(screen.getByText(/Confirma la ejecución/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirmar y ejecutar' })).toBeTruthy();
    rerender(<ModalPipeline abierto={false} onCerrar={onCerrar} />);
    expect(document.activeElement).toBe(abrir);
    abrir.remove();
  });

  it('F14B-S5 se conserva: nombre y código siguen pasando por CampoCensurado', () => {
    const src = leer('modules/admin/AuditoriaSistema.jsx');
    expect(src).toContain('campo="codigo_estudiante" origen="estudiante"');
    expect(src).toContain('BotonOcultarTodo');
    expect(src).not.toMatch(/#[0-9a-fA-F]{6}\b/);
  });
});

describe('V1.1-F1 Catálogos maestros', () => {
  const montar = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={qc}><CatalogosMaestros /></QueryClientProvider>);
  };

  it('CAT-01 y CAT-02: título único «Catálogos maestros» y pestañas con role=tab debajo', () => {
    montar();
    const h1 = screen.getByRole('heading', { level: 1, name: 'Catálogos maestros' });
    const tablist = screen.getByRole('tablist', { name: 'Catálogos' });
    expect(h1.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Conceptos financieros' }).getAttribute('aria-selected')).toBe('true');
  });

  it('CAT-03 y CAT-04: conceptos en tabla densa con vacío explicado', async () => {
    montar();
    fireEvent.click(screen.getByRole('tab', { name: 'Conceptos financieros' }));
    expect(await screen.findByRole('table', { name: 'conceptos financieros' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Buscar concepto'), { target: { value: 'zzz' } });
    expect(await screen.findByText('Sin conceptos para esta búsqueda')).toBeTruthy();
  });
});
