import { textoFuente } from './area/consultas';
import React, { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  KpiTile, TablaDensa, BarraApilada100, TopNBarras, EstadoVacio, Esqueleto, formatearNumero,
} from '../../components/tablero';
import useRevealEstudiante from '../../hooks/useRevealEstudiante';
import CampoCensurado, { BotonOcultarTodo } from '../../components/shared/CampoCensurado';
import { maskCiCliente } from '../../utils/censura';
import { academicApi } from '../../api/academicApi';
import { colorEscuela } from '../../utils/colorEscuela';
import EncabezadoVista from './area/EncabezadoVista';
import { consultas } from './area/consultas';
import { terminosCartera } from './cartera/glosarioCartera';
import {
  deudaEstado, pctMora, reconciliar, itemsEstado, itemsTramos, itemsEscuela, pctDelTotal, mascaraNombre,
} from './cartera/utilCartera';
import './area/area.css';
import './cartera/cartera.css';

const MOTIVO_TRAMOS_DEFECTO = 'La fuente no trae días de mora suficientes.';

function Alertas({ activa }) {
  // Revelación auditada (F14-R1): roles ADMIN, ANALISTA_FINANCIERO y DIRECTOR_ACADEMICO.
  const revelador = useRevealEstudiante();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['finance', 'cartera-alertas-financieras'],
    queryFn: () => academicApi.getAlertasTempranas({ regla_filtro: 'FINANCIERO' }),
    enabled: activa !== false,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const filas = useMemo(() => data?.estudiantes || [], [data]);

  const columnas = [
    {
      id: 'ci', titulo: 'Cédula', valor: () => '',
      render: (f) => (
        <CampoCensurado id={f.id_estudiante} campo="ci" origen="estudiante" etiqueta="cédula" mascara={maskCiCliente(f.ci)} revelador={revelador} hayDato={Boolean(f.ci) && f.ci !== 'S/C'} mono />
      ),
    },
    {
      id: 'nombre', titulo: 'Estudiante', valor: () => '',
      render: (f) => (
        <CampoCensurado id={f.id_estudiante} campo="nombre" origen="estudiante" etiqueta="nombre" mascara={f.nombre_enmascarado || mascaraNombre(f.nombre_completo)} revelador={revelador} />
      ),
    },
    { id: 'programa', titulo: 'Programa', valor: (f) => [f.programa, f.modulo].filter(Boolean).join(' · ') },
    { id: 'cuotas_mora', titulo: 'Cuotas impagas', tipo: 'numero', decimales: 0, valor: (f) => f.cuotas_mora },
    { id: 'deuda_mora_bs', titulo: 'Saldo en mora', tipo: 'numero', unidad: 'moneda', decimales: 2, barra: true, valor: (f) => f.deuda_mora_bs },
    { id: 'prioridad', titulo: 'Prioridad', valor: (f) => f.prioridad, render: (f) => <span className={`cm-prioridad${f.cantidad_reglas >= 2 ? ' cm-prioridad--alta' : ''}`}>{f.prioridad ?? '—'}</span> },
  ];

  return (
    <section className="fa-bloque" aria-label="Alertas tempranas financieras">
      <div className="fa-bloque__titulo cm-alertas-barra">
        <h3>Alertas tempranas financieras</h3>
        <BotonOcultarTodo />
      </div>
      <p className="fa-nota">Estudiantes con dos o más cuotas impagas. Cédula y nombre se muestran censurados; el botón Ver los revela con registro de auditoría.</p>
      {isLoading ? <Esqueleto nombre="alertas financieras" lineas={4} />
        : isError ? <EstadoVacio titulo="No se pudieron cargar las alertas" motivo="El servicio de alertas tempranas no respondió." accion="Vuelva a intentarlo en unos minutos." />
          : !filas.length ? <EstadoVacio titulo="Sin alertas financieras" motivo="No hay estudiantes con dos o más cuotas impagas en la fuente." />
            : (
              <div className="fa-tabla-wrap">
                <TablaDensa nombre="alertas financieras" columnas={columnas} filas={filas} idFila={(f, i) => f.id_estudiante ?? i} nombreArchivo="alertas-financieras-censuradas" />
              </div>
            )}
    </section>
  );
}

