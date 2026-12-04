import { textoFuente } from '../area/consultas';
import React, { useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Scatter } from 'react-chartjs-2';
import '../../admin/cmi/perspectiva/chartRegistro';
import './registroScatter';
import { KpiTile, TablaDensa, EstadoVacio, Esqueleto, formatearNumero } from '../../../components/tablero';
import { useTheme } from '../../../context/ThemeContext';
import { getChartTokens } from '../../admin/cmi/chartTheme';
import EncabezadoVista from '../area/EncabezadoVista';
import { consultas } from '../area/consultas';
import { GLOSARIO_MARGEN } from './glosarioRentabilidad';
import { filtrarProgramas, puntosDispersion, recortarAlPiso, PISO_MARGEN, textoExcluidos } from './utilRentabilidad';
import '../area/area.css';
import './rentabilidad.css';

const fmtBs = (v) => formatearNumero(v, { unidad: 'moneda', decimales: 0 });
const fmtPct = (v) => formatearNumero(v, { unidad: 'porcentaje', decimales: 1 });
export const PREGUNTA = '¿Qué programas dejan margen?';
const CONTEXTO = 'Programas concluidos con ingreso y egreso real en la fuente. El costo es acumulado por programa, sin fecha.';

function Dispersion({ programas, isDark }) {
  const { dibujo: puntos, recortados } = useMemo(() => recortarAlPiso(puntosDispersion(programas)), [programas]);
  const datos = useMemo(() => {
    const t = getChartTokens(isDark);
    const xs = puntos.map((q) => q.x);
    const xmax = xs.length ? Math.max(...xs) : 0;
    return {
      t,
      data: {
        datasets: [
          {
            label: 'Programas', data: puntos, parsing: false, pointHoverRadius: 6,
            pointStyle: puntos.map((q) => (q.recortado ? 'triangle' : 'circle')),
            rotation: puntos.map((q) => (q.recortado ? 180 : 0)),
            pointRadius: puntos.map((q) => (q.recortado ? 5 : 3)),
            pointBackgroundColor: puntos.map((q) => (q.y < 0 ? t.bad : t.navy)),
            pointBorderColor: puntos.map((q) => (q.y < 0 ? t.bad : t.navy)),
          },
          {
            label: 'Margen 0 %', type: 'scatter', data: [{ x: 0, y: 0 }, { x: xmax, y: 0 }], showLine: true, parsing: false,
            borderColor: t.muted, borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 0,
          },
        ],
      },
    };
  }, [puntos, isDark]);
  const options = useMemo(() => {
    const { t } = datos;
    return {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top', labels: { color: t.muted, boxWidth: 18, font: { size: 11 } } },
        tooltip: {
          backgroundColor: t.tooltipBg, titleColor: t.tooltipText, bodyColor: t.tooltipText, padding: 10,
          filter: (c) => c.datasetIndex === 0,
          callbacks: {
            title: (items) => items[0]?.raw?.p?.programa ?? '',
            label: (c) => {
              const p = c.raw?.p; if (!p) return '';
              return [`Egreso: ${fmtBs(p.egreso_real)}`, `Ingreso: ${fmtBs(p.ingreso)}`, `Margen: ${fmtBs(p.margen)}`, `% margen: ${fmtPct(p.pct_margen)}`];
            },
          },
        },
      },
      scales: {
        x: { type: 'linear', title: { display: true, text: 'Costo del programa (egreso real, Bs)', color: t.muted }, grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 }, callback: (v) => formatearNumero(v, { unidad: 'numero', decimales: 0 }) } },
        // El % de margen no pasa de 100 (egreso ≥ 0); por abajo se corta en PISO_MARGEN (los recortados van en ▼).
        y: { min: recortados ? PISO_MARGEN : undefined, max: 100, title: { display: true, text: '% de margen', color: t.muted }, grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 }, callback: (v) => `${formatearNumero(v, { unidad: 'numero', decimales: 0 })} %` } },
      },
    };
  }, [datos, recortados]);
  return (
    <>
      <div className="fa-chart rp-dispersion" role="img" aria-label="Dispersión del costo de cada programa frente a su porcentaje de margen">
        <Scatter data={datos.data} options={options} />
      </div>
      {recortados > 0 && (
        <p className="fa-nota">
          {recortados === 1 ? '1 programa tiene' : `${recortados} programas tienen`} un margen menor que {PISO_MARGEN} % y se
          dibuja{recortados === 1 ? '' : 'n'} en el borde inferior (▼); el valor real está en el detalle del punto y en la tabla.
        </p>
      )}
    </>
  );
}

