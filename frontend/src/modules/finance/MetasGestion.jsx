import { textoFuente } from './area/consultas';
import React, { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Line } from 'react-chartjs-2';
import '../admin/cmi/perspectiva/chartRegistro';
import { KpiTile, TablaDensa, EstadoVacio, Esqueleto, formatearNumero } from '../../components/tablero';
import { useTheme } from '../../context/ThemeContext';
import { getChartTokens } from '../admin/cmi/chartTheme';
import { conAlfa } from '../admin/cmi/drill/util';
import { consultas, nombreMes } from './area/consultas';
import EncabezadoVista from './area/EncabezadoVista';
import { GLOSARIO_METAS } from './metas/glosarioMetas';
import { seriesAcumuladas, filasMensuales, rangoMeses, mesDeAvance } from './metas/utilMetas';
import './metas/metas.css';

const fmtBs = (v) => formatearNumero(v, { unidad: 'moneda', decimales: 0 });
const fmtPct = (v) => formatearNumero(v, { unidad: 'porcentaje', decimales: 1 });

function Grafica({ serie, isDark }) {
  const datos = useMemo(() => {
    const t = getChartTokens(isDark);
    return {
      t,
      data: {
        labels: serie.etiquetas.map((m) => m.slice(0, 3)),
        datasets: [
          { label: 'Ejecutado acumulado', data: serie.ejecutado, borderColor: t.navy, backgroundColor: t.navy, borderWidth: 3, pointRadius: 3, tension: 0.15, spanGaps: false },
          { label: 'Meta acumulada', data: serie.meta, borderColor: t.gold, backgroundColor: t.gold, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, tension: 0, spanGaps: false },
          { label: 'Ejecutado acumulado del año anterior', data: serie.anterior, borderColor: conAlfa(t.navy, 0.35), backgroundColor: conAlfa(t.navy, 0.35), borderWidth: 2, pointRadius: 0, tension: 0.15, spanGaps: false },
        ],
      },
    };
  }, [serie, isDark]);
  const options = useMemo(() => {
    const { t } = datos;
    return {
      responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'top', labels: { color: t.muted, boxWidth: 18, font: { size: 11 } } },
        tooltip: {
          backgroundColor: t.tooltipBg, titleColor: t.tooltipText, bodyColor: t.tooltipText, padding: 10,
          callbacks: {
            title: (items) => serie.etiquetas[items[0]?.dataIndex] ?? '',
            label: (c) => `${c.dataset.label}: ${fmtBs(c.parsed.y)}`,
          },
        },
      },
      scales: {
        x: { grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 } } },
        y: { beginAtZero: true, grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 }, callback: (v) => formatearNumero(v, { unidad: 'numero', decimales: 0 }) } },
      },
    };
  }, [datos, serie]);
  return (
    <div className="fa-chart mg-grafica" role="img" aria-label="Meta acumulada frente a ejecutado acumulado por mes">
      <Line data={datos.data} options={options} />
    </div>
  );
}