export default function CarteraMora({ filtros, params, setFiltros, activa }) {
  const { data, isLoading, isError } = useQuery({ ...consultas.cartera(params), enabled: activa !== false, placeholderData: keepPreviousData });

  const porEstado = data?.por_estado;
  const total = data?.total;
  const vigente = deudaEstado(porEstado, 'Vigente');
  const mora = deudaEstado(porEstado, 'Mora');
  const pct = pctMora(porEstado, total?.deuda);
  const rec = useMemo(() => reconciliar(porEstado, total?.deuda), [porEstado, total]);
  const tramos = useMemo(() => itemsTramos(data?.tramos), [data]);
  const escuelas = useMemo(() => itemsEscuela(data?.por_escuela, colorEscuela), [data]);
  const estados = (porEstado || []).map((e) => e.estado_cartera);
  const glosario = { titulo: 'Glosario de cartera', terminos: terminosCartera(estados) };
  const programas = data?.top_programas_deuda || [];

  const columnasProg = [
    {
      id: 'programa', titulo: 'Programa', valor: (f) => f.programa,
      render: (f) => (
        <button type="button" className="cm-btn-programa cm-programa-nombre" title="Filtrar la vista por este programa" onClick={() => setFiltros?.({ programa: f.programa })}>{f.programa}</button>
      ),
    },
    { id: 'n_estudiantes', titulo: 'Estudiantes', tipo: 'numero', decimales: 0 },
    { id: 'deuda', titulo: 'Deuda', tipo: 'numero', unidad: 'moneda', decimales: 2, barra: true },
    { id: 'cuotas_impagas', titulo: 'Cuotas impagas', tipo: 'numero', decimales: 0 },
    { id: 'pct', titulo: '% del total', tipo: 'numero', unidad: 'porcentaje', decimales: 1, valor: (f) => pctDelTotal(f.deuda, total?.deuda) },
  ];

  return (
    <div className="fa-vista">
      <EncabezadoVista
        pregunta="¿Qué cartera se está perdiendo?"
        contexto="Deuda pendiente de cobro por estado de cartera, escuela y programa, tal como la reporta la fuente."
        glosario={glosario}
        noAplicables={data?.filtros_no_aplicables}
      />

      {isLoading && !data ? <Esqueleto nombre="cartera" forma="bloque" />
        : isError && !data ? <EstadoVacio titulo="No se pudo cargar la cartera" motivo="El servicio de cartera no respondió." accion="Vuelva a intentarlo en unos minutos." />
          : data && (
            <>
              <ul className="fa-tiles" aria-label="Indicadores de cartera">
                <li><KpiTile nombre="Cartera total" valor={total?.deuda ?? null} unidad="moneda" decimales={0} indice={0} /></li>
                <li><KpiTile nombre="Cartera vigente" valor={vigente} unidad="moneda" decimales={0} indice={1} /></li>
                <li><KpiTile nombre="Cartera en mora" valor={mora} unidad="moneda" decimales={0} sentido="baja" indice={2} /></li>
                <li><KpiTile nombre="% de cartera en mora" valor={pct} unidad="porcentaje" decimales={1} sentido="baja" indice={3} /></li>
                <li><KpiTile nombre="Estudiantes con deuda" valor={total?.n_estudiantes ?? null} unidad="numero" decimales={0} indice={4} /></li>
                <li><KpiTile nombre="Cuotas impagas" valor={total?.cuotas_impagas ?? null} unidad="numero" decimales={0} sentido="baja" indice={5} /></li>
              </ul>

              <div className="fa-rejilla">
                <section className="fa-bloque" aria-label="Cartera por estado">
                  <div className="fa-bloque__titulo"><h3>Cartera por estado</h3></div>
                  {itemsEstado(porEstado).length
                    ? <BarraApilada100 nombre="Reparto de la deuda por estado de cartera" items={itemsEstado(porEstado)} />
                    : <EstadoVacio titulo="Sin cartera por estado" motivo="La fuente no devolvió estados de cartera." />}
                  {!rec.ok && (
                    <p className="fa-nota" role="alert">
                      Los estados suman {formatearNumero(rec.suma, { unidad: 'moneda', decimales: 2 })} y la cartera total es {formatearNumero(rec.total, { unidad: 'moneda', decimales: 2 })}: no reconcilian.
                    </p>
                  )}
                </section>

                <section className="fa-bloque" aria-label="Antigüedad de la mora">
                  <div className="fa-bloque__titulo"><h3>Antigüedad de la mora</h3></div>
                  {tramos.length
                    ? <BarraApilada100 nombre="Reparto de la mora por tramo de antigüedad" items={tramos} />
                    : (
                      <EstadoVacio
                        titulo="Sin tramos de antigüedad"
                        motivo={data.tramos_motivo || MOTIVO_TRAMOS_DEFECTO}
                        accion="Se usa el estado de cartera de la fuente (decisión D-B1)"
                      />
                    )}
                </section>
              </div>

              <section className="fa-bloque" aria-label="Cartera por escuela">
                <div className="fa-bloque__titulo"><h3>Cartera por escuela</h3></div>
                {escuelas.length
                  ? <TopNBarras nombre="Deuda por escuela" items={escuelas} n={escuelas.length} unidad="moneda" decimales={2} />
                  : <EstadoVacio titulo="Sin cartera por escuela" motivo="La fuente no devolvió escuelas." />}
              </section>

              <section className="fa-bloque" aria-label="Programas con más deuda">
                <div className="fa-bloque__titulo"><h3>Programas con más deuda</h3></div>
                {programas.length
                  ? (
                    <div className="fa-tabla-wrap">
                      <TablaDensa nombre="programas con deuda" columnas={columnasProg} filas={programas} idFila={(f) => f.programa} ordenInicial={{ id: 'deuda', dir: 'desc' }} nombreArchivo="cartera-programas" />
                    </div>
                  )
                  : <EstadoVacio titulo="Sin programas con deuda" motivo="La fuente no devolvió programas." />}
                {data.deuda_sin_programa != null && (
                  <p className="fa-nota">Deuda sin programa asignado: {formatearNumero(data.deuda_sin_programa, { unidad: 'moneda', decimales: 2 })}, no entra al top.</p>
                )}
                {data.fuente && <p className="fa-nota">Fuente: {textoFuente(data.fuente)}</p>}
              </section>
            </>
          )}

      <Alertas activa={activa} />
    </div>
  );
}
