import React, { useMemo, useRef, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Line } from 'react-chartjs-2';
import '../admin/cmi/perspectiva/chartRegistro';
import { KpiTile, TablaDensa, EstadoVacio, Esqueleto, PanelLateral, formatearNumero } from '../../components/tablero';
import PrecisionTile from '../admin/cmi/prediccion/PrecisionTile';
import { useTheme } from '../../context/ThemeContext';
import forecastApi from '../../api/forecastApi';
import { getChartTokens } from '../admin/cmi/chartTheme';
import { conAlfa } from '../admin/cmi/drill/util';
import EncabezadoAcademico from './area/EncabezadoAcademico';
import { GLOSARIO_PROYECCION_ALUMNOS } from './proyeccion/glosarioProyeccionAlumnos';
import {
  HORIZONTES, AGREGACIONES, filtrosNoAplicables, construirSerie, filasProyeccion, precisionDe, sumaProyectada,
  tonoDecision, filtrarViabilidad, justificacionSegura,
} from './proyeccion/utilProyeccionAlumnos';
import './proyeccion/proyeccion-alumnos.css';

const CONTEXTO = 'Holt-Winters amortiguado (m = 12) sobre la demanda mensual; el modelo no se modifica en esta vista.';
const fmtN = (v) => (v === null || v === undefined ? '—' : formatearNumero(v, { unidad: 'numero', decimales: 0 }));
const rango = (a, b) => (a === null || b === null ? '—' : `${fmtN(a)} a ${fmtN(b)}`);
const textoAgregacion = (id) => AGREGACIONES.find((a) => a.id === id)?.texto ?? id;

function Segmento({ etiqueta, opciones, valor, onCambio }) {
  return (
    <div className="pa-grupo" role="group" aria-label={etiqueta}>
      <span>{etiqueta}</span>
      <div className="pa-segmento">
        {opciones.map((o) => (
          <button key={o.id} type="button" aria-pressed={valor === o.id} onClick={() => onCambio(o.id)}>{o.texto}</button>
        ))}
      </div>
    </div>
  );
}

function Grafica({ serie, agregacion, isDark }) {
  const { data, t } = useMemo(() => {
    const tk = getChartTokens(isDark);
    const linea = (label, d, color, extra = {}) => ({
      label, data: d, borderColor: color, backgroundColor: color, borderWidth: 2.5, pointRadius: 2, tension: 0.15, spanGaps: false, ...extra,
    });
    const banda = (label, d, fill) => ({
      label, data: d, borderColor: 'transparent', backgroundColor: conAlfa(tk.navy, 0.14), pointRadius: 0, borderWidth: 0, fill, spanGaps: false,
    });
    const ds = [
      banda('Banda IC 95 %', serie.icSuperior, '+1'),
      banda('IC 95 % inferior', serie.icInferior, false),
    ];
    if (!serie.segmentado) ds.push(linea('Inscritos históricos', serie.historico, tk.navy, { borderWidth: 3 }));
    ds.push(linea(`Proyección Holt-Winters (${textoAgregacion(agregacion)})`, serie.proyectado, tk.navy, { borderDash: [6, 4], pointRadius: 3 }));
    if (serie.ols) {
      ds.push(linea('Tendencia lineal, descriptiva', serie.ols, tk.gold, { borderWidth: 1.8, borderDash: [2, 3], pointRadius: 0 }));
    }
    return { t: tk, data: { labels: serie.etiquetas, datasets: ds } };
  }, [serie, agregacion, isDark]);
  const options = useMemo(() => ({
    responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { position: 'top', labels: { color: t.muted, boxWidth: 18, font: { size: 11 }, filter: (i) => !/inferior/.test(i.text) } },
      tooltip: {
        backgroundColor: t.tooltipBg, titleColor: t.tooltipText, bodyColor: t.tooltipText, padding: 10,
        callbacks: { label: (c) => `${c.dataset.label}: ${fmtN(c.parsed.y)}` },
      },
    },
    scales: {
      x: { grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 } } },
      y: { beginAtZero: true, grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 }, callback: (v) => fmtN(v) } },
    },
  }), [t]);
  return (
    <div className="fa-chart pa-grafica" role="img" aria-label="Inscritos históricos, proyección Holt-Winters con banda de confianza de 95 % y tendencia lineal descriptiva">
      <Line data={data} options={options} />
    </div>
  );
}

