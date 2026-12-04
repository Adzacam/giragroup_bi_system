import React, { useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Line } from 'react-chartjs-2';
import '../admin/cmi/perspectiva/chartRegistro';
import { KpiTile, TablaDensa, EstadoVacio, Esqueleto, formatearNumero } from '../../components/tablero';
import PrecisionTile from '../admin/cmi/prediccion/PrecisionTile';
import { useTheme } from '../../context/ThemeContext';
import forecastApi from '../../api/forecastApi';
import { getChartTokens } from '../admin/cmi/chartTheme';
import { conAlfa } from '../admin/cmi/drill/util';
import EncabezadoVista from './area/EncabezadoVista';
import { GLOSARIO_PROYECCION } from './proyeccion/glosarioProyeccion';
import {
  HORIZONTES, GRANULARIDADES, filtrosNoAplicables, seriesMensuales, filasProyeccion, seriesAnuales,
  sumaProyectada, fraseCumplimiento,
} from './proyeccion/utilProyeccion';
import './proyeccion/proyeccion.css';

const fmtBs = (v) => formatearNumero(v, { unidad: 'moneda', decimales: 0 });
const bsONada = (v) => (v === null || v === undefined ? '—' : fmtBs(v));
const rango = (a, b) => (a === null || b === null ? '—' : `${fmtBs(a)} a ${fmtBs(b)}`);
const MOTIVO_MAPE = 'La API no entrega MAPE para el pronóstico de ingresos; se muestra el RMSE que reporta el modelo.';

function Grafica({ serie, isDark }) {
  const { data, t } = useMemo(() => {
    const tk = getChartTokens(isDark);
    const linea = (label, d, color, extra = {}) => ({
      label, data: d, borderColor: color, backgroundColor: color, borderWidth: 2.5, pointRadius: 2, tension: 0.15, spanGaps: false, ...extra,
    });
    const banda = (label, d, color, alfa, fill) => ({
      label, data: d, borderColor: 'transparent', backgroundColor: conAlfa(color, alfa), pointRadius: 0, borderWidth: 0, fill, spanGaps: false,
    });
    const ds = [];
    if (serie.hayIc95) {
      ds.push(banda('Banda IC 95 %', serie.ic95Upper, tk.navy, 0.12, '+1'));
      ds.push(banda('IC 95 % inferior', serie.ic95Lower, tk.navy, 0.12, false));
    }
    if (serie.hayIc80) {
      ds.push(banda('Banda IC 80 %', serie.ic80Upper, tk.navy, 0.25, '+1'));
      ds.push(banda('IC 80 % inferior', serie.ic80Lower, tk.navy, 0.25, false));
    }
    ds.push(linea('Ejecutado', serie.ejecutado, tk.navy, { borderWidth: 3, pointRadius: 3 }));
    ds.push(linea('Meta de catálogo', serie.meta, tk.gold, { borderDash: [6, 4], pointRadius: 0, borderWidth: 2 }));
    ds.push(linea('Proyección Holt-Winters', serie.proyectado, tk.navy, { borderDash: [6, 4], pointRadius: 3 }));
    return { t: tk, data: { labels: serie.etiquetas, datasets: ds } };
  }, [serie, isDark]);
  const options = useMemo(() => ({
    responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { position: 'top', labels: { color: t.muted, boxWidth: 18, font: { size: 11 }, filter: (i) => !/inferior/.test(i.text) } },
      tooltip: {
        backgroundColor: t.tooltipBg, titleColor: t.tooltipText, bodyColor: t.tooltipText, padding: 10,
        callbacks: { label: (c) => `${c.dataset.label}: ${fmtBs(c.parsed.y)}` },
      },
    },
    scales: {
      x: { grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 } } },
      y: { beginAtZero: true, grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 }, callback: (v) => formatearNumero(v, { unidad: 'numero', decimales: 0 }) } },
    },
  }), [t]);
  return (
    <div className="fa-chart pf-grafica" role="img" aria-label="Ejecutado, meta de catálogo y proyección Holt-Winters con bandas de confianza">
      <Line data={data} options={options} />
    </div>
  );
}

