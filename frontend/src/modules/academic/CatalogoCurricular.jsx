import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  KpiTile, TablaDensa, TopNBarras, EstadoVacio, Esqueleto, formatearNumero,
} from '../../components/tablero';
import Paginacion from '../../components/shared/Paginacion';
import { catalogApi } from '../../api/catalogApi';
import { colorEscuela } from '../../utils/colorEscuela';
import EncabezadoAcademico from './area/EncabezadoAcademico';
import { consultas } from './area/consultas';
import { terminosCatalogo } from './catalogo/glosarioCatalogo';
import { itemsInscritos, itemsIngreso, itemsFaceta, motivoModalidad, gestionParam } from './catalogo/utilCatalogo';
import '../finance/area/area.css';
import './catalogo/catalogo.css';

const FILAS = 10;
const fmt = (n) => formatearNumero(n, { decimales: 0 });

/** Ranking en el orden exacto del endpoint; cada programa con nombre es un botón que filtra la vista. */
function Ranking({ nombre, items, unidad, clase = '', alSeleccionar }) {
  const max = Math.max(1e-9, ...items.map((i) => i.valor));
  return (
    <ol className="cc-top" aria-label={nombre}>
      {items.map((it) => {
        const texto = formatearNumero(it.valor, { unidad, decimales: 0 });
        return (
          <li key={it.nombre} className="cc-top__fila" aria-label={`${it.nombre}: ${texto}`}>
            {it.programa
              ? <button type="button" className="cc-btn cc-top__nombre" title="Filtrar la vista por este programa" onClick={() => alSeleccionar?.(it.programa)}>{it.nombre}</button>
              : <span className="cc-top__nombre">{it.nombre}</span>}
            <span className={`cc-top__pista ${clase}`.trim()} aria-hidden="true"><span style={{ width: `${(it.valor / max) * 100}%` }} /></span>
            <span className="cc-top__valor">{texto}</span>
          </li>
        );
      })}
    </ol>
  );
}

function CatalogoModulos({ filtros, activa }) {
  const [texto, setTexto] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [pagina, setPagina] = useState(1);
  const gestion = gestionParam(filtros);

  useEffect(() => {
    const t = setTimeout(() => { setBusqueda(texto.trim()); setPagina(1); }, 350);
    return () => clearTimeout(t);
  }, [texto]);
  useEffect(() => { setPagina(1); }, [gestion]);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['catalogo', 'modulos', busqueda, gestion ?? null, pagina],
    queryFn: () => catalogApi.getModulos({ q: busqueda || undefined, gestion, pagina, por_pagina: FILAS }),
    enabled: activa !== false,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  const filas = data?.data || [];
  const total = data?.total || 0;

  const columnas = [
    { id: 'pos_code', titulo: 'Código POS', valor: (f) => f.pos_code || '' , render: (f) => f.pos_code || '—' },
    { id: 'nombre_modulo', titulo: 'Módulo', valor: (f) => f.nombre_modulo },
    { id: 'programa', titulo: 'Programa', valor: (f) => f.programa || '', render: (f) => f.programa || '—' },
    { id: 'nombre_institucion', titulo: 'Institución', valor: (f) => f.nombre_institucion || '', render: (f) => f.nombre_institucion || '—' },
  ];

  return (
    <section className="fa-bloque" aria-label="Catálogo de módulos">
      <div className="fa-bloque__titulo"><h3>Catálogo de módulos</h3></div>
      <div className="cc-buscador">
        <input
          type="search"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="Buscar módulo, código POS o programa"
          aria-label="Buscar módulo, código POS o programa"
        />
      </div>
      {isLoading && !data ? <Esqueleto nombre="módulos del catálogo" lineas={4} />
        : isError && !data ? <EstadoVacio titulo="No se pudo cargar el catálogo" motivo="El servicio de módulos no respondió." accion="Vuelva a intentarlo en unos minutos." />
          : !filas.length ? <EstadoVacio titulo="Sin módulos" motivo={busqueda || gestion ? 'Ningún módulo coincide con la búsqueda o la gestión elegida.' : 'Aún no hay módulos en el catálogo.'} />
            : (
              <>
                <div className="fa-tabla-wrap">
                  <TablaDensa nombre="módulos del catálogo" columnas={columnas} filas={filas} idFila={(f, i) => f.id_modulo ?? i} tamPagina={FILAS} nombreArchivo="catalogo-modulos" />
                </div>
                <Paginacion pagina={pagina} totalPaginas={Math.max(1, Math.ceil(total / FILAS))} total={total} filasPorPagina={FILAS} onChange={setPagina} />
              </>
            )}
    </section>
  );
}

