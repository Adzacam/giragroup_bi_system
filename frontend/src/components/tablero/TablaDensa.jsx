import React, { useId, useMemo, useRef, useState } from 'react';
import { formatearNumero } from './formato';
import EstadoVacio from './EstadoVacio';

/**
 * Tabla densa. Columnas: { id, titulo, tipo: 'texto'|'numero', valor?: fila=>any, render?: fila=>node,
 * unidad?, decimales?, barra?: true (barra embebida proporcional al máximo de la columna) }.
 * Props: nombre (aria-label), columnas, filas, idFila, tamPagina, ordenInicial {id, dir},
 * expandible: fila=>node, nombreArchivo, onExportar(texto) (para pruebas o envío propio).
 * No calcula totales: las tasas no se suman.
 */
const valorDe = (col, fila) => (col.valor ? col.valor(fila) : fila[col.id]);
const escapar = (v) => {
  let cad = v === null || v === undefined ? '' : String(v);
  // Evita que una celda se interprete como fórmula al abrir el CSV en una hoja de cálculo.
  if (/^[=+@\t\r]/.test(cad)) cad = `'${cad}`;
  return /[",\n\r;]/.test(cad) ? `"${cad.replace(/"/g, '""')}"` : cad;
};

export function aCsv(columnas, filas) {
  const enc = columnas.map((c) => escapar(c.titulo)).join(',');
  const cuerpo = filas.map((f) => columnas.map((c) => escapar(valorDe(c, f))).join(','));
  return [enc, ...cuerpo].join('\r\n');
}

export default function TablaDensa({
  nombre, columnas = [], filas = [], idFila = (f, i) => f.id ?? i, tamPagina = 10,
  ordenInicial = null, expandible, nombreArchivo = 'tabla', onExportar, className = '',
}) {
  const uid = useId();
  const [orden, setOrden] = useState(ordenInicial);
  const [pagina, setPagina] = useState(0);
  const [abiertas, setAbiertas] = useState(() => new Set());
  const [foco, setFoco] = useState(0);
  const filasRef = useRef([]);

  const ordenadas = useMemo(() => {
    if (!orden) return filas;
    const col = columnas.find((c) => c.id === orden.id);
    if (!col) return filas;
    const dir = orden.dir === 'desc' ? -1 : 1;
    return [...filas].sort((a, b) => {
      const va = valorDe(col, a); const vb = valorDe(col, b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (col.tipo === 'numero') return (Number(va) - Number(vb)) * dir;
      return String(va).localeCompare(String(vb), 'es', { numeric: true, sensitivity: 'base' }) * dir;
    });
  }, [filas, columnas, orden]);

  const total = ordenadas.length;
  const paginas = Math.max(1, Math.ceil(total / tamPagina));
  const pag = Math.min(pagina, paginas - 1);
  const ini = pag * tamPagina;
  const visibles = ordenadas.slice(ini, ini + tamPagina);

  const maximos = useMemo(() => {
    const m = {};
    columnas.filter((c) => c.barra).forEach((c) => {
      m[c.id] = Math.max(0, ...filas.map((f) => Math.abs(Number(valorDe(c, f))) || 0));
    });
    return m;
  }, [columnas, filas]);

  const alternarOrden = (id) => {
    setPagina(0);
    setOrden((o) => (o?.id === id ? (o.dir === 'asc' ? { id, dir: 'desc' } : null) : { id, dir: 'asc' }));
  };
  const alternarFila = (clave) => setAbiertas((previo) => {
    const n = new Set(previo); if (n.has(clave)) n.delete(clave); else n.add(clave); return n;
  });
  const moverFoco = (i) => {
    const j = Math.max(0, Math.min(visibles.length - 1, i));
    setFoco(j);
    filasRef.current[j]?.focus();
  };
  const exportar = () => {
    const texto = aCsv(columnas, ordenadas);
    onExportar?.(texto);
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && !onExportar) {
      const url = URL.createObjectURL(new Blob([`\uFEFF${texto}`], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = `${nombreArchivo}.csv`; a.click();
      URL.revokeObjectURL(url);
    }
  };

  if (!filas.length) return <EstadoVacio titulo={`Sin filas en ${nombre}`} motivo="La consulta no devolvió registros." accion="Cambie o limpie los filtros." />;

  return (
    <div className={`tb-tabla-wrap ${className}`.trim()}>
      <div className="tb-tabla-barra">
        <span className="tb-tabla-conteo" aria-live="polite">Mostrando {ini + 1}–{Math.min(ini + tamPagina, total)} de {total}</span>
        <button type="button" className="tb-btn" onClick={exportar}>Exportar CSV</button>
      </div>
      <div className="tb-tabla-scroll">
        <table className="tb-tabla" aria-label={nombre}>
          <thead>
            <tr>
              {expandible && <th scope="col" className="tb-th-exp"><span className="tb-sr">Detalle</span></th>}
              {columnas.map((c) => {
                const activo = orden?.id === c.id;
                return (
                  <th key={c.id} scope="col" className={c.tipo === 'numero' ? 'tb-num' : ''}
                    aria-sort={activo ? (orden.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    <button type="button" className="tb-th-btn" onClick={() => alternarOrden(c.id)}>
                      {c.titulo}
                      <span aria-hidden="true" className="tb-th-flecha">{activo ? (orden.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibles.map((f, i) => {
              const clave = idFila(f, ini + i);
              const abierta = abiertas.has(clave);
              const idDet = `${uid}-d-${i}`;
              return (
                <React.Fragment key={clave}>
                  <tr
                    ref={(el) => { filasRef.current[i] = el; }}
                    tabIndex={i === foco ? 0 : -1}
                    onFocus={() => setFoco(i)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'ArrowDown') { e.preventDefault(); moverFoco(i + 1); }
                      else if (e.key === 'ArrowUp') { e.preventDefault(); moverFoco(i - 1); }
                      else if (e.key === 'Home') { e.preventDefault(); moverFoco(0); }
                      else if (e.key === 'End') { e.preventDefault(); moverFoco(visibles.length - 1); }
                      else if (expandible && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); alternarFila(clave); }
                    }}
                  >
                    {expandible && (
                      <td className="tb-td-exp">
                        <button type="button" className="tb-btn-icono" aria-expanded={abierta} aria-controls={idDet}
                          aria-label={`${abierta ? 'Ocultar' : 'Ver'} detalle de ${String(valorDe(columnas[0], f))}`}
                          onClick={() => alternarFila(clave)}>{abierta ? '−' : '+'}</button>
                      </td>
                    )}
                    {columnas.map((c) => {
                      const v = valorDe(c, f);
                      const contenido = c.render ? c.render(f)
                        : c.tipo === 'numero' ? formatearNumero(v, { unidad: c.unidad, decimales: c.decimales }) : (v ?? '—');
                      const pct = c.barra && maximos[c.id] ? Math.min(100, (Math.abs(Number(v)) / maximos[c.id]) * 100) : null;
                      return (
                        <td key={c.id} className={c.tipo === 'numero' ? 'tb-num' : 'tb-txt'} title={typeof contenido === 'string' ? contenido : undefined}>
                          <span className="tb-celda-valor">{contenido}</span>
                          {pct !== null && <span className="tb-celda-barra" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>}
                        </td>
                      );
                    })}
                  </tr>
                  {expandible && abierta && (
                    <tr className="tb-fila-detalle">
                      <td id={idDet} colSpan={columnas.length + 1}>{expandible(f)}</td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* Con una sola página no hay a dónde ir: sin paginador (y no compite con una paginación del servidor). */}
      {paginas > 1 && (
        <nav className="tb-pag" aria-label={`Paginación de ${nombre}`}>
          <button type="button" className="tb-btn" onClick={() => setPagina(pag - 1)} disabled={pag === 0}>Anterior</button>
          <span>Página {pag + 1} de {paginas}</span>
          <button type="button" className="tb-btn" onClick={() => setPagina(pag + 1)} disabled={pag >= paginas - 1}>Siguiente</button>
        </nav>
      )}
    </div>
  );
}
