import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import glosarioApi from '../../../api/glosarioApi';
import { combinarTerminos, entradasDeBackend, filtrar, indexar, normalizar } from './glosarioUtils';
import './glosario.css';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function Esqueleto() {
  return (
    <div className="tbg-esqueleto" aria-busy="true" aria-label="Cargando glosario">
      {[0, 1, 2].map((i) => (
        <div key={i} className="tbg-esqueleto__fila" />
      ))}
    </div>
  );
}

function Entrada({ t, mostrarIdentificador, activo }) {
  const ref = useRef(null);
  useEffect(() => {
    if (activo && ref.current?.scrollIntoView) ref.current.scrollIntoView({ block: 'center' });
  }, [activo]);
  return (
    <article ref={ref} className={`tbg-entrada${activo ? ' tbg-entrada--activa' : ''}`} aria-current={activo ? 'true' : undefined}>
      <h3 className="tbg-entrada__titulo">{t.termino}</h3>
      {t.definicion && <p className="tbg-entrada__texto">{t.definicion}</p>}
      <dl className="tbg-entrada__datos">
        {t.como_leerlo && (<><dt>Cómo leerlo</dt><dd>{t.como_leerlo}</dd></>)}
        {t.formula && (<><dt>Fórmula</dt><dd className="tbg-entrada__formula">{t.formula}</dd></>)}
        {t.fuente && (<><dt>Fuente</dt><dd>{t.fuente}</dd></>)}
        {mostrarIdentificador && t.identificador && (<><dt>Identificador</dt><dd>{t.identificador}</dd></>)}
      </dl>
    </article>
  );
}

export function GlosarioVentana({
  abierto, onCerrar, seccion, titulo, terminos = [], terminoInicial, mostrarIdentificador = false,
}) {
  const idTitulo = useId();
  const dialogRef = useRef(null);
  const buscarRef = useRef(null);
  const [consulta, setConsulta] = useState('');
  const [categoria, setCategoria] = useState('');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['glosario', seccion],
    queryFn: () => glosarioApi.obtener(seccion),
    enabled: Boolean(abierto && seccion),
    staleTime: 30 * 60 * 1000,
    retry: 1,
    retryDelay: 200,
  });

  const todos = useMemo(
    () => combinarTerminos(terminos, entradasDeBackend(data)),
    [terminos, data],
  );
  const indice = useMemo(() => indexar(todos), [todos]);
  const categorias = useMemo(() => [...new Set(todos.map((t) => t.categoria))], [todos]);
  const visibles = useMemo(() => filtrar(indice, consulta, categoria), [indice, consulta, categoria]);
  const objetivo = terminoInicial ? normalizar(terminoInicial) : null;

  useEffect(() => {
    if (abierto) { setConsulta(''); setCategoria(''); buscarRef.current?.focus(); }
  }, [abierto]);

  const onKeyDown = useCallback((e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onCerrar?.(); return; }
    if (e.key !== 'Tab') return;
    const els = [...(dialogRef.current?.querySelectorAll(FOCUSABLE) || [])];
    if (!els.length) { e.preventDefault(); return; }
    const first = els[0];
    const last = els[els.length - 1];
    const act = document.activeElement;
    if (e.shiftKey && (act === first || !dialogRef.current.contains(act))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (act === last || !dialogRef.current.contains(act))) { e.preventDefault(); first.focus(); }
  }, [onCerrar]);

  if (!abierto) return null;
  return createPortal(
    <div className="tbg-fondo" onMouseDown={(e) => { if (e.target === e.currentTarget) onCerrar?.(); }}>
      <div ref={dialogRef} className="tbg-ventana" role="dialog" aria-modal="true" aria-labelledby={idTitulo} onKeyDown={onKeyDown}>
        <header className="tbg-ventana__cab">
          <h2 id={idTitulo} className="tbg-ventana__titulo">Glosario{titulo ? `: ${titulo}` : ''}</h2>
          <button type="button" className="tbg-boton tbg-boton--cerrar" aria-label="Cerrar glosario" onClick={onCerrar}>×</button>
        </header>
        <div className="tbg-ventana__busqueda">
          <input
            ref={buscarRef}
            type="search"
            className="tbg-input"
            placeholder="Buscar término, definición o fórmula"
            aria-label="Buscar en el glosario"
            value={consulta}
            onChange={(e) => setConsulta(e.target.value)}
          />
          {categorias.length > 1 && (
            <div className="tbg-chips" role="group" aria-label="Categorías">
              <button type="button" className="tbg-chip" aria-pressed={!categoria} onClick={() => setCategoria('')}>Todas</button>
              {categorias.map((c) => (
                <button key={c} type="button" className="tbg-chip" aria-pressed={categoria === c} onClick={() => setCategoria(c)}>{c}</button>
              ))}
            </div>
          )}
        </div>
        <div className="tbg-ventana__cuerpo">
          {isLoading && <Esqueleto />}
          {isError && (
            <div className="tbg-error" role="alert">
              No se pudo cargar el glosario del servidor. Se muestran solo los términos locales.{' '}
              <button type="button" className="tbg-enlace" onClick={() => refetch()}>Reintentar</button>
            </div>
          )}
          {!isLoading && visibles.length === 0 && (
            <p className="tbg-vacio">Ningún término coincide con la búsqueda.</p>
          )}
          <div role="list" className="tbg-lista">
            {visibles.map((t) => (
              <div role="listitem" key={normalizar(t.termino)}>
                <Entrada t={t} mostrarIdentificador={mostrarIdentificador} activo={objetivo === normalizar(t.termino)} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Botón «?» junto al título de un bloque
export default function GlosarioContextual({ seccion, titulo, etiqueta, ...resto }) {
  const [abierto, setAbierto] = useState(false);
  const btnRef = useRef(null);
  const nombre = etiqueta || titulo || seccion || 'la sección';
  const cerrar = useCallback(() => { setAbierto(false); setTimeout(() => btnRef.current?.focus(), 0); }, []);
  return (
    <>
      <button ref={btnRef} type="button" className="tbg-boton tbg-boton--ayuda" aria-label={`Glosario de ${nombre}`} aria-haspopup="dialog" onClick={() => setAbierto(true)}>?</button>
      <GlosarioVentana abierto={abierto} onCerrar={cerrar} seccion={seccion} titulo={titulo || nombre} {...resto} />
    </>
  );
}

// Envuelve un término en el texto; abre la ventana enfocada en ese término
export function TerminoGlosario({ termino, children, seccion, titulo, ...resto }) {
  const [abierto, setAbierto] = useState(false);
  const btnRef = useRef(null);
  const cerrar = useCallback(() => { setAbierto(false); setTimeout(() => btnRef.current?.focus(), 0); }, []);
  return (
    <>
      <button ref={btnRef} type="button" className="tbg-termino" aria-haspopup="dialog" onClick={() => setAbierto(true)}>{children ?? termino}</button>
      <GlosarioVentana abierto={abierto} onCerrar={cerrar} seccion={seccion} titulo={titulo} terminoInicial={termino} {...resto} />
    </>
  );
}
