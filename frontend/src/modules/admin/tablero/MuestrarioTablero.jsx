import React, { useRef, useState } from 'react';
import {
  BarraFiltros, FilaKpi, TablaDensa, BarraDivergente, BarraApilada100, Gauge, Treemap, TopNBarras,
  Dona, PanelLateral, EstadoVacio, Esqueleto, VALOR_VACIO,
} from '../../../components/tablero';
import { GlosarioContextual } from '../../../components/tablero/glosario';
import { colorEscuela } from '../../../utils/colorEscuela';
import { useTheme } from '../../../context/ThemeContext';

// V1.1-A3.2: muestrario de la biblioteca. Todos los datos son ficticios y obvios; ninguno viene de la base.
const PROGRAMAS = Array.from({ length: 14 }, (_, i) => ({
  id: i + 1,
  programa: `Programa ${String.fromCharCode(65 + i)}`,
  escuela: ['Negocios', 'Tecnología', 'Salud', 'Leyes', 'Ciencias Sociales'][i % 5],
  inscritos: 40 + ((i * 37) % 90),
  recaudado: 12000 + ((i * 7919) % 50000),
  mora: 4 + ((i * 13) % 31),
}));
const KPIS = [
  { nombre: 'Indicador de ejemplo 1', valor: 1240, anterior: 1180, serie: [1100, 1130, 1180, 1160, 1210, 1240], meta: 1300 },
  { nombre: 'Tasa de ejemplo (porcentaje)', valor: 72.4, anterior: 75.1, unidad: 'porcentaje', serie: [70, 74, 75.1, 73, 72.4], sentido: 'sube' },
  { nombre: 'Mora de ejemplo (menos es mejor)', valor: 18.2, anterior: 21.5, unidad: 'porcentaje', sentido: 'baja', serie: [24, 22, 21.5, 19, 18.2] },
  { nombre: 'Recaudo de ejemplo', valor: 85200, anterior: 85200, unidad: 'moneda', meta: 90000 },
];

