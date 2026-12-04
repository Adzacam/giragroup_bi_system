import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  KpiTile, TablaDensa, Gauge, PanelLateral, EstadoVacio, Esqueleto, formatearNumero,
} from '../../components/tablero';
import EncabezadoAcademico from './area/EncabezadoAcademico';
import { consultas, nombreMes, sinCodigos } from './area/consultas';
import { terminosDocentes } from './docentes/glosarioDocentes';
import {
  K_MIN, TEXTO_INSUFICIENTE, TIPOS_PREGUNTA, bandasDe, bandasGauge, diagnosticoFila, escalaMedia,
  etiquetaPregunta, extremosPreguntas, opcionesDocente, pctSatisfaccion, tonoDiagnostico,
} from './docentes/utilDocentes';
import '../finance/area/area.css';
import './docentes/docentes.css';

const POR_PAGINA = 20;
const pct1 = (v) => formatearNumero(v, { unidad: 'porcentaje', decimales: 1 });

function Diagnostico({ fila, bandas }) {
  const d = diagnosticoFila(fila, bandas);
  if (!d) return <span className="ed-diag ed-diag--neutro">{TEXTO_INSUFICIENTE}</span>;
  return <span className={`ed-diag ed-diag--${tonoDiagnostico(d, bandas)}`}>{d}</span>;
}

/** Columnas comunes de las tablas por docente, módulo y pregunta. */
function columnasEval(bandas, primera) {
  return [
    primera,
    { id: 'n', titulo: 'Respuestas', tipo: 'numero', decimales: 0 },
    { id: 'pct', titulo: '% de satisfacción', tipo: 'numero', barra: true, valor: (f) => pctSatisfaccion(f), render: (f) => pct1(pctSatisfaccion(f)) },
    { id: 'promedio', titulo: 'Promedio', tipo: 'numero', decimales: 2 },
    { id: 'diagnostico', titulo: 'Diagnóstico', valor: (f) => diagnosticoFila(f, bandas) ?? TEXTO_INSUFICIENTE, render: (f) => <Diagnostico fila={f} bandas={bandas} /> },
  ];
}