function GraficaAnual({ serie, isDark }) {
  const { data, t } = useMemo(() => {
    const tk = getChartTokens(isDark);
    return {
      t: tk,
      data: {
        labels: serie.etiquetas,
        datasets: [
          { label: 'Ingreso anual ejecutado', data: serie.historico, borderColor: tk.navy, backgroundColor: tk.navy, borderWidth: 3, pointRadius: 4, spanGaps: false },
          { label: 'Tendencia OLS (indicativa)', data: serie.ols, borderColor: tk.gold, backgroundColor: tk.gold, borderWidth: 2, borderDash: [6, 4], pointRadius: 4, spanGaps: false },
        ],
      },
    };
  }, [serie, isDark]);
  const options = useMemo(() => ({
    responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { position: 'top', labels: { color: t.muted, boxWidth: 18, font: { size: 11 } } },
      tooltip: { backgroundColor: t.tooltipBg, titleColor: t.tooltipText, bodyColor: t.tooltipText, padding: 10, callbacks: { label: (c) => `${c.dataset.label}: ${fmtBs(c.parsed.y)}` } },
    },
    scales: {
      x: { grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 } } },
      y: { beginAtZero: true, grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 }, callback: (v) => formatearNumero(v, { unidad: 'numero', decimales: 0 }) } },
    },
  }), [t]);
  return (
    <div className="fa-chart pf-grafica" role="img" aria-label="Ingreso anual ejecutado y tendencia OLS indicativa">
      <Line data={data} options={options} />
    </div>
  );
}

function Segmento({ etiqueta, opciones, valor, onCambio }) {
  return (
    <div className="pf-grupo" role="group" aria-label={etiqueta}>
      <span>{etiqueta}</span>
      <div className="pf-segmento">
        {opciones.map((o) => (
          <button key={o.id} type="button" aria-pressed={valor === o.id} onClick={() => onCambio(o.id)}>{o.texto}</button>
        ))}
      </div>
    </div>
  );
}

