import { textoFuente } from '../area/consultas';
import React, { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Bar } from 'react-chartjs-2';
import '../../admin/cmi/perspectiva/chartRegistro';
import { KpiTile, TablaDensa, TopNBarras, EstadoVacio, Esqueleto, formatearNumero } from '../../../components/tablero';
import { useTheme } from '../../../context/ThemeContext';
import { getChartTokens } from '../../admin/cmi/chartTheme';
import EncabezadoVista from '../area/EncabezadoVista';
import { consultas } from '../area/consultas';
import { GLOSARIO_CONVENIOS } from './glosarioRentabilidad';
import { topInstituciones, comparacionPorGestion } from './utilRentabilidad';
// Convenios responde su propia pregunta (no la del margen).
const PREGUNTA = '¿Cuántos inscritos y cuánto monto traen los convenios?';
import '../area/area.css';
import './rentabilidad.css';

const CONTEXTO = 'Convenios con instituciones: inscritos y monto acordado por institución y gestión, tal como los trae la fuente.';

function Comparacion({ comp, isDark }) {
  const datos = useMemo(() => {
    const t = getChartTokens(isDark);
    return {
      t,
      data: {
        labels: comp.instituciones,
        datasets: comp.series.map((s, i) => ({
          label: String(s.gestion), data: s.datos,
          backgroundColor: t.categorica[i % t.categorica.length], borderColor: t.categorica[i % t.categorica.length], borderWidth: 1,
        })),
      },
    };
  }, [comp, isDark]);
  const options = useMemo(() => {
    const { t } = datos;
    return {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top', labels: { color: t.muted, boxWidth: 14, font: { size: 11 } } },
        tooltip: {
          backgroundColor: t.tooltipBg, titleColor: t.tooltipText, bodyColor: t.tooltipText, padding: 10,
          callbacks: { label: (c) => `Gestión ${c.dataset.label}: ${formatearNumero(c.parsed.y, { unidad: 'numero', decimales: 0 })} inscritos` },
        },
      },
      scales: {
        x: { grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 } } },
        y: { beginAtZero: true, grid: { color: t.grid }, ticks: { color: t.muted, font: { size: 10 }, callback: (v) => formatearNumero(v, { unidad: 'numero', decimales: 0 }) } },
      },
    };
  }, [datos]);
  return (
    <div className="fa-chart rp-comparacion" role="img" aria-label="Inscritos por convenio de las instituciones con más inscritos, por gestión">
      <Bar data={datos.data} options={options} />
    </div>
  );
}

const columnas = [
  { id: 'institucion', titulo: 'Institución', tipo: 'texto' },
  { id: 'gestion', titulo: 'Gestión', tipo: 'numero', decimales: 0, render: (f) => String(f.gestion) },
  { id: 'n_inscritos', titulo: 'Inscritos', tipo: 'numero', decimales: 0, barra: true },
  { id: 'monto_convenio', titulo: 'Monto de convenio', tipo: 'numero', unidad: 'moneda', decimales: 2 },
  { id: 'n_programas', titulo: 'Programas', tipo: 'numero', decimales: 0 },
  { id: 'n_convenios', titulo: 'Convenios', tipo: 'numero', decimales: 0 },
];

export default function TechosConvenio({ params, activa }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const { data, isLoading, isError, error } = useQuery({ ...consultas.techos(params), enabled: activa !== false, placeholderData: keepPreviousData });
  const filas = useMemo(() => data?.por_institucion || [], [data]);
  const top = useMemo(() => topInstituciones(filas, 10), [filas]);
  const comp = useMemo(() => comparacionPorGestion(filas, 8), [filas]);

  const encabezado = (
    <EncabezadoVista pregunta={PREGUNTA} contexto={CONTEXTO} glosario={GLOSARIO_CONVENIOS} noAplicables={data?.filtros_no_aplicables} />
  );
  if (isLoading && !data) return <div className="fa-vista">{encabezado}<Esqueleto nombre="convenios" forma="bloque" /></div>;
  if (isError && !data) {
    const prohibido = error?.response?.status === 403;
    return (
      <div className="fa-vista">
        {encabezado}
        {prohibido
          ? <EstadoVacio titulo="Sin permiso para ver los convenios" motivo="Solo analista financiero y administración (decisión D-D1)" />
          : <EstadoVacio titulo="No se pudieron cargar los convenios" motivo="El servicio de convenios no respondió." accion="Vuelva a intentarlo en unos minutos." />}
      </div>
    );
  }
  if (!filas.length) {
    return (
      <div className="fa-vista">
        {encabezado}
        <EstadoVacio titulo="Sin convenios para mostrar" motivo="La fuente no trae convenios para estos filtros" accion="Quita filtros o cambia la gestión" />
      </div>
    );
  }
  const t = data?.total;
  return (
    <div className="fa-vista">
      {encabezado}
      <ul className="fa-tiles" aria-label="Indicadores de convenios">
        <li><KpiTile nombre="Inscritos por convenio" valor={t?.n_inscritos ?? null} unidad="numero" decimales={0} indice={0} /></li>
        <li><KpiTile nombre="Monto de convenios" valor={t?.monto_convenio ?? null} unidad="moneda" decimales={0} indice={1} /></li>
        <li><KpiTile nombre="Programas con convenio" valor={t?.n_programas ?? null} unidad="numero" decimales={0} indice={2} /></li>
        <li><KpiTile nombre="Convenios" valor={t?.n_convenios ?? null} unidad="numero" decimales={0} indice={3} /></li>
      </ul>

      <div className="fa-rejilla">
        <section className="fa-bloque" aria-label="Inscritos por institución">
          <div className="fa-bloque__titulo"><h3>Inscritos por institución</h3></div>
          <p className="fa-nota">Las diez instituciones con más inscritos, sumando todas las gestiones.</p>
          <TopNBarras nombre="Inscritos por institución" items={top} n={10} unidad="numero" decimales={0} />
        </section>
        <section className="fa-bloque" aria-label="Comparación por gestión">
          <div className="fa-bloque__titulo"><h3>Comparación por gestión</h3></div>
          <p className="fa-nota">Las ocho instituciones con más inscritos, una barra por gestión.</p>
          <Comparacion comp={comp} isDark={isDark} />
        </section>
      </div>

      <section className="fa-bloque" aria-label="Detalle por institución y gestión">
        <div className="fa-bloque__titulo"><h3>Institución y gestión</h3></div>
        <div className="fa-tabla-wrap">
          <TablaDensa nombre="convenios por institución y gestión" columnas={columnas} filas={filas} idFila={(f) => `${f.institucion}|${f.gestion}`} tamPagina={15} ordenInicial={{ id: 'n_inscritos', dir: 'desc' }} nombreArchivo="convenios-instituciones" />
        </div>
        {data?.fuente && <p className="fa-nota">Fuente: {textoFuente(data.fuente)}</p>}
      </section>
    </div>
  );
}