function PanelViabilidad({ abierto, onCerrar, disparadorRef, lista, motivoVacio }) {
  const [texto, setTexto] = useState('');
  const filas = useMemo(() => filtrarViabilidad(lista, texto), [lista, texto]);
  const columnas = useMemo(() => [
    { id: 'programa', titulo: 'Programa', tipo: 'texto', valor: (f) => f.programa },
    { id: 'tipo', titulo: 'Tipo', tipo: 'texto', valor: (f) => f.tipo },
    { id: 'historico', titulo: 'Inscritos históricos', tipo: 'numero', valor: (f) => f.total_historico, render: (f) => fmtN(f.total_historico) },
    { id: 'cagr', titulo: 'Crecimiento anual (CAGR)', tipo: 'numero', valor: (f) => f.cagr_pct, render: (f) => (f.cagr_pct == null ? '—' : formatearNumero(f.cagr_pct, { unidad: 'porcentaje', decimales: 1 })) },
    { id: 'proy', titulo: 'Proyección a 6 meses', tipo: 'numero', barra: true, valor: (f) => f.proyeccion_6m, render: (f) => fmtN(f.proyeccion_6m) },
    {
      id: 'decision', titulo: 'Recomendación', tipo: 'texto', valor: (f) => f.decision_sugerida,
      render: (f) => { const d = tonoDecision(f.badge_color); return <span className={`pa-decision pa-decision--${d.tono}`}><span aria-hidden="true">{d.glifo}</span> {f.decision_sugerida}</span>; },
    },
  ], []);
  return (
    <PanelLateral abierto={abierto} onCerrar={onCerrar} titulo="Viabilidad por programa" disparadorRef={disparadorRef}>
      {lista.length === 0 ? (
        <EstadoVacio titulo="Sin programas para evaluar" motivo={motivoVacio} />
      ) : (
        <>
          <label className="pa-busqueda">
            Buscar programa
            <input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nombre o tipo de programa" />
          </label>
          <p className="fa-nota">{fmtN(filas.length)} de {fmtN(lista.length)} programas. La recomendación y su justificación las entrega la API; esta vista no las recalcula.</p>
          {filas.length > 0 ? (
            <TablaDensa
              nombre="Viabilidad por programa" columnas={columnas} filas={filas} idFila={(f) => f.programa} tamPagina={8}
              ordenInicial={{ id: 'proy', dir: 'desc' }} nombreArchivo="viabilidad_programas"
              expandible={(f) => (
                <div className="pa-detalle">
                  <p>{justificacionSegura(f.justificacion)}</p>
                  <dl>
                    <div><dt>Inscritos {f.anio_anterior}</dt><dd>{fmtN(f.inscritos_anio_anterior)}</dd></div>
                    <div><dt>Inscritos {f.anio_actual}</dt><dd>{fmtN(f.inscritos_anio_actual)}</dd></div>
                    <div><dt>Pendiente lineal</dt><dd>{f.tendencia_ols ?? '—'}</dd></div>
                  </dl>
                </div>
              )}
            />
          ) : (
            <EstadoVacio titulo="Ningún programa coincide" motivo="La búsqueda no encontró programas con ese texto." accion="Borre o cambie el texto de búsqueda." />
          )}
        </>
      )}
    </PanelLateral>
  );
}