export default function MargenProgramas({ params, setFiltros, activa }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [texto, setTexto] = useState('');
  const { data, isLoading, isError, error } = useQuery({ ...consultas.rentabilidad(params), enabled: activa !== false, placeholderData: keepPreviousData });
  const programas = useMemo(() => data?.programas || [], [data]);
  const visibles = useMemo(() => filtrarProgramas(programas, texto), [programas, texto]);

  const columnas = useMemo(() => [
    {
      id: 'programa', titulo: 'Programa', tipo: 'texto', valor: (f) => f.programa,
      render: (f) => (
        <button type="button" className="rp-btn-programa rp-programa" title="Filtrar la vista por este programa" onClick={() => setFiltros?.({ programa: f.programa })}>{f.programa}</button>
      ),
    },
    { id: 'ingreso', titulo: 'Ingreso', tipo: 'numero', unidad: 'moneda', decimales: 2 },
    { id: 'egreso_real', titulo: 'Egreso', tipo: 'numero', unidad: 'moneda', decimales: 2 },
    { id: 'margen', titulo: 'Margen', tipo: 'numero', unidad: 'moneda', decimales: 2, barra: true },
    { id: 'pct_margen', titulo: '% margen', tipo: 'numero', unidad: 'porcentaje', decimales: 1 },
  ], [setFiltros]);

  const encabezado = (
    <EncabezadoVista pregunta={PREGUNTA} contexto={CONTEXTO} glosario={GLOSARIO_MARGEN} noAplicables={data?.filtros_no_aplicables} />
  );

  if (isLoading && !data) return <div className="fa-vista">{encabezado}<Esqueleto nombre="rentabilidad" forma="bloque" /></div>;
  if (isError && !data) {
    const prohibido = error?.response?.status === 403;
    return (
      <div className="fa-vista">
        {encabezado}
        {prohibido
          ? <EstadoVacio titulo="Sin permiso para ver la rentabilidad" motivo="Solo analista financiero y administración (decisión D-D1)" />
          : <EstadoVacio titulo="No se pudo cargar la rentabilidad" motivo="El servicio de rentabilidad no respondió." accion="Vuelva a intentarlo en unos minutos." />}
      </div>
    );
  }
  const tot = data?.totales;
  const excluidos = textoExcluidos(data?.excluidos);

  return (
    <div className="fa-vista">
      {encabezado}
      <ul className="fa-tiles" aria-label="Indicadores de rentabilidad">
        <li><KpiTile nombre="Ingreso operativo" valor={tot?.ingreso ?? null} unidad="moneda" decimales={0} indice={0} /></li>
        <li><KpiTile nombre="Egreso operativo" valor={tot?.egreso_real ?? null} unidad="moneda" decimales={0} sentido="baja" indice={1} /></li>
        <li><KpiTile nombre="Margen bruto" valor={tot?.margen ?? null} unidad="moneda" decimales={0} indice={2} /></li>
        <li><KpiTile nombre="% margen" valor={tot?.pct_margen ?? null} unidad="porcentaje" decimales={1} indice={3} /></li>
        <li><KpiTile nombre="Programas con margen calculado" valor={tot?.n_programas ?? null} unidad="numero" decimales={0} indice={4} /></li>
      </ul>
      {excluidos && <p className="fa-nota">{excluidos}</p>}

      <section className="fa-bloque" aria-label="Costo frente a margen">
        <div className="fa-bloque__titulo"><h3>Costo frente a % de margen por programa</h3></div>
        <p className="fa-nota">Cada punto es un programa. Los puntos en rojo tienen margen negativo; la línea punteada marca el 0 %.</p>
        {programas.length
          ? <Dispersion programas={programas} isDark={isDark} />
          : <EstadoVacio titulo="Sin programas con margen" motivo="La fuente no trae programas con ingreso y egreso real para estos filtros." accion="Quite filtros o cambie el programa." />}
      </section>

      <section className="fa-bloque" aria-label="Margen por programa">
        <div className="fa-bloque__titulo"><h3>Margen por programa</h3></div>
        <label className="rp-busqueda">
          Buscar programa
          <input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nombre del programa" />
        </label>
        {programas.length
          ? (
            visibles.length
              ? (
                <div className="fa-tabla-wrap">
                  <TablaDensa nombre="margen por programa" columnas={columnas} filas={visibles} idFila={(f) => f.programa} tamPagina={15} ordenInicial={{ id: 'margen', dir: 'desc' }} nombreArchivo="rentabilidad-programas" />
                </div>
              )
              : <EstadoVacio titulo="Ningún programa coincide" motivo="La búsqueda no encontró programas con ese nombre." accion="Pruebe con otra palabra." />
          )
          : <EstadoVacio titulo="Sin programas con margen" motivo="La fuente no devolvió programas." />}
        {data?.nota && <p className="fa-nota">{data.nota.replace(/`([^`]*)`/g, '$1')}</p>}
        {data?.fuente && <p className="fa-nota">Fuente: {textoFuente(data.fuente)}</p>}
      </section>
    </div>
  );
}
