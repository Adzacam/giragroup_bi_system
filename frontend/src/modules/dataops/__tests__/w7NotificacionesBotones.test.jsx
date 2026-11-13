import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';

const { sileoMock } = vi.hoisted(() => {
  let seq = 0;
  return {
    sileoMock: {
      show: vi.fn(() => `toast-${++seq}`),
      success: vi.fn(() => `toast-${++seq}`),
      error: vi.fn(() => `toast-${++seq}`),
      warning: vi.fn(() => `toast-${++seq}`),
      info: vi.fn(() => `toast-${++seq}`),
      action: vi.fn(() => `toast-${++seq}`),
      promise: vi.fn(),
      dismiss: vi.fn(),
      clear: vi.fn(),
    },
  };
});

vi.mock('sileo', () => ({ sileo: sileoMock }));

import { sileoToast, MAX_VISIBLE_TOASTS } from '../../../services/sileoToast';
import { notificationService } from '../../../services/notificationService';
import Button from '../../../components/shared/Button';
import GruposBandeja from '../components/GruposBandeja';

describe('W-7 — Notificaciones agrupadas y botones en carga (D-W8)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sileoToast.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('6 eventos de una misma tarea producen 1 toast activo actualizado (no 6 apilados)', () => {
    const etapas = [
      { porcentaje: 0, etapa: 'Iniciando consolidación' },
      { porcentaje: 20, etapa: 'Indexando registros' },
      { porcentaje: 40, etapa: 'Resolviendo identidades' },
      { porcentaje: 60, etapa: 'Cargando hechos académicos' },
      { porcentaje: 80, etapa: 'Cargando evaluación docente' },
      { porcentaje: 100, etapa: 'Consolidación terminada', estado: 'COMPLETADA' },
    ];

    for (let i = 0; i < etapas.length; i++) {
      notificationService.notifyTaskProgress({
        tarea_id: 99,
        title: 'Consolidación Lote #18',
        ...etapas[i],
      });
    }

    // Mismo id: cada evento actualiza el aviso en su sitio, sin cierres intermedios
    expect(sileoMock.dismiss).not.toHaveBeenCalled();
    expect(sileoMock.show).toHaveBeenCalledTimes(5);
    expect(sileoMock.show.mock.calls.every(([o]) => o.id === 'dataops-tarea-99' && o.position === 'bottom-right')).toBe(true);
    // Al terminar, el mismo aviso pasa a la zona aviso con el ultimo estado
    const state = sileoToast.getActiveToastsState();
    expect(state.visibleCount).toBe(1);
    expect(state.zonas).toEqual({ aviso: 1, carga: 0 });
    const ultimoCall = sileoMock.success.mock.calls.at(-1)[0];
    expect(ultimoCall.id).toBe('dataops-tarea-99');
    expect(ultimoCall.position).toBe('top-center');
    expect(ultimoCall.description).toContain('100 %');
    expect(ultimoCall.description).toContain('Consolidación terminada');
  });

  it('5 eliminaciones en bloque se resumen en 1 toast ("5 lotes eliminados")', () => {
    vi.useFakeTimers();
    for (let i = 1; i <= 5; i++) {
      sileoToast.queueBulkDelete({ entity: 'lote', plural: 'lotes' });
    }
    expect(sileoMock.success).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60);

    expect(sileoMock.success).toHaveBeenCalledTimes(1);
    expect(sileoMock.success.mock.calls[0][0].title).toBe('5 lotes eliminados');

    // También mediante notificationService.notifyBulkBatchDelete
    sileoToast.clear();
    vi.clearAllMocks();
    notificationService.notifyBulkBatchDelete([11, 12, 13, 14, 15]);
    expect(sileoMock.success).toHaveBeenCalledTimes(1);
    expect(sileoMock.success.mock.calls[0][0].title).toBe('5 lotes eliminados');
  });

  it('mantiene máximo 3 avisos visibles por zona; al llegar el 4º sale el más antiguo, sin resumen "+N más"', () => {
    const ids = [];
    for (let i = 1; i <= 4; i++) {
      ids.push(sileoToast.info({ title: `Aviso ${i}`, description: `Detalle ${i}` }));
    }
    const state = sileoToast.getActiveToastsState();
    expect(MAX_VISIBLE_TOASTS).toBe(3);
    expect(state.zonas.aviso).toBe(MAX_VISIBLE_TOASTS);
    expect(state.ids.aviso).toEqual(ids.slice(1));
    expect(state.overflowCount).toBe(0);
    expect(sileoMock.dismiss).toHaveBeenCalledTimes(1);
    expect(sileoMock.dismiss).toHaveBeenCalledWith(ids[0]);
    // Ningún aviso de resumen "+N más" se emite
    const titulos = [...sileoMock.info.mock.calls].map(([o]) => o.title);
    expect(titulos.some((t) => /más$/.test(t))).toBe(false);
  });

  it('ráfaga de 10 avisos y 10 cargas: como mucho 3 por zona, cargas abajo a la derecha y avisos arriba al centro', () => {
    for (let i = 1; i <= 10; i++) {
      sileoToast.info({ title: `Aviso ${i}`, description: `Detalle ${i}` });
    }
    for (let i = 1; i <= 10; i++) {
      sileoToast.upsertTask(`rafaga-${i}`, { type: 'info', title: `Carga ${i}`, etapa: 'Indexando', porcentaje: i * 10 });
    }
    const state = sileoToast.getActiveToastsState();
    expect(state.zonas.aviso).toBeLessThanOrEqual(MAX_VISIBLE_TOASTS);
    expect(state.zonas.carga).toBeLessThanOrEqual(MAX_VISIBLE_TOASTS);
    expect(state.zonas).toEqual({ aviso: 3, carga: 3 });
    expect(state.overflowCount).toBe(0);
    expect(sileoMock.info.mock.calls.every(([o]) => o.position === 'top-center')).toBe(true);
    expect(sileoMock.show.mock.calls.every(([o]) => o.position === 'bottom-right')).toBe(true);
  });

  it('una tarea en curso ocupa un solo aviso en la zona de carga, aunque reciba varios eventos', () => {
    sileoToast.upsertTask(42, { type: 'info', title: 'Ingesta', etapa: 'Paso 1', porcentaje: 10 });
    sileoToast.upsertTask(42, { type: 'info', title: 'Ingesta', etapa: 'Paso 2', porcentaje: 50 });
    sileoToast.upsertTask(42, { type: 'info', title: 'Ingesta', etapa: 'Paso 3', porcentaje: 70 });
    const state = sileoToast.getActiveToastsState();
    expect(state.zonas).toEqual({ aviso: 0, carga: 1 });
    expect(state.ids.carga).toEqual(['dataops-tarea-42']);
    expect(sileoMock.dismiss).not.toHaveBeenCalled();
  });

  it('Button muestra "Procesando…" y spinner cuando isLoading=true, y CSS respeta prefers-reduced-motion', () => {
    const html = renderToStaticMarkup(<Button isLoading>Aprobar</Button>);
    expect(html).toContain('Procesando…');
    expect(html).toContain('btn-spinner');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled=""');

    const tokensCssPath = path.resolve(process.cwd(), 'src/styles/tokens.css');
    const css = fs.readFileSync(tokensCssPath, 'utf-8');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('.btn-spinner');
  });

  it('libera activeVisibleIds tras expirar el duration para no bloquear avisos futuros', () => {
    vi.useFakeTimers();
    sileoToast.info({ title: 'T1', duration: 3000 });
    sileoToast.info({ title: 'T2', duration: 3000 });
    sileoToast.info({ title: 'T3', duration: 3000 });
    expect(sileoToast.getActiveToastsState().visibleCount).toBe(3);

    vi.advanceTimersByTime(3200);
    expect(sileoToast.getActiveToastsState().visibleCount).toBe(0);

    sileoToast.info({ title: 'T4', duration: 3000 });
    const state = sileoToast.getActiveToastsState();
    expect(state.visibleCount).toBe(1);
    expect(state.overflowCount).toBe(0);
  });

  it('al iniciar sesión sin pendientes no muestra aviso extra; con pendientes solo informa el conteo, sin repetir "Sesión iniciada"', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(notificationService, 'fetchNotifications');

    spy.mockResolvedValueOnce([{ id: 3, is_read: true, severity: 'INFO' }]);
    notificationService.notifyPendingOnLogin('ADMIN');
    await vi.advanceTimersByTimeAsync(700);
    expect(sileoMock.info).not.toHaveBeenCalled();

    spy.mockResolvedValueOnce([
      { id: 1, is_read: false, severity: 'CRITICAL' },
      { id: 2, is_read: false, severity: 'INFO' },
      { id: 3, is_read: true, severity: 'INFO' },
    ]);
    notificationService.notifyPendingOnLogin('ADMIN');
    await vi.advanceTimersByTimeAsync(700);
    expect(sileoMock.info).toHaveBeenCalledTimes(1);
    const { title, description } = sileoMock.info.mock.calls[0][0];
    expect(title).toBe('Tienes 2 avisos pendientes');
    expect(description).toContain('1 requiere atención');
    expect(`${title} ${description}`).not.toContain('Sesión iniciada');
    expect(`${title} ${description}`).not.toMatch(/[()[\]]/);

    spy.mockRestore();
  });

  it('GruposBandeja muestra "Procesando…" con spinner cuando busy=true', () => {
    const html = renderToStaticMarkup(
      <GruposBandeja
        data={{ grupos: [{ clave: 'g1', motivo: 'HOMONIMIA', titulo: 'Homonimia', n: 5, accion_grupo: 'APROBAR' }] }}
        readOnly={false}
        busy={true}
        onVerIndividual={() => {}}
        onResolver={() => {}}
      />
    );
    expect(html).toContain('Procesando…');
    expect(html).toContain('btn-spinner');
  });
});