export default function ProyeccionAlumnos({ filtros, activa } = {}) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [agregacion, setAgregacion] = useState('GLOBAL');
  const [horizonte, setHorizonte] = useState(6);
  const [panel, setPanel] = useState(false);
  const disparadorRef = useRef(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['academic', 'proyeccion-alumnos', agregacion, horizonte],
    queryFn: async () => {
      const [macro, especifico] = await Promise.all([
        forecastApi.getAnaliticaPredictivaMacro(horizonte),
        forecastApi.getForecastAlumnos(agregacion, horizonte),
      ]);
      return { macro, especifico: especifico?.data ?? null };
    },
    staleTime: 60_000,
    gcTime: 300_000,
    placeholderData: keepPreviousData,
    enabled: activa !== false,
  });

  const macro = data?.macro ?? null;
  const c1 = macro?.caso1_demanda_global ?? null;
  const especifico = data?.especifico ?? null;
  const noAplicables = useMemo(() => filtrosNoAplicables(filtros), [filtros]);
  const serie = useMemo(() => construirSerie(c1, especifico, agregacion), [c1, especifico, agregacion]);
  const filas = useMemo(() => filasProyeccion(c1, especifico, agregacion), [c1, especifico, agregacion]);
  const precision = precisionDe(c1, especifico, agregacion);
  const total = sumaProyectada(filas);
  const viabilidad = macro?.caso2_demanda_programa?.matriz_viabilidad ?? [];

  const columnas = useMemo(() => [
    { id: 'periodo', titulo: 'Periodo', tipo: 'texto', valor: (f) => f.periodo, render: (f) => f.etiqueta },
    { id: 'proyectado', titulo: 'Alumnos proyectados', tipo: 'numero', barra: true, valor: (f) => f.proyectado, render: (f) => fmtN(f.proyectado) },
    { id: 'ic95', titulo: 'IC 95 % (inferior a superior)', tipo: 'texto', valor: (f) => rango(f.inferior, f.superior), render: (f) => rango(f.inferior, f.superior) },
  ], []);

  const encabezado = (contexto) => (
    <EncabezadoAcademico
      pregunta="¿Cuántos alumnos esperamos en los próximos meses?"
      contexto={contexto}
      glosario={GLOSARIO_PROYECCION_ALUMNOS}
      noAplicables={noAplicables}
      acciones={(
        <div className="pa-controles">
          <Segmento etiqueta="Programas" opciones={AGREGACIONES} valor={agregacion} onCambio={setAgregacion} />
          <Segmento etiqueta="Horizonte (meses)" opciones={HORIZONTES.map((h) => ({ id: h, texto: String(h) }))} valor={horizonte} onCambio={setHorizonte} />
        </div>
      )}
    />
  );

  if (isLoading) {
    return (
      <div className="fa-vista">
        {encabezado('Cargando la proyección.')}
        <Esqueleto nombre="proyección de alumnos" forma="bloque" alto={200} />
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

  if (!serie) {
    const motivo = agregacion === 'GLOBAL'
      ? (macro?.sin_datos?.caso1 || 'La fuente no devolvió inscripciones para proyectar.')
      : (especifico?.mensaje || 'La fuente no devolvió proyecciones para este tipo de programa.');
    return (
      <div className="fa-vista">
        {encabezado(CONTEXTO)}
        <EstadoVacio titulo="Sin proyección para mostrar" motivo={motivo} accion="Revise la carga de la fuente." />
      </div>
    );
  }

  return (
    <div className="fa-vista">
      {encabezado(CONTEXTO)}

      <ul className="pa-tiles" aria-label="Indicadores de la proyección">
        <li>
          <PrecisionTile mape={precision.mape} rmse={precision.rmse} unidadRmse="alumnos por mes" motivo={precision.motivo} />
        </li>
        <li>
          <KpiTile nombre={`Alumnos proyectados (suma de los ${fmtN(filas.length)} meses)`} valor={total} unidad="numero" decimales={0} indice={1} />
        </li>
      </ul>

      <section className="fa-bloque" aria-label="Histórico y proyección">
        <div className="fa-bloque__titulo"><h3>Inscritos históricos y proyección mensual</h3></div>
        <p className="fa-nota">
          La banda sombreada es el IC 95 %.
          {serie.segmentado
            ? ' La API no entrega la historia por tipo de programa: se dibuja solo la proyección.'
            : ' La recta punteada es la tendencia lineal, descriptiva: resume la serie, no proyecta.'}
        </p>
        <Grafica serie={serie} agregacion={agregacion} isDark={isDark} />
        {!serie.segmentado && c1?.pendiente_ols_mes != null && (
          <p className="fa-nota">Tendencia lineal: {formatearNumero(c1.pendiente_ols_mes, { unidad: 'numero', decimales: 1 })} alumnos por mes.</p>
        )}
      </section>

      <section className="fa-bloque" aria-label="Tabla de proyección">
        <div className="fa-bloque__titulo"><h3>Proyección por mes</h3></div>
        <div className="fa-tabla-wrap">
          <TablaDensa nombre="Proyección de alumnos por mes" columnas={columnas} filas={filas} idFila={(f) => f.periodo} tamPagina={12} nombreArchivo="proyeccion_alumnos" />
        </div>
      </section>

      <section className="fa-bloque" aria-label="Viabilidad por programa">
        <div className="fa-bloque__titulo"><h3>Viabilidad de la oferta</h3></div>
        <p className="fa-nota">Recomendación por programa según demanda histórica, crecimiento y proyección a 6 meses.</p>
        <button type="button" ref={disparadorRef} className="pa-boton" onClick={() => setPanel(true)}>Ver viabilidad por programa</button>
      </section>
      <PanelViabilidad
        abierto={panel} onCerrar={() => setPanel(false)} disparadorRef={disparadorRef} lista={viabilidad}
        motivoVacio={macro?.sin_datos?.caso2 || 'La API no devolvió programas para evaluar.'}
      />
    </div>
  );
}