function BarrasPreguntas({ nombre, filas, bandas }) {
  if (!filas.length) return <EstadoVacio titulo="Sin preguntas" motivo={`Ninguna pregunta tiene ${K_MIN} respuestas o más con estos filtros.`} />;
  return (
    <ol className="ed-barras" aria-label={nombre}>
      {filas.map((f) => {
        const p = pctSatisfaccion(f);
        const d = diagnosticoFila(f, bandas);
        const texto = etiquetaPregunta(f.pregunta);
        return (
          <li key={f.pregunta} className={`ed-barra ed-barra--${tonoDiagnostico(d, bandas)}`} aria-label={`${texto}: ${pct1(p)}, ${d}, ${formatearNumero(f.n, { decimales: 0 })} respuestas`}>
            <span className="ed-barra__texto">{texto}</span>
            <span className="ed-barra__valor">{pct1(p)} <span className={`ed-diag ed-diag--${tonoDiagnostico(d, bandas)}`}>{d}</span></span>
            <span className="ed-barra__pista" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, p))}%` }} /></span>
          </li>
        );
      })}
    </ol>
  );
}

function Comentarios({ params, tp, doc, activa }) {
  const [offset, setOffset] = useState(0);
  const clave = JSON.stringify([params, tp, doc]);
  useEffect(() => { setOffset(0); }, [clave]);
  const extra = { limit: POR_PAGINA, offset };
  if (tp) extra.tipo_pregunta = tp;
  if (doc) extra.docente = Number(doc);
  // Solo DIRECTOR_ACADEMICO y ADMIN (D-E2): para los demás el endpoint responde 403 y el bloque no se muestra.
  const { data, isError } = useQuery({ ...consultas.comentarios(params, extra), enabled: activa !== false, retry: false, placeholderData: keepPreviousData });
  const filas = data?.filas || [];
  if (isError || !filas.length) return null;
  const total = Number(data.total) || filas.length;
  const ini = offset + 1;
  const fin = Math.min(offset + POR_PAGINA, total);
  return (
    <section className="fa-bloque" aria-label="Comentarios abiertos">
      <div className="fa-bloque__titulo"><h3>Comentarios abiertos</h3></div>
      <p className="fa-nota">Comentarios enmascarados: {data.enmascarado}. No se muestra el docente ni ningún identificador.</p>
      <ul className="ed-comentarios">
        {filas.map((c) => (
          <li key={c.id_comentario} className="ed-comentario">
            <p className="ed-comentario__meta">
              {[c.modulo, [c.mes ? nombreMes(c.mes) : null, c.gestion].filter(Boolean).join(' '), etiquetaPregunta(c.pregunta)].filter(Boolean).join(' · ')}
            </p>
            <p className="ed-comentario__texto">{c.comentario}</p>
          </li>
        ))}
      </ul>
      <nav className="ed-paginacion" aria-label="Paginación de comentarios">
        <button type="button" className="tb-btn" onClick={() => setOffset(Math.max(0, offset - POR_PAGINA))} disabled={offset === 0}>Anterior</button>
        <span aria-live="polite">Comentarios {formatearNumero(ini, { decimales: 0 })}–{formatearNumero(fin, { decimales: 0 })} de {formatearNumero(total, { decimales: 0 })}</span>
        <button type="button" className="tb-btn" onClick={() => setOffset(offset + POR_PAGINA)} disabled={fin >= total}>Siguiente</button>
      </nav>
    </section>
  );
}

export default function DesempenoDocente({ params = {}, activa }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const tp = searchParams.get('tp') || '';
  const doc = searchParams.get('doc') || '';
  const verTodasRef = useRef(null);
  const [panel, setPanel] = useState(false);

  const escribir = useCallback((clave, valor) => {
    const sig = new URLSearchParams(searchParams);
    if (valor) sig.set(clave, valor); else sig.delete(clave);
    setSearchParams(sig, { replace: true });
  }, [searchParams, setSearchParams]);

  const extraBase = { limit: 200, ...(tp ? { tipo_pregunta: tp } : {}) };
  // Lista de docentes para el selector: sin el filtro de docente, así no se pierden las demás opciones.
  const lista = useQuery({ ...consultas.docentes(params, extraBase), enabled: activa !== false, placeholderData: keepPreviousData });
  const { data, isLoading, isError } = useQuery({
    ...consultas.docentes(params, doc ? { ...extraBase, docente: Number(doc) } : extraBase),
    enabled: activa !== false,
    placeholderData: keepPreviousData,
  });

  const bandas = useMemo(() => bandasDe(data?.bandas), [data]);
  const total = data?.total;
  const pct = pctSatisfaccion(total);
  const diag = total ? diagnosticoFila(total, bandas) : null;
  const escala = escalaMedia(total);
  const opciones = useMemo(() => {
    const base = opcionesDocente(lista.data?.por_docente);
    if (doc && !base.some((o) => o.valor === doc)) {
      const f = data?.por_docente?.find((d) => String(d.id_docente) === doc);
      if (f) base.push({ valor: doc, etiqueta: f.docente });
    }
    return base;
  }, [lista.data, data, doc]);

  const glosario = useMemo(() => ({
    titulo: 'Glosario de evaluación docente',
    terminos: terminosDocentes({ bandas: data?.bandas, formula: data?.formula, criterio: data?.criterio_validez }),
  }), [data]);

  const porDocente = data?.por_docente || [];
  const porModulo = data?.por_modulo || [];
  const porPregunta = data?.por_pregunta || [];
  const { mejores, peores } = useMemo(() => extremosPreguntas(porPregunta, 10), [porPregunta]);

  const colDocente = {
    id: 'docente', titulo: 'Docente', valor: (f) => f.docente,
    render: (f) => (f.id_docente == null
      ? f.docente
      : <button type="button" className="ed-btn-fila" aria-pressed={String(f.id_docente) === doc} title="Filtrar la vista por este docente" onClick={() => escribir('doc', String(f.id_docente))}>{f.docente}</button>),
  };
  const colModulo = { id: 'modulo', titulo: 'Módulo', valor: (f) => f.modulo };
  const colPregunta = { id: 'pregunta', titulo: 'Pregunta', valor: (f) => etiquetaPregunta(f.pregunta) };

  const sinDatos = data && (!total || !total.n);

  return (
    <div className="fa-vista">
      <EncabezadoAcademico
        pregunta="¿Cómo evalúan los estudiantes a sus docentes?"
        contexto="Porcentaje de satisfacción: la suma de las puntuaciones recibidas dividida entre la suma de las puntuaciones máximas posibles de la escala, por cien."
        glosario={glosario}
        noAplicables={data?.filtros_no_aplicables}
      />

      <div className="ed-filtros" role="group" aria-label="Filtros de evaluación docente">
        <div className="ed-campo">
          <label htmlFor="ed-tp">Tipo de pregunta</label>
          <select id="ed-tp" value={tp} onChange={(e) => escribir('tp', e.target.value)}>
            {TIPOS_PREGUNTA.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
          </select>
        </div>
        <div className="ed-campo">
          <label htmlFor="ed-doc">Docente</label>
          <select id="ed-doc" value={doc} onChange={(e) => escribir('doc', e.target.value)}>
            <option value="">Todos los docentes</option>
            {opciones.map((o) => <option key={o.valor} value={o.valor}>{o.etiqueta}</option>)}
          </select>
        </div>
      </div>

      {isLoading && !data ? <Esqueleto nombre="evaluación docente" forma="bloque" />
        : isError && !data ? <EstadoVacio titulo="No se pudo cargar la evaluación docente" motivo="El servicio de evaluación docente no respondió." accion="Vuelva a intentarlo en unos minutos." />
          : sinDatos ? <EstadoVacio titulo="Sin evaluaciones" motivo="La fuente no devolvió respuestas de evaluación con estos filtros." accion="Cambie o limpie los filtros." />
            : data && (
              <>
                <div className="ed-resumen">
                  <div>
                    <ul className="fa-tiles" aria-label="Indicadores de evaluación docente">
                      <li><KpiTile nombre="% de satisfacción" valor={pct} unidad="porcentaje" decimales={1} indice={0} /></li>
                      <li><KpiTile nombre="Promedio" valor={total.promedio ?? null} unidad="numero" decimales={2} indice={1} /></li>
                      <li><KpiTile nombre="Respuestas" valor={total.n} unidad="numero" decimales={0} indice={2} /></li>
                      <li>
                        <article className="ed-diag-tile" aria-label={`Diagnóstico: ${diag ?? TEXTO_INSUFICIENTE}`}>
                          <h3>Diagnóstico</h3>
                          <p>{diag
                            ? <span className={`ed-diag ed-diag--grande ed-diag--${tonoDiagnostico(diag, bandas)}`}>{diag}</span>
                            : <span className="ed-diag ed-diag--grande ed-diag--neutro">{TEXTO_INSUFICIENTE}</span>}
                          </p>
                        </article>
                      </li>
                    </ul>
                    {escala != null && (
                      <p className="fa-nota">El promedio está en la escala de la fuente, con un máximo medio de {formatearNumero(escala, { decimales: Number.isInteger(escala) ? 0 : 1 })} puntos por respuesta.</p>
                    )}
                  </div>
                  <div className="ed-gauge">
                    <Gauge nombre="% de satisfacción" valor={pct} unidad="porcentaje" decimales={1} bandas={bandasGauge(bandas)} />
                  </div>
                </div>

                <section className="fa-bloque" aria-label="Evaluación por docente">
                  <div className="fa-bloque__titulo"><h3>Evaluación por docente</h3></div>
                  {porDocente.length ? (
                    <div className="fa-tabla-wrap">
                      <TablaDensa nombre="evaluación por docente" columnas={columnasEval(bandas, colDocente)} filas={porDocente} idFila={(f, i) => f.id_docente ?? `sin-${i}`} ordenInicial={{ id: 'n', dir: 'desc' }} nombreArchivo="evaluacion-por-docente" />
                    </div>
                  ) : <EstadoVacio titulo="Sin docentes" motivo="La fuente no devolvió docentes con estos filtros." />}
                  <p className="fa-nota">
                    {data.total_docentes > porDocente.length
                      ? `Se muestran los ${formatearNumero(porDocente.length, { decimales: 0 })} docentes con más respuestas de un total de ${formatearNumero(data.total_docentes, { decimales: 0 })}. `
                      : `${formatearNumero(porDocente.length, { decimales: 0 })} docentes. `}
                    Las filas con menos de {K_MIN} respuestas se marcan «{TEXTO_INSUFICIENTE}» y no tienen diagnóstico. Un clic en el docente filtra la vista.
                  </p>
                </section>

                <section className="fa-bloque" aria-label="Evaluación por módulo">
                  <div className="fa-bloque__titulo"><h3>Evaluación por módulo</h3></div>
                  {porModulo.length ? (
                    <div className="fa-tabla-wrap">
                      <TablaDensa nombre="evaluación por módulo" columnas={columnasEval(bandas, colModulo)} filas={porModulo} idFila={(f, i) => f.id_modulo ?? `sin-${i}`} ordenInicial={{ id: 'n', dir: 'desc' }} nombreArchivo="evaluacion-por-modulo" />
                    </div>
                  ) : <EstadoVacio titulo="Sin módulos" motivo="La fuente no devolvió módulos con estos filtros." />}
                </section>

                <section className="fa-bloque" aria-label="Evaluación por pregunta">
                  <div className="fa-bloque__titulo">
                    <h3>Evaluación por pregunta</h3>
                    <button ref={verTodasRef} type="button" className="tb-btn" onClick={() => setPanel(true)}>Ver todas las preguntas</button>
                  </div>
                  <p className="fa-nota">La fuente no clasifica las preguntas en bloques: cada pregunta se muestra con su texto completo. Solo entran preguntas con {K_MIN} respuestas o más.</p>
                  <div className="fa-rejilla">
                    <div>
                      <h4>Las 10 mejor evaluadas</h4>
                      <BarrasPreguntas nombre="Preguntas mejor evaluadas" filas={mejores} bandas={bandas} />
                    </div>
                    <div>
                      <h4>Las 10 peor evaluadas</h4>
                      <BarrasPreguntas nombre="Preguntas peor evaluadas" filas={peores} bandas={bandas} />
                    </div>
                  </div>
                </section>

                <PanelLateral abierto={panel} onCerrar={() => setPanel(false)} titulo="Todas las preguntas" disparadorRef={verTodasRef}>
                  <TablaDensa nombre="evaluación por pregunta" columnas={columnasEval(bandas, colPregunta)} filas={porPregunta} idFila={(f) => f.pregunta} ordenInicial={{ id: 'pct', dir: 'desc' }} nombreArchivo="evaluacion-por-pregunta" />
                </PanelLateral>
              </>
            )}

      <Comentarios params={params} tp={tp} doc={doc} activa={activa} />
      {data?.criterio_validez && <p className="fa-nota">Criterio de validez: {sinCodigos(data.criterio_validez)}.</p>}
    </div>
  );
}
