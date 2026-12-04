import React, { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  KpiTile, TablaDensa, BarraApilada100, TopNBarras, Dona, EstadoVacio, Esqueleto, formatearNumero,
} from '../../components/tablero';
import { colorEscuela } from '../../utils/colorEscuela';
import EncabezadoAcademico from './area/EncabezadoAcademico';
import { consultas, sinCodigos } from './area/consultas';
import { terminosInscritos } from './inscritos/glosarioInscritos';
import {
  reconciliar, pctDe, pctFila, itemsBloque, itemsGestion, itemsTop, itemsDona, itemsEscuela,
  textoPctBase, celdaK, etiquetasPorBloque,
} from './inscritos/utilInscritos';
import '../finance/area/area.css';
import './inscritos/inscritos.css';

const CONTEXTO = 'Cada registro es un estudiante en un módulo; un estudiante cuenta varias veces si cursó varios módulos.';
const pctNum = (v) => formatearNumero(v, { unidad: 'porcentaje', decimales: 1 });
const fmt = (n) => formatearNumero(n, { decimales: 0 });

function BloqueEstado({ titulo, bloque, totalRegistros, visual }) {
  const filas = bloque?.filas || [];
  const rec = reconciliar(bloque, totalRegistros);
  const base = bloque?.base ?? totalRegistros;
  return (
    <section className="fa-bloque" aria-label={titulo}>
      <div className="fa-bloque__titulo"><h3>{titulo}</h3></div>
      {!filas.length ? <EstadoVacio titulo={`Sin ${titulo.toLowerCase()}`} motivo="La fuente no devolvió estados para este bloque." /> : (
        <>
          {visual === 'dona' && <Dona nombre={titulo} items={itemsDona(filas)} centro={fmt(rec.suma)} />}
          {visual === 'apilada' && <BarraApilada100 nombre={`Reparto de los registros por ${titulo.toLowerCase()}`} items={itemsBloque('Registros', bloque)} />}
          {visual === 'top' && <TopNBarras nombre={`Registros por ${titulo.toLowerCase()}`} items={itemsTop(filas)} n={filas.length} />}
          <table className="ei-tabla" aria-label={`Tabla de ${titulo.toLowerCase()}`}>
            <thead>
              <tr>
                <th scope="col">Estado</th>
                <th scope="col" className="ei-num">Registros</th>
                <th scope="col" className="ei-num">% de {fmt(base)} registros</th>
                <th scope="col" className="ei-num">Estudiantes</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.etiqueta}>
                  <th scope="row">{f.etiqueta}</th>
                  <td className="ei-num">{fmt(f.q)}</td>
                  <td className="ei-num">{pctNum(f.pct ?? pctDe(bloque, f.etiqueta))}</td>
                  <td className="ei-num">{celdaK(f.estudiantes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fa-nota ei-base">{textoPctBase(100, base)} · los porcentajes se calculan sobre los registros.</p>
          {!rec.ok && (
            <p className="fa-nota" role="alert">
              Los estados de «{titulo}» suman {fmt(rec.suma)} registros y la base es {fmt(rec.base)}
              {totalRegistros != null && rec.base !== totalRegistros ? ` (total de registros: ${fmt(totalRegistros)})` : ''}: no reconcilian.
            </p>
          )}
        </>
      )}
    </section>
  );
}

export default function EstadoInscritos({ filtros, params, setFiltros, activa }) {
  const { data, isLoading, isError } = useQuery({ ...consultas.inscritos(params), enabled: activa !== false, placeholderData: keepPreviousData });

  const total = data?.total;
  const est = data?.estados || {};
  const acad = est.academico;
  const base = acad?.base ?? total?.registros ?? null;
  const glosario = useMemo(() => ({ titulo: 'Glosario de estudiantes inscritos', terminos: terminosInscritos(etiquetasPorBloque(est)) }), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const escuelas = useMemo(() => itemsEscuela(data?.por_escuela?.filas, colorEscuela), [data]);
  const gestiones = useMemo(() => itemsGestion(data?.por_gestion?.filas), [data]);
  const programas = data?.por_programa?.filas || [];
  const nombreBase = base != null ? ` (de ${fmt(base)} registros)` : '';

  const columnasProg = [
    {
      id: 'programa', titulo: 'Programa', valor: (f) => f.etiqueta,
      render: (f) => (
        <button type="button" className="ei-btn-programa" title="Filtrar la vista por este programa" onClick={() => setFiltros?.({ programa: f.etiqueta })}>{f.etiqueta}</button>
      ),
    },
    { id: 'registros', titulo: 'Registros', tipo: 'numero', decimales: 0, barra: true, valor: (f) => f.registros },
    { id: 'estudiantes', titulo: 'Estudiantes', tipo: 'numero', decimales: 0, valor: (f) => f.estudiantes, render: (f) => celdaK(f.estudiantes) },
    ...[['aprobado', '% aprobado', 'Aprobado'], ['reprobado', '% reprobado', 'Reprobado'], ['encurso', '% en curso', 'En curso'], ['desercion', '% deserción', 'Deserción']].map(([id, titulo, et]) => ({
      id, titulo, tipo: 'numero', valor: (f) => pctFila(f, et), render: (f) => { const v = pctFila(f, et); return v == null ? '—' : pctNum(v); },
    })),
  ];

  return (
    <div className="fa-vista">
      <EncabezadoAcademico
        pregunta="¿En qué etapa están nuestros estudiantes?"
        contexto={CONTEXTO}
        glosario={glosario}
        noAplicables={data?.filtros_no_aplicables}
      />

      {isLoading && !data ? <Esqueleto nombre="estudiantes inscritos" forma="bloque" />
        : isError && !data ? <EstadoVacio titulo="No se pudo cargar la vista de inscritos" motivo="El servicio de inscritos no respondió." accion="Vuelva a intentarlo en unos minutos." />
          : data && (
            <>
              <ul className="fa-tiles" aria-label="Indicadores de inscritos">
                <li><KpiTile nombre="Registros" valor={total?.registros ?? null} decimales={0} indice={0} /></li>
                <li><KpiTile nombre="Estudiantes distintos" valor={total?.estudiantes ?? null} decimales={0} indice={1} /></li>
                <li><KpiTile nombre={`% aprobado${nombreBase}`} valor={pctDe(acad, 'Aprobado')} unidad="porcentaje" decimales={1} indice={2} /></li>
                <li><KpiTile nombre={`% reprobado${nombreBase}`} valor={pctDe(acad, 'Reprobado')} unidad="porcentaje" decimales={1} sentido="baja" indice={3} /></li>
                <li><KpiTile nombre={`% en curso${nombreBase}`} valor={pctDe(acad, 'En curso')} unidad="porcentaje" decimales={1} indice={4} /></li>
                <li><KpiTile nombre={`% deserción${nombreBase}`} valor={pctDe(acad, 'Deserción')} unidad="porcentaje" decimales={1} sentido="baja" indice={5} /></li>
              </ul>

              <BloqueEstado titulo="Estado académico" bloque={acad} totalRegistros={total?.registros ?? null} visual="apilada" />

              <div className="fa-rejilla">
                <BloqueEstado titulo="Estado ARCA" bloque={est.arca} totalRegistros={total?.registros ?? null} visual="dona" />
                <BloqueEstado titulo="Seguimiento de tutoría" bloque={est.tutoria} totalRegistros={total?.registros ?? null} visual="top" />
              </div>
              <BloqueEstado titulo="Resultado del módulo" bloque={est.resultado} totalRegistros={total?.registros ?? null} visual="top" />

              <section className="fa-bloque" aria-label="Estado académico por gestión">
                <div className="fa-bloque__titulo"><h3>Estado académico por gestión</h3></div>
                {gestiones.length
                  ? <BarraApilada100 nombre="Reparto del estado académico en cada gestión" items={gestiones} />
                  : <EstadoVacio titulo="Sin gestiones" motivo="La fuente no devolvió registros por gestión." />}
              </section>

              <section className="fa-bloque" aria-label="Estado académico por programa">
                <div className="fa-bloque__titulo"><h3>Programas con más registros</h3></div>
                {programas.length
                  ? (
                    <div className="fa-tabla-wrap">
                      <TablaDensa nombre="programas con más registros" columnas={columnasProg} filas={programas} idFila={(f) => f.etiqueta} ordenInicial={{ id: 'registros', dir: 'desc' }} nombreArchivo="inscritos-programas" />
                    </div>
                  )
                  : <EstadoVacio titulo="Sin programas" motivo="La fuente no devolvió programas." />}
                <p className="fa-nota">
                  Programa = programa de origen del estudiante. Se muestran los 20 con más registros; los porcentajes son sobre los registros de cada programa.
                  {data.programa_definicion ? ` Detalle de la fuente: ${sinCodigos(data.programa_definicion)}.` : ''}
                </p>
              </section>

              <section className="fa-bloque" aria-label="Registros por escuela">
                <div className="fa-bloque__titulo"><h3>Registros por escuela</h3></div>
                {escuelas.length
                  ? <TopNBarras nombre="Registros por escuela" items={escuelas} n={escuelas.length} />
                  : <EstadoVacio titulo="Sin escuelas" motivo="La fuente no devolvió escuelas." />}
              </section>
            </>
          )}
    </div>
  );
}
