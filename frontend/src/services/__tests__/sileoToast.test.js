import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// sileo simulado: guarda los avisos por id como lo hace la libreria real
// (mismo id reemplaza, dismiss lo marca como saliendo).
const { sileoMock, almacen } = vi.hoisted(() => {
  const almacen = new Map();
  const crear = (state) => vi.fn((opts) => {
    almacen.set(opts.id, { ...opts, state: state ?? opts.type });
    return opts.id;
  });
  return {
    almacen,
    sileoMock: {
      show: crear(),
      success: crear('success'),
      error: crear('error'),
      warning: crear('warning'),
      info: crear('info'),
      action: crear('action'),
      promise: vi.fn(),
      dismiss: vi.fn((id) => { const t = almacen.get(id); if (t) t.exiting = true; }),
      clear: vi.fn(),
    },
  };
});

vi.mock('sileo', () => ({ sileo: sileoMock }));

import { sileoToast, ZONAS, MAX_POR_ZONA, MAX_VISIBLE_TOASTS, DURACION_EXITO_MS } from '../sileoToast';

const posicionDe = (id) => almacen.get(id)?.position;

describe('F14-A2 sileoToast en dos zonas', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    almacen.clear();
    sileoToast.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('las zonas son arriba al centro y abajo a la derecha, con tope de 3', () => {
    expect(ZONAS).toEqual({ aviso: 'top-center', carga: 'bottom-right' });
    expect(MAX_POR_ZONA).toBe(3);
    expect(MAX_VISIBLE_TOASTS).toBe(3);
  });

  it('una rafaga de 10 avisos deja como maximo 3 visibles y sale el mas antiguo', () => {
    const ids = [];
    for (let i = 1; i <= 10; i++) ids.push(sileoToast.info({ title: `Aviso ${i}`, description: `Detalle ${i}` }));

    const estado = sileoToast.getActiveToastsState();
    expect(estado.zonas.aviso).toBe(3);
    expect(estado.zonas.carga).toBe(0);
    expect(estado.visibleCount).toBe(3);
    expect(estado.overflowCount).toBe(0);
    expect(estado.ids.aviso).toEqual(ids.slice(-3));

    // 7 expulsados, ninguno es un resumen "+N mas"
    expect(sileoMock.dismiss).toHaveBeenCalledTimes(7);
    expect(sileoMock.dismiss.mock.calls.map((c) => c[0])).toEqual(ids.slice(0, 7));
    const titulos = sileoMock.info.mock.calls.map((c) => c[0].title);
    expect(titulos.some((t) => /\+\d+/.test(t))).toBe(false);
  });

  it('el tope es por zona: 10 avisos y 10 cargas dejan 3 y 3', () => {
    for (let i = 1; i <= 10; i++) {
      sileoToast.info({ title: `Aviso ${i}` });
      sileoToast.upsertTask(i, { title: `Tarea ${i}`, porcentaje: 10 });
    }
    const estado = sileoToast.getActiveToastsState();
    expect(estado.zonas).toEqual({ aviso: 3, carga: 3 });
    expect(estado.visibleCount).toBe(6);
  });

  it('los avisos van arriba al centro y las cargas abajo a la derecha', () => {
    const aviso = sileoToast.success({ title: 'Listo' });
    const tarea = sileoToast.upsertTask(507, { title: 'Consolidacion', etapa: 'Indexando', porcentaje: 40 });
    const explicito = sileoToast.info({ title: 'Subiendo', zona: 'carga' });
    const ignoraPosicion = sileoToast.info({ title: 'Con posicion vieja', position: 'bottom-left' });

    expect(posicionDe(aviso)).toBe('top-center');
    expect(posicionDe(tarea)).toBe('bottom-right');
    expect(posicionDe(explicito)).toBe('bottom-right');
    expect(posicionDe(ignoraPosicion)).toBe('top-center');
  });

  it('un aviso por tarea: el mismo id actualiza y no duplica', () => {
    for (const pct of [0, 25, 50, 75]) {
      sileoToast.upsertTask(999, { title: 'Consolidacion Lote 18', etapa: 'Resolviendo identidades', porcentaje: pct });
    }
    const estado = sileoToast.getActiveToastsState();
    expect(estado.visibleCount).toBe(1);
    expect(estado.taskCount).toBe(1);
    expect(almacen.size).toBe(1);
    expect(almacen.get('dataops-tarea-999').description).toBe('75 % · Resolviendo identidades');
    expect(sileoMock.dismiss).not.toHaveBeenCalled();

    // y con la API general
    sileoToast.info({ id: 'mi-aviso', title: 'A' });
    sileoToast.info({ id: 'mi-aviso', title: 'B' });
    expect(sileoToast.getActiveToastsState().ids.aviso).toEqual(['mi-aviso']);
    expect(almacen.get('mi-aviso').title).toBe('B');
  });

  it('al terminar la tarea el mismo aviso pasa de la zona carga a la zona aviso', () => {
    sileoToast.upsertTask(205, { title: 'Lectura Lote 3', porcentaje: 50 });
    expect(sileoToast.getActiveToastsState().zonas).toEqual({ aviso: 0, carga: 1 });

    const fin = sileoToast.upsertTask(205, { type: 'success', title: 'Lectura terminada', description: 'Listo' });
    const estado = sileoToast.getActiveToastsState();
    expect(estado.zonas).toEqual({ aviso: 1, carga: 0 });
    expect(estado.taskCount).toBe(0);
    expect(posicionDe(fin)).toBe('top-center');
  });

  it('cerrar y publicar de inmediato con el mismo id no reutiliza el id que sileo va a borrar', () => {
    vi.useFakeTimers();
    const enCurso = sileoToast.upsertTask(408, { title: 'Carga' });
    sileoToast.dismiss(enCurso);
    const final = sileoToast.upsertTask(408, { type: 'success', title: 'Fin' });
    expect(final).not.toBe(enCurso);
    vi.advanceTimersByTime(800);
    const siguiente = sileoToast.upsertTask(408, { type: 'success', title: 'Otra vez' });
    expect(siguiente).toBe('dataops-tarea-408');
  });

  it('si el aviso de la tarea llevo sufijo tras un cierre, el final usa ese mismo id', () => {
    const primero = sileoToast.upsertTask(801, { title: 'Carga' });
    sileoToast.dismiss(primero);
    const reabierto = sileoToast.upsertTask(801, { title: 'Carga otra vez' });
    expect(reabierto).not.toBe(primero);
    const fin = sileoToast.upsertTask(801, { type: 'error', title: 'Interrumpido' });
    expect(fin).toBe(reabierto);
    expect(sileoToast.getActiveToastsState().zonas).toEqual({ aviso: 1, carga: 0 });
  });

  it('el exito dura 8 s', () => {
    vi.useFakeTimers();
    const id = sileoToast.success({ title: 'Guardado', description: 'Cambios aplicados' });
    expect(DURACION_EXITO_MS).toBe(8000);
    expect(almacen.get(id).duration).toBe(8000);
    expect(almacen.get(id).autopilot).toEqual({ expand: 150, collapse: 8000 });

    vi.advanceTimersByTime(7900);
    expect(sileoToast.getActiveToastsState().visibleCount).toBe(1);
    vi.advanceTimersByTime(300);
    expect(sileoToast.getActiveToastsState().visibleCount).toBe(0);
  });

  it('el error no se cierra solo y trae un boton para cerrar', () => {
    vi.useFakeTimers();
    const id = sileoToast.error({ title: 'No se pudo guardar', description: 'Intenta de nuevo', duration: 3000 });
    expect(almacen.get(id).duration).toBeGreaterThan(24 * 60 * 60 * 1000);

    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(sileoToast.getActiveToastsState().visibleCount).toBe(1);

    const boton = almacen.get(id).button;
    expect(boton.title).toBe('Cerrar');
    boton.onClick();
    expect(sileoMock.dismiss).toHaveBeenCalledWith(id);
    expect(sileoToast.getActiveToastsState().visibleCount).toBe(0);
  });

  it('un error con boton propio lo conserva y ademas cierra el aviso', () => {
    const onClick = vi.fn();
    const id = sileoToast.error({ title: 'Interrumpido', button: { title: 'Ver lote', onClick } });
    const boton = almacen.get(id).button;
    expect(boton.title).toBe('Ver lote');
    boton.onClick();
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(sileoMock.dismiss).toHaveBeenCalledWith(id);
  });

  it('la carga no se cierra sola', () => {
    vi.useFakeTimers();
    sileoToast.upsertTask(303, { title: 'Subiendo archivos', porcentaje: 10, duration: 0 });
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(sileoToast.getActiveToastsState().zonas.carga).toBe(1);
    expect(almacen.get('dataops-tarea-303').duration).toBeGreaterThan(24 * 60 * 60 * 1000);
  });

  it('advertencia e informacion tambien se cierran a los 8 s por defecto', () => {
    vi.useFakeTimers();
    sileoToast.warning({ title: 'Revisa los datos' });
    sileoToast.info({ title: 'Dato' });
    vi.advanceTimersByTime(8200);
    expect(sileoToast.getActiveToastsState().visibleCount).toBe(0);
  });

  it('una duracion explicita en un aviso de exito se respeta', () => {
    vi.useFakeTimers();
    sileoToast.info({ title: 'T1', duration: 3000 });
    vi.advanceTimersByTime(3200);
    expect(sileoToast.getActiveToastsState().visibleCount).toBe(0);
  });

  it('el tipo icono en la zona carga usa el icono de carga propio y color de estado de accion', () => {
    const id = sileoToast.upsertTask(604, { title: 'Procesando' });
    expect(almacen.get(id).type).toBe('action');
    expect(almacen.get(id).icon).toBeTruthy();
  });

  it('promise: la carga va abajo a la derecha y el resultado arriba al centro', async () => {
    let resolver;
    const trabajo = new Promise((res) => { resolver = res; });
    sileoMock.promise.mockImplementation((p) => p);

    const devuelta = sileoToast.promise(trabajo, {
      loading: { title: 'Guardando' },
      success: { title: 'Guardado' },
      error: { title: 'Fallo' },
    });
    const args = sileoMock.promise.mock.calls[0][1];
    expect(args.position).toBe('bottom-right');
    expect(args.loading.position).toBe('bottom-right');
    expect(args.success.position).toBe('top-center');
    expect(args.error.position).toBe('top-center');
    expect(args.error.duration).toBeGreaterThan(24 * 60 * 60 * 1000);
    expect(args.success.duration).toBe(8000);
    expect(sileoToast.getActiveToastsState().zonas).toEqual({ aviso: 0, carga: 1 });

    resolver('ok');
    await devuelta;
    await Promise.resolve();
    expect(sileoToast.getActiveToastsState().zonas).toEqual({ aviso: 1, carga: 0 });
  });

  it('clear con posicion solo limpia esa zona', () => {
    sileoToast.info({ title: 'Aviso' });
    sileoToast.upsertTask(701, { title: 'Carga' });
    sileoToast.clear('bottom-right');
    expect(sileoToast.getActiveToastsState().zonas).toEqual({ aviso: 1, carga: 0 });
    expect(sileoMock.clear).toHaveBeenCalledWith('bottom-right');
  });

  it('los textos por defecto no llevan mayusculas sostenidas, corchetes ni parentesis', () => {
    const id = sileoToast.error({ title: 'Fallo' });
    const { title } = almacen.get(id).button;
    expect(title).not.toMatch(/[\[\]()]/);
    expect(title).not.toBe(title.toUpperCase());
  });
});