export default function MetasGestion({ filtros, params, setFiltros, activa }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const { data, isLoading, isError } = useQuery({
    ...consultas.resumen(params), enabled: activa !== false, placeholderData: keepPreviousData,
  });

  const serie = useMemo(() => seriesAcumuladas(data?.meses), [data]);
  const filas = useMemo(() => filasMensuales(data?.meses, data?.mes_seleccionado ?? filtros?.mes), [data, filtros?.mes]);

  const columnas = useMemo(() => [
    {
      id: 'mes', titulo: 'Mes', tipo: 'texto', valor: (f) => f.nombre,
      render: (f) => (
        <>
          <button type="button" className="mg-mes" data-mes={f.mes} aria-pressed={f.seleccionado}>{f.nombre}</button>
          {f.enCurso && <span className="mg-curso">en curso</span>}
        </>
      ),
    },
    { id: 'anterior', titulo: 'Ejecutado año anterior', tipo: 'numero', valor: (f) => f.ejecutado_anio_anterior, render: (f) => (f.ejecutado_anio_anterior === null ? '—' : fmtBs(f.ejecutado_anio_anterior)) },
    { id: 'meta', titulo: 'Meta', tipo: 'numero', valor: (f) => f.meta_mensual, render: (f) => (f.meta_mensual === null ? '—' : fmtBs(f.meta_mensual)) },
    { id: 'ejecutado', titulo: 'Ejecutado', tipo: 'numero', barra: true, valor: (f) => f.ejecutado, render: (f) => (f.ejecutado === null ? '—' : fmtBs(f.ejecutado)) },
    {
      id: 'pct', titulo: '% ejecutado', tipo: 'numero', valor: (f) => f.cumplimiento_pct,
      render: (f) => (f.cumplimiento_pct === null
        ? '—'
        : (
          <span className={`mg-sem mg-sem--${f.semaforo.clave}`} data-semaforo={f.semaforo.clave}>
            <span aria-hidden="true">{f.semaforo.icono}</span>
            {fmtPct(f.cumplimiento_pct)}
            <span className="mg-sem__txt">{f.semaforo.texto}</span>
          </span>
        )),
    },
  ], []);

  const alClicTabla = (e) => {
    const fila = e.target.closest?.('tr');
    const marca = fila?.querySelector('[data-mes]');
    if (marca) setFiltros?.({ mes: String(marca.dataset.mes) });
  };

  const encabezado = (contexto) => (
    <EncabezadoVista
      pregunta="¿Estamos cumpliendo el objetivo de ingresos?"
      contexto={contexto}
      glosario={GLOSARIO_METAS}
      noAplicables={data?.filtros_no_aplicables}
    />
  );

  if (isLoading) {
    return (
      <div className="fa-vista">
        {encabezado('Cargando metas de ingresos.')}
        <Esqueleto nombre="metas de gestión" forma="bloque" alto={200} />
      </div>
    );
  }
  if (isError) {
    return (
      <div className="fa-vista">
        {encabezado(null)}
        <EstadoVacio titulo="No se pudieron cargar las metas" motivo="La consulta al servidor falló." accion="Vuelva a intentarlo en unos segundos." />
      </div>
    );
  }
  if (!data || data.gestion == null) {
    return (
      <div className="fa-vista">
        {encabezado(null)}
        <EstadoVacio titulo="Sin metas ni ejecución para mostrar" motivo={data?.motivo || 'La fuente no devolvió datos para esta gestión.'} accion="Cambie la gestión o revise la carga de la fuente." />
      </div>
    );
  }

  const g = data.gestion;
  const cerrado = data.ultimo_mes_cerrado;
  const contexto = cerrado
    ? `Gestión ${g}, meses cerrados hasta ${nombreMes(cerrado).toLowerCase()}. La meta a la fecha solo cuenta meses cerrados.`
    : `Gestión ${g}, todavía sin meses cerrados. La meta a la fecha solo cuenta meses cerrados.`;
  const avance = mesDeAvance(data);
  const rango = rangoMeses(data.meses_comparados);
  const nombreAvance = avance.mes
    ? `Avance de ${nombreMes(avance.mes).toLowerCase()}${data.mes_seleccionado ? '' : ' (último mes cerrado)'}`
    : 'Avance del mes';

  const tiles = [
    { nombre: `Ejecutado ${g - 1}`, valor: data.ejecutado_anio_anterior, unidad: 'moneda', decimales: 0 },
    // Sin comparación aquí: el total incluye el mes en curso y la variación comparable (solo meses cerrados) es su propio tile.
    { nombre: `Ejecutado ${g}`, valor: data.ejecutado, unidad: 'moneda', decimales: 0 },
    { nombre: 'Meta anual', valor: data.meta_anual, unidad: 'moneda', decimales: 0 },
    { nombre: '% de avance de la meta anual', valor: data.pct_avance_anual, unidad: 'porcentaje', decimales: 1 },
    { nombre: '% a la fecha (meses cerrados)', valor: data.pct_a_la_fecha, unidad: 'porcentaje', decimales: 1 },
    { nombre: nombreAvance, valor: avance.pct, unidad: 'porcentaje', decimales: 1 },
    { nombre: 'Variación interanual', valor: data.delta_interanual_pct, unidad: 'porcentaje', decimales: 1 },
  ];

  return (
    <div className="fa-vista">
      {encabezado(contexto)}

      <ul className="fa-tiles" aria-label="Indicadores de metas">
        {tiles.map((t, i) => <li key={t.nombre}><KpiTile {...t} indice={i} /></li>)}
      </ul>
      <p className="fa-nota">
        {rango
          ? `Variación interanual comparable: meses comparados ${rango}; el ejecutado de ${g} contra los mismos meses de ${g - 1}.`
          : 'Variación interanual: sin meses comparables todavía.'}
      </p>

      <section className="fa-bloque" aria-label="Meta frente a ejecutado acumulado">
        <div className="fa-bloque__titulo"><h3>Meta frente a ejecutado, acumulado por mes</h3></div>
        <p className="fa-nota">Los meses sin ejecutado no se dibujan; la meta acumulada cuenta los doce meses.</p>
        <Grafica serie={serie} isDark={isDark} />
      </section>

      <section className="fa-bloque" aria-label="Detalle mensual">
        <div className="fa-bloque__titulo"><h3>Detalle mensual</h3></div>
        <p className="fa-nota">Haga clic en un mes para resaltarlo y filtrar la vista. Verde desde 100 %, ámbar desde 85 %, rojo por debajo.</p>
        {/* La delegación cubre el clic en cualquier celda de la fila; el botón del mes da acceso por teclado. */}
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events */}
        <div className="mg-tabla fa-tabla-wrap" onClick={alClicTabla}>
          <TablaDensa nombre="Detalle mensual de metas" columnas={columnas} filas={filas} idFila={(f) => f.mes} tamPagina={12} nombreArchivo="metas_mensuales" />
        </div>
      </section>
      <p className="fa-nota">Fuente: {textoFuente(data.fuente)}</p>
    </div>
  );
}

