import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar } from 'react-chartjs-2';
import './chartRegistro';
import { BarraApilada100, TopNBarras, EstadoVacio, formatearNumero } from '../../../../components/tablero';
import { CHART_PLUGINS_V2 } from '../../../../v2/motion/chartAnimationsV2';
import ChartRevealV2 from '../../../../v2/motion/ChartRevealV2';
import { buildChartOptions } from '../chartTheme';
import Embudo from './Embudo';
import perspectivaApi from './perspectivaApi';
import { metaEjecutadoMensual, embudoCaptacion, peoresPreguntas } from './util';
import './perspectiva.css';

const fmtBs = (v) => formatearNumero(v, { unidad: 'moneda', decimales: 0 });
const fmtPct = (v) => formatearNumero(v, { unidad: 'porcentaje' });

function Bloque({ titulo, nota, children }) {
  return (
    <article className="cmi-card cmi-ov-card pv-bloque" data-bloque={titulo}>
      <div className="pv-bloque-titulo">
        <h3>{titulo}</h3>
      </div>
      {nota && <p className="pv-nota">{nota}</p>}
      {children}
    </article>
  );
}

function Cargando() {
  return <div className="cmi-pred-empty" role="status">Cargando serie analítica...</div>;
}

function Grafico({ data, options }) {
  return (
    <div className="pv-chart">
      <ChartRevealV2>
        <Bar data={data} options={options} plugins={CHART_PLUGINS_V2} />
      </ChartRevealV2>
    </div>
  );
}

// ───────────── Financiera ─────────────
function MetaVsEjecutado({ filas, cargando, tokens, isDark }) {
  const meses = useMemo(() => metaEjecutadoMensual(filas), [filas]);
  const opts = useMemo(() => buildChartOptions(isDark, {
    plugins: {
      tooltip: {
        callbacks: {
          label: (c) => (c.dataset.yAxisID === 'y1'
            ? `${c.dataset.label}: ${fmtPct(c.parsed.y)}`
            : `${c.dataset.label}: ${fmtBs(c.parsed.y)}`),
          afterBody: (items) => {
            const m = meses?.[items[0]?.dataIndex];
            return m && m.meta && m.ejecutado != null ? `Avance del mes: ${fmtPct((m.ejecutado / m.meta) * 100)}` : '';
          },
        },
      },
    },
    scales: {
      x: { grid: { color: tokens.grid }, ticks: { color: tokens.muted, font: { size: 10 } } },
      y: { grid: { color: tokens.grid }, ticks: { color: tokens.muted, font: { size: 10 }, callback: (v) => fmtBs(v) } },
      y1: { position: 'right', min: 0, grid: { drawOnChartArea: false }, ticks: { color: tokens.muted, font: { size: 10 }, callback: (v) => `${v} %` } },
    },
  }), [isDark, tokens, meses]);

  let cuerpo;
  if (cargando) cuerpo = <Cargando />;
  else if (!meses) {
    cuerpo = <EstadoVacio titulo="Sin metas ni ejecución mensual" motivo="La fuente no tiene metas mensuales registradas para esta gestión." accion="Cargar las metas de la gestión en la fuente de planificación." />;
  } else {
    cuerpo = (
      <Grafico
        options={opts}
        data={{
          labels: meses.map((m) => m.nombre),
          datasets: [
            { type: 'bar', label: 'Meta mensual', data: meses.map((m) => m.meta), backgroundColor: tokens.metaBarBg, borderRadius: 6, yAxisID: 'y' },
            { type: 'bar', label: 'Ejecutado', data: meses.map((m) => m.ejecutado), backgroundColor: tokens.gold, borderRadius: 6, yAxisID: 'y' },
            { type: 'line', label: '% de avance acumulado', data: meses.map((m) => m.acumPct), borderColor: tokens.navy, backgroundColor: tokens.navy, pointRadius: 3, tension: 0.25, spanGaps: false, yAxisID: 'y1' },
          ],
        }}
      />
    );
  }
  return (
    <Bloque titulo="Meta vs. ejecutado mensual"
      nota="Suma de programas y techos cerrados. El % acumulado cuenta solo los meses con ejecución registrada.">
      {cuerpo}
    </Bloque>
  );
}

