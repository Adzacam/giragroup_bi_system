import { textoFuente } from './area/consultas';
import React, { useEffect, useMemo, useState, useId } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Bar } from 'react-chartjs-2';
import '../admin/cmi/perspectiva/chartRegistro';
import { useTheme } from '../../context/ThemeContext';
import { KpiTile, TablaDensa, TopNBarras, EstadoVacio, Esqueleto, formatearNumero } from '../../components/tablero';
import { getChartTokens, buildChartOptions } from '../admin/cmi/chartTheme';
import { colorEscuela } from '../../utils/colorEscuela';
import EncabezadoVista from './area/EncabezadoVista';
import { consultas } from './area/consultas';
import { TERMINOS_RECAUDACION } from './recaudacion/glosarioRecaudacion';
import { pctCobro, serieMensual, filtrarProgramas, filasTabla, programaExacto } from './recaudacion/utilRecaudacion';
import './area/area.css';
import './recaudacion/recaudacion.css';

const fmtBs = (v) => formatearNumero(v, { unidad: 'moneda', decimales: 0 });
const CONTEXTO = 'Hoy solo hay datos de lo cobrado y de la deuda; el facturado no tiene fuente.';

function SerieMensual({ serie, isDark }) {
  const tokens = useMemo(() => getChartTokens(isDark), [isDark]);
  const opciones = useMemo(() => buildChartOptions(isDark, {
    plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtBs(c.parsed.y)}` } } },
    scales: {
      x: { grid: { color: tokens.grid }, ticks: { color: tokens.muted, font: { size: 10 }, maxRotation: 60 } },
      y: { grid: { color: tokens.grid }, ticks: { color: tokens.muted, font: { size: 10 }, callback: (v) => fmtBs(v) } },
    },
  }), [isDark, tokens]);
  const datasets = [
    { type: 'bar', label: 'Cobrado', data: serie.cobrado, backgroundColor: tokens.navy, borderRadius: 4 },
    { type: 'line', label: 'Deuda en cartera', data: serie.deuda, borderColor: tokens.gold, backgroundColor: tokens.gold, pointRadius: 2, tension: 0.25 },
  ];
  if (serie.hayFacturado) {
    datasets.push({ type: 'line', label: 'Facturado', data: serie.facturado, borderColor: tokens.seqNavy[1], backgroundColor: tokens.seqNavy[1], borderDash: [5, 4], pointRadius: 2, tension: 0.25 });
  }
  return (
    <div className="fa-chart">
      <Bar data={{ labels: serie.etiquetas, datasets }} options={opciones} />
    </div>
  );
}

export default function RecaudacionCobranzas({ filtros = {}, params = {}, setFiltros, activa }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const idLista = useId();
  const { data, isLoading, isError } = useQuery({ ...consultas.cobranza(params), enabled: activa !== false, placeholderData: keepPreviousData });
  const { data: facetas } = useQuery({ ...consultas.facetas(), enabled: activa !== false });
  const [texto, setTexto] = useState('');

  // Al cambiar el programa del filtro, el campo de búsqueda vuelve a vacío.
  useEffect(() => { setTexto(''); }, [filtros.programa]);

  const programas = useMemo(() => (facetas?.facetas?.programa || []).map((p) => String(p.valor)), [facetas]);
  const serie = useMemo(() => serieMensual(data?.por_mes), [data]);
  const filas = useMemo(() => filasTabla(data?.por_programa, filtros), [data, filtros]);
  const visibles = useMemo(() => filtrarProgramas(filas, texto), [filas, texto]);
  const itemsEscuela = useMemo(() => (data?.por_escuela || []).map((e) => ({ nombre: e.escuela ?? 'Sin asignar', valor: Number(e.cobrado) || 0, color: colorEscuela(e.escuela) })), [data]);
  const itemsTipo = useMemo(() => (data?.por_tipo || []).map((t) => ({ nombre: t.tipo ?? 'Sin tipo', valor: Number(t.cobrado) || 0 })), [data]);

  const alCambiarTexto = (valor) => {
    setTexto(valor);
    const exacto = programaExacto(programas, valor);
    if (exacto && setFiltros) { setFiltros({ programa: exacto }); setTexto(''); }
  };

  const total = data?.total || {};
  const facturado = total.facturado ?? null;
  const pct = pctCobro(total.cobrado, facturado);
  const motivoFacturado = data?.motivo || 'El endpoint no entrega el facturado.';

  const columnas = [
    { id: 'gestion', titulo: 'Gestión', tipo: 'texto' },
    { id: 'programa', titulo: 'Programa', tipo: 'texto', render: (f) => <span className="rc-prog">{f.programa}</span> },
    { id: 'escuela', titulo: 'Escuela', tipo: 'texto' },
    { id: 'tipo', titulo: 'Tipo', tipo: 'texto' },
    { id: 'facturado', titulo: 'Facturado (Bs)', tipo: 'numero', render: (f) => (f.facturado == null ? '—' : fmtBs(f.facturado)) },
    { id: 'cobrado', titulo: 'Cobrado (Bs)', tipo: 'numero', barra: true, unidad: 'moneda', decimales: 0 },
    { id: 'deuda', titulo: 'Deuda (Bs)', tipo: 'numero', unidad: 'moneda', decimales: 0 },
    { id: 'pct', titulo: '% de cobro', tipo: 'numero', render: (f) => (f.pct == null ? '—' : formatearNumero(f.pct, { unidad: 'porcentaje', decimales: 1 })) },
  ];

  const encabezado = (
    <EncabezadoVista
      pregunta="¿Cuánto facturamos y cuánto cobramos?"
      contexto={CONTEXTO}
      glosario={{ titulo: 'Glosario de recaudación', terminos: TERMINOS_RECAUDACION }}
      noAplicables={data?.filtros_no_aplicables}
    />
  );

  if (isLoading && !data) return <div className="fa-vista">{encabezado}<Esqueleto nombre="la recaudación" lineas={6} /></div>;
  if (isError && !data) {
    return <div className="fa-vista">{encabezado}<EstadoVacio titulo="No se pudo cargar la recaudación" motivo="El servicio no respondió." accion="Vuelva a intentarlo en unos minutos." /></div>;
  }

  return (
    <div className="fa-vista">
      {encabezado}

      <ul className="fa-tiles">
        <li><KpiTile nombre="Monto cobrado" valor={total.cobrado ?? null} unidad="moneda" decimales={0} /></li>
        <li><KpiTile nombre="Monto en cartera" valor={total.deuda ?? null} unidad="moneda" decimales={0} sentido="baja" /></li>
        {facturado != null && <li><KpiTile nombre="Facturado" valor={facturado} unidad="moneda" decimales={0} /></li>}
        {facturado != null && <li><KpiTile nombre="% de cobro" valor={pct} unidad="porcentaje" decimales={1} /></li>}
        {facturado == null && (
          <li className="rc-sin-fuente">
            <h3>Facturado, precio de lista y % de cobro: sin fuente</h3>
            <p>{motivoFacturado}</p>
            <p>Precio de lista: el endpoint no lo entrega.</p>
          </li>
        )}
      </ul>

      <section className="fa-bloque" aria-label="Cobrado y deuda por mes">
        <div className="fa-bloque__titulo"><h3>Cobrado y deuda por mes</h3></div>
        {serie.etiquetas.length
          ? <SerieMensual serie={serie} isDark={isDark} />
          : <EstadoVacio titulo="Sin movimiento mensual" motivo="La fuente no registra cobros ni deuda para estos filtros." accion="Cambie o limpie los filtros." />}
      </section>

      <section className="fa-bloque" aria-label="Detalle por programa">
        <div className="fa-bloque__titulo"><h3>Cobrado y deuda por programa</h3></div>
        <div className="rc-busqueda" role="search">
          <label htmlFor={`${idLista}-q`}>Buscar programa</label>
          <input
            id={`${idLista}-q`} type="search" list={`${idLista}-programas`} value={texto} autoComplete="off"
            placeholder="Escriba parte del nombre" onChange={(e) => alCambiarTexto(e.target.value)}
          />
          <datalist id={`${idLista}-programas`}>
            {programas.map((p) => <option key={p} value={p} />)}
          </datalist>
          {filtros.programa && (
            <button type="button" className="tb-btn" onClick={() => setFiltros?.({ programa: '' })}>Quitar programa</button>
          )}
          <p className="rc-busqueda__ayuda">
            {filtros.programa ? `Filtrando por: ${filtros.programa}.` : 'Al elegir un programa de la lista, toda la vista se filtra por él. La tabla muestra los 20 con más cobrado.'}
          </p>
        </div>
        {visibles.length
          ? <TablaDensa nombre="Recaudación por programa" columnas={columnas} filas={visibles} idFila={(f) => f.id} ordenInicial={{ id: 'cobrado', dir: 'desc' }} nombreArchivo="recaudacion_programas" />
          : <EstadoVacio titulo="Sin programas que coincidan" motivo="Ningún programa del listado contiene ese texto." accion="Borre o cambie el texto de búsqueda." />}
        <p className="fa-nota">La fuente no entrega escuela ni tipo por programa: se muestra el del filtro activo o «—». El facturado y el % de cobro aparecen cuando exista fuente.</p>
      </section>

      <div className="fa-rejilla">
        <section className="fa-bloque" aria-label="Cobrado por escuela">
          {itemsEscuela.length
            ? <TopNBarras nombre="Cobrado por escuela" items={itemsEscuela} n={8} unidad="moneda" decimales={0} />
            : <EstadoVacio titulo="Sin cobrado por escuela" motivo="La fuente no registra cobros para estos filtros." />}
        </section>
        <section className="fa-bloque" aria-label="Cobrado por tipo de programa">
          {itemsTipo.length
            ? <TopNBarras nombre="Cobrado por tipo de programa" items={itemsTipo} n={8} unidad="moneda" decimales={0} />
            : <EstadoVacio titulo="Sin cobrado por tipo" motivo="La fuente no registra cobros para estos filtros." />}
        </section>
      </div>

      {data?.fuente && <p className="rc-fuente">Fuente: {textoFuente(data.fuente)}.</p>}
    </div>
  );
}