export default function CatalogoCurricular({ filtros, params, setFiltros, activa }) {
  const { data, isLoading, isError } = useQuery({ ...consultas.programas(params, 10), enabled: activa !== false, placeholderData: keepPreviousData });
  const { data: fac } = useQuery({ ...consultas.facetas(), enabled: activa !== false });
  const { data: mods } = useQuery({
    queryKey: ['catalogo', 'modulos', '', gestionParam(filtros) ?? null, 1],
    queryFn: () => catalogApi.getModulos({ gestion: gestionParam(filtros), pagina: 1, por_pagina: FILAS }),
    enabled: activa !== false,
    staleTime: 60_000,
  });

  const inscritos = useMemo(() => itemsInscritos(data?.por_inscritos), [data]);
  const ingreso = useMemo(() => itemsIngreso(data?.por_ingreso), [data]);
  const escuelas = useMemo(() => itemsFaceta(fac?.facetas?.escuela).map((i) => ({ ...i, color: colorEscuela(i.nombre) })), [fac]);
  const tipos = useMemo(() => itemsFaceta(fac?.facetas?.tipo), [fac]);
  const motivoMod = motivoModalidad(fac?.no_aplicables);
  const glosario = { titulo: 'Glosario del catálogo', terminos: terminosCatalogo(data) };
  const elegir = (programa) => setFiltros?.({ programa });

  return (
    <div className="fa-vista">
      <EncabezadoAcademico
        pregunta="¿Qué programas ofrecemos y cuáles rinden más?"
        contexto="Los programas con más estudiantes inscritos y los módulos que más ingreso acumulan, junto con el catálogo de módulos."
        glosario={glosario}
        noAplicables={data?.filtros_no_aplicables}
      />

      {isLoading && !data ? <Esqueleto nombre="programas" forma="bloque" />
        : isError && !data ? <EstadoVacio titulo="No se pudieron cargar los programas" motivo="El servicio de programas no respondió." accion="Vuelva a intentarlo en unos minutos." />
          : data && (
            <>
              <ul className="fa-tiles" aria-label="Indicadores del catálogo">
                <li><KpiTile nombre="Módulos en el catálogo" valor={mods?.total ?? null} unidad="numero" decimales={0} indice={0} /></li>
                <li><KpiTile nombre="Programas en el ranking" valor={inscritos.length} unidad="numero" decimales={0} indice={1} /></li>
                <li><KpiTile nombre="Inscritos del primer programa" valor={inscritos[0]?.valor ?? null} unidad="numero" decimales={0} indice={2} /></li>
                <li><KpiTile nombre="Ingreso del primer módulo" valor={ingreso[0]?.valor ?? null} unidad="moneda" decimales={0} indice={3} /></li>
                <li><KpiTile nombre="Escuelas con datos" valor={fac ? escuelas.length : null} unidad="numero" decimales={0} indice={4} /></li>
              </ul>

              <div className="fa-rejilla">
                <section className="fa-bloque" aria-label="Programas con más inscritos">
                  <div className="fa-bloque__titulo"><h3>Programas con más inscritos</h3></div>
                  {inscritos.length
                    ? <Ranking nombre="Programas con más inscritos" items={inscritos} unidad="numero" alSeleccionar={elegir} />
                    : <EstadoVacio titulo="Sin programas" motivo="La fuente no devolvió inscritos por programa." />}
                  <p className="cc-nota">Estudiantes distintos por programa, de mayor a menor. Haga clic en un programa para filtrar la vista.</p>
                </section>

                <section className="fa-bloque" aria-label="Módulos con más ingreso">
                  <div className="fa-bloque__titulo"><h3>Módulos con más ingreso</h3></div>
                  {ingreso.length
                    ? <Ranking nombre="Módulos con más ingreso" items={ingreso} unidad="moneda" clase="cc-top__pista--oro" alSeleccionar={elegir} />
                    : <EstadoVacio titulo="Sin ingresos por módulo" motivo="La fuente no devolvió ingresos por módulo." />}
                  <p className="cc-nota">Ingreso acumulado por módulo, de mayor a menor, sin distinguir periodos. Un módulo sin programa asociado no se puede usar como filtro.</p>
                </section>
              </div>

              <div className="fa-rejilla">
                <section className="fa-bloque" aria-label="Registros por escuela">
                  <div className="fa-bloque__titulo"><h3>Registros de rendimiento por escuela</h3></div>
                  {escuelas.length
                    ? <TopNBarras nombre="Registros de rendimiento por escuela" items={escuelas} n={escuelas.length} decimales={0} />
                    : <EstadoVacio titulo="Sin escuelas" motivo="La fuente no devolvió escuelas." />}
                  <p className="cc-nota">Cuenta registros de rendimiento (estudiante en un módulo) cuyo módulo tiene escuela o tipo en el catálogo; la mayoría de los registros no cruza con un módulo del catálogo, así que no es el total de la gestión ni un conteo de programas.</p>
                </section>
                <section className="fa-bloque" aria-label="Registros por tipo y modalidad">
                  <div className="fa-bloque__titulo"><h3>Registros de rendimiento por tipo</h3></div>
                  {tipos.length
                    ? <TopNBarras nombre="Registros de rendimiento por tipo" items={tipos} n={tipos.length} decimales={0} />
                    : <EstadoVacio titulo="Sin tipos" motivo="La fuente no devolvió tipos de programa." />}
                  <p className="cc-nota">Cuenta registros de rendimiento (estudiante en un módulo) cuyo módulo tiene escuela o tipo en el catálogo; la mayoría de los registros no cruza con un módulo del catálogo, así que no es el total de la gestión ni un conteo de programas.</p>
                  {motivoMod && <p className="cc-nota" role="note"><strong>Modalidad:</strong> {motivoMod}</p>}
                </section>
              </div>
            </>
          )}

      <CatalogoModulos filtros={filtros} activa={activa} />
    </div>
  );
}
