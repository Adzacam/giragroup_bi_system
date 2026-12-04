// @vitest-environment jsdom
// V1.1-A3.1: render de los 12 componentes y comportamiento de TablaDensa, PanelLateral y BarraFiltros.
import React, { useRef, useState } from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  BarraFiltros, KpiTile, FilaKpi, TablaDensa, BarraDivergente, BarraApilada100, Gauge, Treemap, TopNBarras,
  Dona, PanelLateral, EstadoVacio, Esqueleto, VALOR_VACIO, aCsv, calcularDelta,
} from '../index';

beforeAll(() => {
  // jsdom no implementa canvas: el Treemap debe degradar a su lista.
  HTMLCanvasElement.prototype.getContext = () => null;
});
afterEach(cleanup);

const FILAS = [
  { id: 1, nombre: 'Programa B', valor: 30 },
  { id: 2, nombre: 'Programa A', valor: 10 },
  { id: 3, nombre: 'Programa C', valor: 20 },
  { id: 4, nombre: 'Programa "D", con coma', valor: 5 },
  { id: 5, nombre: '=SUMA(1)', valor: 1 },
];
const COLS = [
  { id: 'nombre', titulo: 'Nombre', tipo: 'texto' },
  { id: 'valor', titulo: 'Valor', tipo: 'numero', barra: true },
];

describe('render de los 12 componentes', () => {
  it('renderiza cada uno con su nombre accesible', () => {
    const { container } = render(
      <div>
        <BarraFiltros filtros={[{ id: 'e', etiqueta: 'Escuela', opciones: [{ valor: 'a', etiqueta: 'A' }] }]} value={VALOR_VACIO} onChange={() => {}} />
        <KpiTile nombre="Indicador uno" valor={10} anterior={8} />
        <FilaKpi nombre="Fila de indicadores" kpis={[{ nombre: 'Indicador dos', valor: 5 }]} />
        <TablaDensa nombre="Tabla de prueba" columnas={COLS} filas={FILAS} />
        <BarraDivergente nombre="Divergente de prueba" items={[{ nombre: 'Programa A', valor: -5 }]} />
        <BarraApilada100 nombre="Apilada de prueba" items={[{ nombre: 'Programa A', tramos: [{ nombre: 'T1', valor: 1 }, { nombre: 'T2', valor: 3 }] }]} />
        <Gauge nombre="Gauge de prueba" valor={70} />
        <Treemap nombre="Treemap de prueba" items={[{ nombre: 'Programa A', valor: 3 }]} />
        <TopNBarras nombre="Top de prueba" items={[{ nombre: 'Programa A', valor: 3 }]} />
        <Dona nombre="Dona de prueba" items={[{ nombre: 'Programa A', valor: 3 }]} />
        <EstadoVacio motivo="No hay lote" accion="Cargue un lote" />
        <Esqueleto nombre="tabla" />
      </div>,
    );
    for (const n of ['Escuela', 'Indicador uno', 'Fila de indicadores', 'Tabla de prueba', 'Divergente de prueba',
      'Apilada de prueba', 'Gauge de prueba', 'Treemap de prueba', 'Top de prueba', 'Dona de prueba']) {
      expect(container.querySelector(`[aria-label^="${n}"]`) ?? screen.queryByLabelText(n), n).toBeTruthy();
    }
    expect(screen.getByText(/No hay lote/)).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Cargando tabla' })).toBeTruthy();
  });

  it('PanelLateral renderiza como dialog modal', () => {
    render(<PanelLateral abierto titulo="Detalle" onCerrar={() => {}}><button type="button">x</button></PanelLateral>);
    const d = screen.getByRole('dialog', { name: 'Detalle' });
    expect(d.getAttribute('aria-modal')).toBe('true');
  });

  it('KpiTile: variación con flecha y texto, no solo color; tasas en pp', () => {
    expect(calcularDelta({ valor: 110, anterior: 100 }).texto).toBe('Sube 10,0 %');
    expect(calcularDelta({ valor: 70, anterior: 75, unidad: 'porcentaje' }).texto).toBe('Baja 5,0 pp');
    expect(calcularDelta({ valor: 18, anterior: 21, unidad: 'porcentaje', sentido: 'baja' }).favorable).toBe(true);
    render(<KpiTile nombre="Mora" valor={18} anterior={21} unidad="porcentaje" sentido="baja" animar={false} />);
    expect(screen.getByText('Baja 3,0 pp')).toBeTruthy();
    expect(screen.getByText(/favorable/)).toBeTruthy();
  });

  it('BarraDivergente etiqueta con signo y palabra', () => {
    render(<BarraDivergente nombre="d" items={[{ nombre: 'P1', valor: 80, meta: 100 }, { nombre: 'P2', valor: 120, meta: 100 }]} />);
    expect(screen.getByText(/−20/)).toBeTruthy();
    expect(screen.getByText('Falta')).toBeTruthy();
    expect(screen.getByText(/\+20/)).toBeTruthy();
    expect(screen.getByText('Sobra')).toBeTruthy();
  });
});