export default function ProyeccionFinanciera({ filtros, activa }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [horizonte, setHorizonte] = useState(6);
  const [granularidad, setGranularidad] = useState('MENSUAL');

  const { data, isLoading, isError } = useQuery({
    queryKey: ['finance', 'proyeccion-financiera', horizonte, granularidad],
    queryFn: async () => {
      const macro = await forecastApi.getAnaliticaPredictivaMacro(horizonte);
      const metas = granularidad === 'MENSUAL'
        ? macro?.caso3_metas_mensuales
        : await forecastApi.getForecastMetas(granularidad, horizonte);
      return { macroData: macro, metasForecast: metas?.data || metas };
    },
    staleTime: 60_000,
    gcTime: 300_000,
    placeholderData: keepPreviousData,
    enabled: activa !== false,
  });

  const macro = data?.macroData ?? null;
  const c3 = macro?.caso3_metas_mensuales ?? null;
  const c4 = macro?.caso4_metas_anuales ?? null;
  const metasAnual = granularidad === 'ANUAL' ? data?.metasForecast : null;
  const esAnual = granularidad === 'ANUAL';

  const serie = useMemo(() => (c3 ? seriesMensuales(c3) : null), [c3]);
  const filas = useMemo(() => filasProyeccion(c3?.proyecciones_hw), [c3]);
  const serieAnual = useMemo(() => seriesAnuales(c4, metasAnual), [c4, metasAnual]);
  const filasAnual = useMemo(() => {
    const proy = (metasAnual?.proyecciones?.length ? metasAnual.proyecciones : c4?.proyecciones_ols) || [];
    return proy.map((p) => ({
      periodo: String(p.periodo), proyectado: p.monto_proyectado_bs ?? null,
      min: p.ic_lower ?? null, max: p.ic_upper ?? null,
    }));
  }, [metasAnual, c4]);

  const noAplicables = useMemo(() => filtrosNoAplicables(filtros), [filtros]);

  const columnas = useMemo(() => [
    { id: 'periodo', titulo: 'Periodo', tipo: 'texto', valor: (f) => f.etiqueta },
    { id: 'proyectado', titulo: 'Proyectado (Bs)', tipo: 'numero', barra: true, valor: (f) => f.proyectado, render: (f) => bsONada(f.proyectado) },
    { id: 'ic80', titulo: 'IC 80 % (Bs)', tipo: 'texto', valor: (f) => rango(f.ic80Lower, f.ic80Upper), render: (f) => rango(f.ic80Lower, f.ic80Upper) },
    { id: 'ic95', titulo: 'IC 95 % (Bs)', tipo: 'texto', valor: (f) => rango(f.ic95Lower, f.ic95Upper), render: (f) => rango(f.ic95Lower, f.ic95Upper) },
  ], []);
  const columnasAnual = useMemo(() => [
    { id: 'periodo', titulo: 'Año', tipo: 'texto', valor: (f) => f.periodo },
    { id: 'proyectado', titulo: 'Tendencia OLS (Bs)', tipo: 'numero', barra: true, valor: (f) => f.proyectado, render: (f) => bsONada(f.proyectado) },
    { id: 'banda', titulo: 'Banda indicativa (Bs)', tipo: 'texto', valor: (f) => rango(f.min, f.max), render: (f) => rango(f.min, f.max) },
  ], []);

  const encabezado = (contexto) => (
    <EncabezadoVista
      pregunta="¿Cuánto vamos a recaudar en los próximos meses?"
      contexto={contexto}
      glosario={GLOSARIO_PROYECCION}
      noAplicables={noAplicables}
      acciones={(
        <div className="pf-controles">
          <Segmento etiqueta="Horizonte (meses)" opciones={HORIZONTES.map((h) => ({ id: h, texto: String(h) }))} valor={horizonte} onCambio={setHorizonte} />
          <Segmento etiqueta="Granularidad" opciones={GRANULARIDADES} valor={granularidad} onCambio={setGranularidad} />
        </div>
      )}
    />
  );
  const CONTEXTO = 'Holt-Winters amortiguado sobre los ingresos mensuales; el modelo no se modifica en esta vista.';

  if (isLoading) {
    return (
      <div className="fa-vista">
        {encabezado('Cargando la proyección.')}
        <Esqueleto nombre="proyección financiera" forma="bloque" alto={200} />
      </div>
    );
  }
  if (isError) {
    return (
      <div className="fa-vista">
        {encabezado(null)}
        <EstadoVacio titulo="No se pudo cargar la proyección" motivo="La consulta al servidor falló." accion="Vuelva a intentarlo en unos segundos." />
      </div>
    );
  }

  if (esAnual) {
    const nota = metasAnual?.nota_metodologica ?? c4?.nota_metodologica ?? null;
    const banda = c4?.banda_ols_indicativa;
    return (
      <div className="fa-vista">
        {encabezado('Tendencia lineal OLS sobre los ingresos anuales; es solo descriptiva.')}
        <section className="fa-bloque" aria-label="Tendencia anual">
          <div className="fa-bloque__titulo">
            <h3>Tendencia anual</h3>
            <span className="pf-marca">indicativa — solo descriptiva (N = 3)</span>
          </div>
          {nota && <p className="pf-nota-metodo">{nota}</p>}
          {serieAnual
            ? <GraficaAnual serie={serieAnual} isDark={isDark} />
            : <EstadoVacio titulo="Sin serie anual para mostrar" motivo={macro?.sin_datos?.caso4 || nota || 'La fuente no devolvió ingresos anuales.'} />}
          {banda && (
            <p className="fa-nota">Banda indicativa de ±{formatearNumero(banda.porcentaje_tolerancia, { unidad: 'numero', decimales: 0 })} %: {rango(banda.min_bs ?? null, banda.max_bs ?? null)}. No es un intervalo de confianza.</p>
          )}
        </section>
        {filasAnual.length > 0 && (
          <section className="fa-bloque" aria-label="Detalle anual">
            <div className="fa-bloque__titulo"><h3>Proyección anual</h3></div>
            <div className="fa-tabla-wrap">
              <TablaDensa nombre="Proyección anual OLS" columnas={columnasAnual} filas={filasAnual} idFila={(f) => f.periodo} tamPagina={10} nombreArchivo="proyeccion_anual" />
            </div>
          </section>
        )}
      </div>
    );
  }

  if (!c3 || !serie) {
    return (
      <div className="fa-vista">
        {encabezado(CONTEXTO)}
        <EstadoVacio titulo="Sin proyección para mostrar" motivo={macro?.sin_datos?.caso3 || 'La fuente no devolvió ingresos mensuales para proyectar.'} accion="Revise la carga de la fuente." />
      </div>
    );
  }

  const mes = c3.mes_actual;
  const frase = fraseCumplimiento(mes);
  const total = sumaProyectada(c3.proyecciones_hw);
  const nMeses = c3.proyecciones_hw?.length ?? 0;

  return (
    <div className="fa-vista">
      {encabezado(CONTEXTO)}

      <ul className="pf-tiles" aria-label="Indicadores de la proyección">
        <li><PrecisionTile mape={null} rmse={c3.rmse} unidadRmse="Bs" motivo={MOTIVO_MAPE} /></li>
        <li>
          <KpiTile nombre={`Total proyectado (suma de los ${nMeses} meses proyectados)`} valor={total} unidad="moneda" decimales={0} indice={1} />
        </li>
      </ul>

      <section className="fa-bloque" aria-label="Proyección frente a la meta del mes">
        <div className="fa-bloque__titulo"><h3>Proyección frente a la meta del mes</h3></div>
        {mes ? (
          <>
            {frase && <p className={`pf-frase pf-frase--${frase.tono}`}>{frase.texto}</p>}
            <dl className="pf-datos">
              <div><dt>Meta del mes</dt><dd>{bsONada(mes.meta_mes_bs ?? null)}</dd></div>
              <div><dt>Cierre proyectado</dt><dd>{bsONada(mes.cierre_proyectado_hw_bs ?? null)}</dd></div>
              <div><dt>IC 95 % del cierre</dt><dd>{rango(mes.ic_lower_95 ?? null, mes.ic_upper_95 ?? null)}</dd></div>
              <div><dt>Cumplimiento proyectado</dt><dd>{mes.cumplimiento_proyectado_pct == null ? '—' : formatearNumero(mes.cumplimiento_proyectado_pct, { unidad: 'porcentaje', decimales: 1 })}</dd></div>
            </dl>
          </>
        ) : (
          <EstadoVacio titulo="Sin comparación con la meta del mes" motivo={c3.mensaje_pronostico || 'La fuente no devolvió el mes de referencia.'} />
        )}
      </section>

      <section className="fa-bloque" aria-label="Ejecutado, meta y proyección">
        <div className="fa-bloque__titulo"><h3>Ejecutado, meta y proyección mensual</h3></div>
        <p className="fa-nota">La banda más marcada es el IC 80 %; la tenue, el IC 95 %. Los meses sin ejecutado no se dibujan.</p>
        <Grafica serie={serie} isDark={isDark} />
      </section>

      <section className="fa-bloque" aria-label="Tabla de proyección">
        <div className="fa-bloque__titulo"><h3>Proyección por mes</h3></div>
        {filas.length > 0 ? (
          <div className="fa-tabla-wrap">
            <TablaDensa nombre="Proyección mensual" columnas={columnas} filas={filas} idFila={(f) => f.periodo} tamPagina={12} nombreArchivo="proyeccion_mensual" />
          </div>
        ) : (
          <EstadoVacio titulo="Sin meses proyectados" motivo={c3.mensaje_pronostico || 'El modelo no devolvió proyecciones.'} />
        )}
      </section>
    </div>
  );
}
