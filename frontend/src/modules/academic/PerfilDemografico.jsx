import React, { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { KpiTile, Dona, EstadoVacio, Esqueleto, formatearNumero } from '../../components/tablero';
import EncabezadoAcademico from './area/EncabezadoAcademico';
import { consultas } from './area/consultas';
import { TERMINOS_PERFIL } from './perfil/glosarioPerfil';
import {
  DIMENSIONES, ACCION_SIN_DATO, K_MIN_DEFECTO, celdaK, prepararDimension, dimensionesConDato, ningunaConDatos,
  itemsTitulado, sumaSuperaTotal,
} from './perfil/utilPerfil';
import './perfil/perfil.css';

const MOTIVO_403 = 'Solo dirección académica, marketing y administración (decisión D-E1)';

function formatoPct(p) {
  return `${new Intl.NumberFormat('es-BO', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(p)} %`;
}

function Suprimidas({ lista, kMin }) {
  if (!lista.length) return null;
  return (
    <ul className="pd-barras" aria-label="Grupos con pocos estudiantes">
      {lista.map((s) => (
        <li key={s.nombre} className="pd-barras__fila">
          <span className="pd-barras__nombre">{s.nombre}</span>
          <span className="pd-barras__pista" aria-hidden="true" />
          <span className="pd-barras__valor pd-barras__valor--k">{celdaK(0, kMin)}</span>
        </li>
      ))}
    </ul>
  );
}

function VacioDimension({ titulo, motivo }) {
  return <EstadoVacio titulo={`Sin datos de ${titulo.toLowerCase()}`} motivo={motivo} accion={ACCION_SIN_DATO} />;
}

function Barras({ d, kMin }) {
  const max = Math.max(1e-9, ...d.visibles.map((v) => v.valor));
  return (
    <>
      {d.visibles.length > 0 && (
        <ol className="pd-barras">
          {d.visibles.map((v) => (
            <li key={v.nombre} className="pd-barras__fila">
              <span className="pd-barras__nombre">{v.nombre}</span>
              <span className="pd-barras__pista" aria-hidden="true"><span style={{ width: `${(v.valor / max) * 100}%` }} /></span>
              <span className="pd-barras__valor">{celdaK(v.valor, kMin)}{v.pct != null ? ` · ${formatoPct(v.pct)}` : ''}</span>
            </li>
          ))}
        </ol>
      )}
      <Suprimidas lista={d.suprimidas} kMin={kMin} />
    </>
  );
}

function BloqueDimension({ clave, titulo, dim, kMin, dona }) {
  const d = prepararDimension(dim, kMin);
  return (
    <section className="fa-bloque" aria-label={titulo}>
      <div className="fa-bloque__titulo"><h3>{titulo}</h3></div>
      {d.vacia ? <VacioDimension titulo={titulo} motivo={d.motivo} /> : (
        <>
          {dona && d.visibles.length > 0
            ? <Dona nombre={`${titulo} de los estudiantes`} items={d.visibles.map((v) => ({ nombre: v.nombre, valor: v.valor }))} centro={formatearNumero(d.conDato, { unidad: 'numero', decimales: 0 })} />
            : <Barras d={d} kMin={kMin} />}
          {dona && <Suprimidas lista={d.suprimidas} kMin={kMin} />}
          <p className="fa-nota">Base: {formatearNumero(d.conDato, { unidad: 'numero', decimales: 0 })} de {formatearNumero(d.base, { unidad: 'numero', decimales: 0 })} estudiantes con dato. Los grupos con menos de {d.k} estudiantes se muestran como «&lt; {d.k}».{dona && d.suprimidas.length > 0 ? ' Los porcentajes de la dona se calculan sobre los grupos visibles.' : ''}</p>
        </>
      )}
    </section>
  );
}

function BloqueTitulado({ q, kMin }) {
  const { data, isLoading, isError } = q;
  const arca = data?.estados?.arca;
  const t = useMemo(() => itemsTitulado(arca, kMin), [arca, kMin]);
  const total = data?.total?.estudiantes;
  return (
    <section className="fa-bloque" aria-label="Titulado y no titulado">
      <div className="fa-bloque__titulo"><h3>Titulado y no titulado</h3></div>
      {isLoading && !data ? <Esqueleto nombre="titulación" forma="bloque" />
        : isError && !data ? <EstadoVacio titulo="No se pudo cargar la titulación" motivo="El servicio de inscritos no respondió." accion="Vuelva a intentarlo en unos minutos." />
          : !arca?.filas?.length ? <EstadoVacio titulo="Sin datos de titulación" motivo="La fuente no devolvió el estado de titulación." />
            : (
              <>
                {t.items.length > 0 && (
                  <Dona nombre="Estudiantes titulados y no titulados" items={t.items} centro={formatearNumero(t.suma, { unidad: 'numero', decimales: 0 })} />
                )}
                <Suprimidas lista={t.suprimidas} kMin={kMin} />
                <p className="fa-nota">Base: estudiantes distintos por estado de titulación ({formatearNumero(t.suma, { unidad: 'numero', decimales: 0 })} en total).</p>
                {sumaSuperaTotal(t.suma, total) && (
                  <p className="fa-nota">La suma por estado supera el total de {formatearNumero(total, { unidad: 'numero', decimales: 0 })} estudiantes porque quien tiene módulos en ambos estados se cuenta en los dos.</p>
                )}
              </>
            )}
    </section>
  );
}

export default function PerfilDemografico({ filtros, params, setFiltros, activa }) {
  const perfil = useQuery({ ...consultas.perfil(params), enabled: activa !== false, placeholderData: keepPreviousData });
  const inscritos = useQuery({ ...consultas.inscritos(params), enabled: activa !== false, placeholderData: keepPreviousData });
  const { data, isLoading, isError, error } = perfil;
  const kMin = data?.k_min ?? K_MIN_DEFECTO;
  const dims = data?.dimensiones;
  const prohibido = error?.response?.status === 403;

  return (
    <div className="fa-vista">
      <EncabezadoAcademico
        pregunta="¿Quién es nuestro estudiante?"
        contexto={`Solo agregados: no se muestran personas. Grupos con menos de ${kMin} estudiantes se muestran como «< ${kMin}».`}
        glosario={{ titulo: 'Glosario del perfil demográfico', terminos: TERMINOS_PERFIL }}
        noAplicables={data?.filtros_no_aplicables}
      />

      {isLoading && !data ? <Esqueleto nombre="perfil demográfico" forma="bloque" />
        : isError && !data ? (prohibido
          ? <EstadoVacio titulo="Sin permiso" motivo={MOTIVO_403} />
          : <EstadoVacio titulo="No se pudo cargar el perfil" motivo="El servicio de perfil no respondió." accion="Vuelva a intentarlo en unos minutos." />)
          : data && (
            <>
              <ul className="fa-tiles" aria-label="Indicadores del perfil">
                <li><KpiTile nombre="Estudiantes" valor={data.estudiantes ?? null} unidad="numero" decimales={0} indice={0} /></li>
                <li><KpiTile nombre="Dimensiones con dato (de 5)" valor={dimensionesConDato(dims)} unidad="numero" decimales={0} indice={1} /></li>
              </ul>

              {ningunaConDatos(dims) && (
                <p className="pd-aviso" role="note">La fuente aún no trae ninguna dimensión demográfica: los bloques se llenarán cuando traiga el dato.</p>
              )}

              <div className="fa-rejilla">
                <BloqueDimension clave="genero" titulo="Género" dim={dims?.genero} kMin={kMin} dona />
                <BloqueTitulado q={inscritos} kMin={kMin} />
              </div>
              <div className="fa-rejilla">
                {DIMENSIONES.filter((d) => d.clave !== 'genero').map((d) => (
                  <BloqueDimension key={d.clave} clave={d.clave} titulo={d.titulo} dim={dims?.[d.clave]} kMin={kMin} />
                ))}
              </div>
            </>
          )}
    </div>
  );
}