describe('TablaDensa', () => {
  const nombres = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);

  it('ordena por columna asc, desc y vuelve al orden original', () => {
    render(<TablaDensa nombre="T" columnas={COLS} filas={FILAS} tamPagina={10} />);
    const th = screen.getByRole('button', { name: /^Valor/ });
    fireEvent.click(th);
    expect(nombres()[0]).toBe('=SUMA(1)');
    expect(screen.getByRole('columnheader', { name: /Valor/ }).getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(th);
    expect(nombres()[0]).toBe('Programa B');
    fireEvent.click(th);
    expect(nombres()[0]).toBe('Programa B');
    expect(screen.getByRole('columnheader', { name: /Valor/ }).getAttribute('aria-sort')).toBe('none');
  });

  it('pagina', () => {
    render(<TablaDensa nombre="T" columnas={COLS} filas={FILAS} tamPagina={2} />);
    expect(nombres()).toHaveLength(2);
    expect(screen.getByText('Página 1 de 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('Página 2 de 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(nombres()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Siguiente' }).disabled).toBe(true);
  });

  it('exporta CSV con texto generado, comillas escapadas y sin fórmulas activas', () => {
    const texto = aCsv(COLS, FILAS);
    const lineas = texto.split('\r\n');
    expect(lineas[0]).toBe('Nombre,Valor');
    expect(lineas[1]).toBe('Programa B,30');
    expect(lineas[4]).toBe('"Programa ""D"", con coma",5');
    expect(lineas[5]).toBe("'=SUMA(1),1");
    const onExportar = vi.fn();
    render(<TablaDensa nombre="T" columnas={COLS} filas={FILAS} onExportar={onExportar} />);
    fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));
    expect(onExportar).toHaveBeenCalledWith(texto);
  });

  it('fila expandible con teclado y navegación entre filas', () => {
    render(<TablaDensa nombre="T" columnas={COLS} filas={FILAS} expandible={(f) => <span>Detalle de {f.nombre}</span>} />);
    const filas = screen.getAllByRole('row').slice(1);
    filas[0].focus();
    fireEvent.keyDown(filas[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getAllByRole('row')[2]);
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });
    expect(screen.getByText('Detalle de Programa A')).toBeTruthy();
    const boton = screen.getByRole('button', { name: /Ocultar detalle de Programa A/ });
    expect(boton.getAttribute('aria-expanded')).toBe('true');
  });

  it('sin filas muestra el estado vacío con motivo', () => {
    render(<TablaDensa nombre="T" columnas={COLS} filas={[]} />);
    expect(screen.getByText(/La consulta no devolvió registros/)).toBeTruthy();
  });
});