function CarteraPorEstado({ filas, cargando }) {
  const items = useMemo(() => {
    const campos = [['Estudiantes', 'n_estudiantes'], ['Deuda (Bs)', 'deuda_bs'], ['Pagado (Bs)', 'pagado_bs']];
    return campos.map(([nombre, campo]) => ({
      nombre,
      tramos: (filas || []).filter((r) => Number(r[campo]) > 0).map((r) => ({ nombre: r.estado_cartera, valor: Number(r[campo]) })),
    })).filter((it) => it.tramos.length > 0);
  }, [filas]);
  return (
    <Bloque titulo="Cartera por estado" nota="Cada fila suma 100 % de su propio total (estudiantes, deuda o pagado). Las partes sin dato no se cuentan.">
      {cargando ? <Cargando /> : !items.length ? (
        <EstadoVacio titulo="Sin cartera registrada" motivo="No hay registros de cartera para esta gestión." />
      ) : (
        <>
          <BarraApilada100 nombre="Distribución de la cartera" items={items} />
          <div className="pv-tabla-wrap"><table className="cmi-table pv-tabla">
            <caption className="sr-only">Valores absolutos de la cartera por estado</caption>
            <thead><tr><th scope="col">Estado</th><th scope="col" className="num-col">Estudiantes</th><th scope="col" className="num-col">Deuda</th><th scope="col" className="num-col">Pagado</th></tr></thead>
            <tbody>
              {filas.map((r) => (
                <tr key={r.estado_cartera}>
                  <th scope="row">{r.estado_cartera}</th>
                  <td className="num-col">{formatearNumero(r.n_estudiantes)}</td>
                  <td className="num-col">{r.deuda_bs == null ? 'Sin dato' : fmtBs(r.deuda_bs)}</td>
                  <td className="num-col">{r.pagado_bs == null ? 'Sin dato' : fmtBs(r.pagado_bs)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </>
      )}
    </Bloque>
  );
}

// ───────────── Clientes ─────────────
function CaptacionEmbudo({ mensual, cobertura, cargando }) {
  const emb = useMemo(() => embudoCaptacion(mensual), [mensual]);
  const cob = (cobertura || [])[0];
  const nota = cob ? `Cobertura: ${cob.meses_con_dato} de ${cob.meses_gestion} meses (${cob.desde} a ${cob.hasta}).` : null;
  let cuerpo;
  if (cargando) cuerpo = <Cargando />;
  else if (!(mensual || []).length) {
    cuerpo = <EstadoVacio titulo="Sin captación comprobable" motivo="La fuente no registra captación mensual para esta gestión." />;
  } else if (!emb.hayLeads) {
    cuerpo = <EstadoVacio titulo="Sin interesados registrados" motivo="La fuente no tiene interesados (leads) registrados en esta gestión, por eso no se puede calcular el embudo ni la conversión." accion="Registrar los interesados del periodo en la fuente de captación." />;
  } else {
    cuerpo = <Embudo nombre="Embudo de captación" etapas={[{ nombre: 'Interesados', valor: emb.leads }, { nombre: 'Inscritos', valor: emb.inscritos }]} conversion={emb.conversion} />;
  }
  return <Bloque titulo="Captación: de interesados a inscritos" nota={nota}>{cuerpo}</Bloque>;
}

function TopProgramas({ filas, cargando }) {
  const items = useMemo(() => (filas || []).map((r) => ({ nombre: r.programa, valor: r.inscritos })), [filas]);
  return (
    <Bloque titulo="Programas con más inscritos" nota="Nombre completo del programa y número de inscritos en la gestión.">
      {cargando ? <Cargando /> : !items.length
        ? <EstadoVacio titulo="Sin inscripciones por programa" motivo="No hay inscripciones por programa en esta gestión." />
        : <TopNBarras nombre="Inscritos por programa" items={items} n={10} />}
    </Bloque>
  );
}

// ───────────── Procesos internos ─────────────
function CalidadPorFuente({ filas, cargando, tokens, isDark }) {
  const opts = useMemo(() => buildChartOptions(isDark, {
    plugins: {
      tooltip: {
        callbacks: {
          label: (c) => {
            const r = filas?.[c.dataIndex];
            const pct = r?.registros > 0 ? ` (${fmtPct((c.parsed.y / r.registros) * 100)} de los registros)` : '';
            return `${c.dataset.label}: ${formatearNumero(c.parsed.y)}${pct}`;
          },
          afterBody: (items) => {
            const r = filas?.[items[0]?.dataIndex];
            return r?.confianza_media_pct != null ? `Confianza media: ${fmtPct(r.confianza_media_pct)}` : 'Confianza media: sin dato';
          },
        },
      },
    },
  }), [isDark, filas]);
  return (
    <Bloque titulo="Calidad de datos por fuente"
      nota="Registros que pasaron directo a la base y registros enviados a revisión humana, por tipo de fuente.">
      {cargando ? <Cargando /> : !(filas || []).length ? (
        <EstadoVacio titulo="Sin documentos procesados" motivo="DataOps no tiene documentos procesados." accion="Cargar y procesar documentos en DataOps." />
      ) : (
        <Grafico
          options={opts}
          data={{
            labels: filas.map((r) => r.tipo_fuente),
            datasets: [
              { label: 'Consolidado directo', data: filas.map((r) => r.consolidado_directo ?? 0), backgroundColor: tokens.ok, borderRadius: 6 },
              { label: 'Revisión humana', data: filas.map((r) => r.revision_hitl ?? 0), backgroundColor: tokens.gold, borderRadius: 6 },
            ],
          }}
        />
      )}
    </Bloque>
  );
}

function AlertasPorRegla() {
  const q = useQuery({ queryKey: ['cmi', 'persp-alertas-regla'], queryFn: perspectivaApi.getAlertasPorRegla, staleTime: 60_000 });
  const items = useMemo(() => (q.data?.reglas_resumen || []).map((r) => ({ nombre: r.etiqueta || r.motivo, valor: r.n })), [q.data]);
  let cuerpo;
  if (q.isLoading) cuerpo = <Cargando />;
  else if (q.isError) cuerpo = <EstadoVacio titulo="No se pudieron leer las alertas" motivo="La bandeja de revisión de DataOps no respondió." accion="Reintentar en unos minutos." />;
  else if (!items.length) cuerpo = <EstadoVacio titulo="Sin alertas pendientes" motivo="No hay casos pendientes en la bandeja de revisión." />;
  else cuerpo = <TopNBarras nombre="Casos pendientes por regla" items={items} n={8} />;
  return (
    <Bloque titulo="Alertas por regla de validación"
      nota={q.data ? `${formatearNumero(q.data.total_casos)} casos pendientes hoy en la bandeja de revisión. Es el estado actual, no se filtra por gestión.` : 'Estado actual de la bandeja de revisión; no se filtra por gestión.'}>
      {cuerpo}
    </Bloque>
  );
}

// ───────────── Aprendizaje ─────────────
function EvaluacionDocente({ gestion }) {
  const q = useQuery({ queryKey: ['cmi', 'persp-docentes', gestion], queryFn: () => perspectivaApi.getEvaluacionDocente(gestion), staleTime: 60_000 });
  const peores = useMemo(() => peoresPreguntas(q.data?.por_pregunta, 8), [q.data]);
  const total = q.data?.por_pregunta?.length || 0;
  let cuerpo;
  if (q.isLoading) cuerpo = <Cargando />;
  else if (q.isError) cuerpo = <EstadoVacio titulo="No se pudo leer la evaluación docente" motivo="El servicio académico no respondió." accion="Reintentar en unos minutos." />;
  else if (!peores.length) cuerpo = <EstadoVacio titulo="Sin evaluación docente" motivo="No hay respuestas de evaluación con muestra suficiente en esta gestión." />;
  else cuerpo = <TopNBarras nombre="Satisfacción por pregunta (menores)" items={peores} n={8} unidad="porcentaje" color="var(--v2-tab-warn)" />;
  return (
    <Bloque titulo="Evaluación docente por pregunta"
      nota={q.data ? `Las ${peores.length} preguntas con menor satisfacción de ${total}. La fuente guarda el texto de cada pregunta, no un bloque temático. Satisfacción global: ${fmtPct(q.data.total?.pct_satisfaccion)}.` : 'La fuente guarda el texto de cada pregunta, no un bloque temático.'}>
      {cuerpo}
    </Bloque>
  );
}

const NIVELES = { SIN_ALERTA: 'Sin alerta', MODERADA: 'Riesgo moderado', ALTA: 'Riesgo alto', CRITICA: 'Riesgo crítico' };

function EstudiantesEnRiesgo({ filas, cargando, tokens, isDark }) {
  const total = (filas || []).reduce((s, r) => s + (Number(r.estudiantes) || 0), 0);
  const color = (n) => (n === 'SIN_ALERTA' ? tokens.ok : n === 'MODERADA' ? tokens.gold : tokens.bad);
  const opts = useMemo(() => buildChartOptions(isDark, {
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (c) => `${formatearNumero(c.parsed.y)} estudiantes (${fmtPct(total ? (c.parsed.y / total) * 100 : 0)})` } },
    },
  }), [isDark, total]);
  return (
    <Bloque titulo="Estudiantes en riesgo por nivel" nota="Nivel de prioridad de seguimiento académico en la gestión.">
      {cargando ? <Cargando /> : !(filas || []).length ? (
        <EstadoVacio titulo="Sin registros de riesgo" motivo="No hay registros de riesgo estudiantil para esta gestión." />
      ) : (
        <Grafico
          options={opts}
          data={{
            labels: filas.map((r) => NIVELES[r.nivel_prioridad] || r.nivel_prioridad),
            datasets: [{ label: 'Estudiantes', data: filas.map((r) => r.estudiantes), backgroundColor: filas.map((r) => color(r.nivel_prioridad)), borderRadius: 6 }],
          }}
        />
      )}
    </Bloque>
  );
}

/** Gráficas propias de cada perspectiva (V1.1-C5). */
export default function GraficasPerspectiva({ codigo, gestion, series, cargando, tokens, isDark }) {
  if (codigo === 'FINANCIERA') {
    return (
      <>
        <MetaVsEjecutado filas={series.metas_mensual} cargando={cargando} tokens={tokens} isDark={isDark} />
        <CarteraPorEstado filas={series.cartera_estado} cargando={cargando} />
      </>
    );
  }
  if (codigo === 'CLIENTES') {
    return (
      <>
        <CaptacionEmbudo mensual={series.captacion_mensual} cobertura={series.captacion_cobertura} cargando={cargando} />
        <TopProgramas filas={series.inscritos_programa} cargando={cargando} />
      </>
    );
  }
  if (codigo === 'PROCESOS_INTERNOS') {
    return (
      <>
        <CalidadPorFuente filas={series.dataops_documento} cargando={cargando} tokens={tokens} isDark={isDark} />
        <AlertasPorRegla />
      </>
    );
  }
  if (codigo === 'APRENDIZAJE') {
    return (
      <>
        <EvaluacionDocente gestion={gestion} />
        <EstudiantesEnRiesgo filas={series.riesgo_estudiante} cargando={cargando} tokens={tokens} isDark={isDark} />
      </>
    );
  }
  return null;
}