export default function MuestrarioTablero() {
  const { theme, toggleTheme } = useTheme();
  const [filtros, setFiltros] = useState(VALOR_VACIO);
  const [panel, setPanel] = useState(false);
  const [nivel, setNivel] = useState('programa');
  const disparador = useRef(null);

  const q = filtros.busqueda.trim().toLowerCase();
  const filas = PROGRAMAS.filter((p) => (!filtros.filtros.escuela || p.escuela === filtros.filtros.escuela)
    && (!q || p.programa.toLowerCase().includes(q)));
  const escuelas = ['Negocios', 'Tecnología', 'Salud', 'Leyes', 'Ciencias Sociales'];

  return (
    <div className="tb-muestrario" style={{ display: 'flex', flexDirection: 'column', gap: 24, padding: 24, color: 'var(--v2-tab-text)' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8 }}>
            Muestrario de componentes de tablero
            <GlosarioContextual
              seccion="general"
              titulo="Glosario del muestrario"
              terminos={[{ termino: 'Indicador de ejemplo', definicion: 'Valor ficticio para mostrar el componente.', como_leerlo: 'No representa ningún dato real.', categoria: 'Muestrario' }]}
            />
          </h1>
          <p style={{ margin: '4px 0 0', color: 'var(--v2-tab-text-muted)' }}>Solo ADMIN. Datos ficticios; ningún valor proviene de la base.</p>
        </div>
        <button type="button" className="tb-btn" onClick={toggleTheme}>Cambiar a tema {theme === 'dark' ? 'claro' : 'oscuro'}</button>
      </header>

      <BarraFiltros
        nombre="Filtros del muestrario"
        value={filtros}
        onChange={setFiltros}
        filtros={[{ id: 'escuela', etiqueta: 'Escuela', opciones: escuelas.map((e) => ({ valor: e, etiqueta: e })) }]}
        etiquetaBusqueda="Buscar programa"
      />

      <FilaKpi nombre="Indicadores de ejemplo" kpis={KPIS} />

      <TablaDensa
        nombre="Programas de ejemplo"
        filas={filas}
        tamPagina={5}
        nombreArchivo="programas_ejemplo"
        ordenInicial={{ id: 'inscritos', dir: 'desc' }}
        columnas={[
          { id: 'programa', titulo: 'Programa', tipo: 'texto' },
          { id: 'escuela', titulo: 'Escuela', tipo: 'texto' },
          { id: 'inscritos', titulo: 'Inscritos', tipo: 'numero', barra: true },
          { id: 'recaudado', titulo: 'Recaudado', tipo: 'numero', unidad: 'moneda', barra: true },
          { id: 'mora', titulo: 'Mora', tipo: 'numero', unidad: 'porcentaje' },
        ]}
        expandible={(f) => <p style={{ margin: 0 }}>Detalle de ejemplo de {f.programa}, escuela {f.escuela}.</p>}
      />

      <div style={{ display: 'grid', gap: 24, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <BarraDivergente
          nombre="Meta frente a recaudo (ejemplo)"
          unidad="moneda"
          items={[
            { nombre: 'Programa A', valor: 42000, meta: 50000 },
            { nombre: 'Programa B con un nombre largo que debe verse completo', valor: 61000, meta: 55000 },
            { nombre: 'Programa C', valor: 30000, meta: 30000 },
          ]}
        />
        <BarraApilada100
          nombre="Cartera por tramo de antigüedad (ejemplo)"
          items={[
            { nombre: 'Programa A', tramos: [{ nombre: '0–90 días', valor: 60 }, { nombre: '91–180 días', valor: 25 }, { nombre: '181–360 días', valor: 10 }, { nombre: 'Más de 360 días', valor: 5 }] },
            { nombre: 'Programa B', tramos: [{ nombre: '0–90 días', valor: 40 }, { nombre: '91–180 días', valor: 30 }, { nombre: '181–360 días', valor: 20 }, { nombre: 'Más de 360 días', valor: 10 }] },
          ]}
        />
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
          <Gauge nombre="Cumplimiento de ejemplo" valor={72} />
          <Gauge nombre="Otro indicador de ejemplo" valor={91} />
        </div>
        <Dona
          nombre="Inscritos por escuela (ejemplo)"
          centro="Ejemplo"
          items={escuelas.map((e, i) => ({ nombre: e, valor: 20 + i * 11, color: colorEscuela(e) }))}
        />
        <Treemap nombre="Top 10 programas por inscritos (ejemplo)" items={PROGRAMAS.map((p) => ({ nombre: p.programa, valor: p.inscritos }))} />
        <TopNBarras nombre="Top 5 programas por recaudo (ejemplo)" n={5} unidad="moneda" items={PROGRAMAS.map((p) => ({ nombre: p.programa, valor: p.recaudado }))} />
      </div>

      <div style={{ display: 'grid', gap: 24, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <EstadoVacio titulo="Sin datos de ejemplo" motivo="Este bloque muestra el estado vacío." accion="Cambie los filtros o cargue un lote." />
        <Esqueleto nombre="tabla de ejemplo" lineas={4} />
      </div>

      <div>
        <button type="button" ref={disparador} className="tb-btn" onClick={() => { setNivel('programa'); setPanel(true); }}>Abrir panel lateral</button>
        <PanelLateral
          abierto={panel}
          onCerrar={() => setPanel(false)}
          disparadorRef={disparador}
          titulo={nivel === 'programa' ? 'Programa A' : 'Programa A · Módulo 1'}
          migas={nivel === 'programa' ? [{ id: 'todos', etiqueta: 'Todos los programas' }, { id: 'programa', etiqueta: 'Programa A' }]
            : [{ id: 'todos', etiqueta: 'Todos los programas' }, { id: 'programa', etiqueta: 'Programa A' }, { id: 'modulo', etiqueta: 'Módulo 1' }]}
          onMiga={(id) => (id === 'todos' ? setPanel(false) : setNivel(id))}
        >
          <p>Contenido de ejemplo del panel.</p>
          {nivel === 'programa' && <button type="button" className="tb-btn" onClick={() => setNivel('modulo')}>Bajar a Módulo 1</button>}
        </PanelLateral>
      </div>
    </div>
  );
}