describe('PanelLateral', () => {
  function Caso({ onCerrarExterno }) {
    const [abierto, setAbierto] = useState(false);
    const ref = useRef(null);
    return (
      <div>
        <button type="button" ref={ref} onClick={() => setAbierto(true)}>Abrir</button>
        <PanelLateral abierto={abierto} disparadorRef={ref} titulo="Programa A"
          onCerrar={() => { onCerrarExterno?.(); setAbierto(false); }}
          migas={[{ id: 'a', etiqueta: 'Todos' }, { id: 'b', etiqueta: 'Programa A' }]}>
          <button type="button">Uno</button>
          <button type="button">Dos</button>
        </PanelLateral>
      </div>
    );
  }

  it('cierra con Esc y devuelve el foco al disparador', () => {
    const cerrar = vi.fn();
    render(<Caso onCerrarExterno={cerrar} />);
    const disparador = screen.getByRole('button', { name: 'Abrir' });
    disparador.focus();
    fireEvent.click(disparador);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(cerrar).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(disparador);
  });

  it('atrapa el foco con Tab y Shift+Tab', () => {
    render(<Caso />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    const dialogo = screen.getByRole('dialog');
    const foc = [...dialogo.querySelectorAll('button')];
    const ultimo = foc[foc.length - 1];
    ultimo.focus();
    fireEvent.keyDown(ultimo, { key: 'Tab' });
    expect(document.activeElement).toBe(foc[0]);
    fireEvent.keyDown(foc[0], { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(ultimo);
    expect(dialogo.contains(document.activeElement)).toBe(true);
  });

  it('las migas marcan el nivel actual', () => {
    render(<Caso />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    expect(screen.getByRole('navigation', { name: 'Ruta de navegación' })).toBeTruthy();
    expect(screen.getAllByText('Programa A').some((n) => n.getAttribute('aria-current') === 'page')).toBe(true);
  });
});

describe('BarraFiltros', () => {
  function Caso() {
    const [v, setV] = useState({ busqueda: 'abc', filtros: { escuela: 'salud' } });
    return (
      <BarraFiltros value={v} onChange={setV}
        filtros={[{ id: 'escuela', etiqueta: 'Escuela', opciones: [{ valor: 'salud', etiqueta: 'Salud' }, { valor: 'leyes', etiqueta: 'Leyes' }] }]} />
    );
  }
  it('«Limpiar» vacía los chips y deshabilita el botón', () => {
    render(<Caso />);
    expect(screen.getByText('Escuela: Salud')).toBeTruthy();
    expect(screen.getByText('Búsqueda: abc')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }));
    expect(screen.queryByText('Escuela: Salud')).toBeNull();
    expect(screen.queryByText(/Búsqueda:/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Limpiar' }).disabled).toBe(true);
  });
  it('quitar un chip y elegir un filtro', () => {
    render(<Caso />);
    fireEvent.click(screen.getByRole('button', { name: 'Quitar filtro Escuela: Salud' }));
    expect(screen.queryByText('Escuela: Salud')).toBeNull();
    fireEvent.change(screen.getByLabelText('Escuela'), { target: { value: 'leyes' } });
    expect(screen.getByText('Escuela: Leyes')).toBeTruthy();
  });
});

describe('cero colores literales en components/tablero', () => {
  const raiz = resolve(__dirname, '..');
  const archivos = (dir) => readdirSync(dir).flatMap((n) => {
    const ruta = join(dir, n);
    if (n === '__tests__' || n === 'glosario') return [];
    return statSync(ruta).isDirectory() ? archivos(ruta) : [ruta];
  });
  it.each(archivos(raiz).map((f) => [f.slice(raiz.length + 1), f]))('%s', (_n, ruta) => {
    const txt = readFileSync(ruta, 'utf8');
    expect(/#[0-9a-fA-F]{3,8}\b/.test(txt), 'hex').toBe(false);
    expect(/rgba?\(/i.test(txt), 'rgb').toBe(false);
  });
});
