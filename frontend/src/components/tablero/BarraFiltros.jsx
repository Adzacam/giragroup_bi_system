import React, { useId, useState, useEffect } from 'react';

/**
 * Selects + búsqueda + chips de filtros activos + «Limpiar». Controlado, sin acoplarse a la URL.
 * Props:
 *  - filtros: [{ id, etiqueta, opciones: [{ valor, etiqueta }], placeholder }]
 *  - chips: [{ id, etiqueta, valor }] (chips conmutables opcionales)
 *  - value: { busqueda: string, filtros: { [id]: valor } }
 *  - onChange(nuevoValue)
 *  - conBusqueda (bool), etiquetaBusqueda, busquedaAlEnviar (bool)
 */
export const VALOR_VACIO = { busqueda: '', filtros: {} };

export default function BarraFiltros({
  filtros = [], chips = [], value = VALOR_VACIO, onChange, conBusqueda = true,
  etiquetaBusqueda = 'Buscar', busquedaAlEnviar = false, nombre = 'Filtros', className = '',
}) {
  const uid = useId();
  const busqueda = value.busqueda ?? '';
  const [borrador, setBorrador] = useState(busqueda);
  useEffect(() => { setBorrador(busqueda); }, [busqueda]);
  const sel = value.filtros ?? {};
  const emitir = (parcial) => onChange?.({ busqueda, filtros: sel, ...parcial });

  const activos = filtros
    .filter((f) => sel[f.id] !== undefined && sel[f.id] !== '' && sel[f.id] !== null)
    .map((f) => {
      const op = f.opciones.find((o) => String(o.valor) === String(sel[f.id]));
      return { id: f.id, etiqueta: f.etiqueta, texto: op ? op.etiqueta : String(sel[f.id]) };
    });
  const hayBusqueda = busqueda.trim() !== '';
  const hayActivos = activos.length > 0 || hayBusqueda;

  const cambiar = (id, valor) => {
    const siguiente = { ...sel };
    if (valor === '') delete siguiente[id]; else siguiente[id] = valor;
    emitir({ filtros: siguiente });
  };

  return (
    <section className={`tb-filtros ${className}`.trim()} aria-label={nombre}>
      <div className="tb-filtros__controles">
        {filtros.map((f) => (
          <div className="tb-campo" key={f.id}>
            <label className="tb-campo__etiqueta" htmlFor={`${uid}-${f.id}`}>{f.etiqueta}</label>
            <select
              id={`${uid}-${f.id}`}
              className="tb-select"
              value={sel[f.id] ?? ''}
              onChange={(e) => cambiar(f.id, e.target.value)}
            >
              <option value="">{f.placeholder ?? 'Todos'}</option>
              {f.opciones.map((o) => <option key={String(o.valor)} value={o.valor}>{o.etiqueta}</option>)}
            </select>
          </div>
        ))}
        {conBusqueda && (
          <div className="tb-campo tb-campo--busqueda">
            <label className="tb-campo__etiqueta" htmlFor={`${uid}-q`}>{etiquetaBusqueda}</label>
            <input
              id={`${uid}-q`}
              type="search"
              className="tb-input"
              value={busquedaAlEnviar ? borrador : busqueda}
              placeholder={busquedaAlEnviar ? 'Escriba y presione Enter' : 'Escriba para buscar'}
              onChange={(e) => {
                if (busquedaAlEnviar) setBorrador(e.target.value);
                else emitir({ busqueda: e.target.value });
              }}
              onKeyDown={(e) => {
                if (busquedaAlEnviar && e.key === 'Enter') {
                  e.preventDefault();
                  emitir({ busqueda: borrador });
                }
              }}
            />
          </div>
        )}
        {busquedaAlEnviar && conBusqueda && (
          <button type="button" className="tb-btn" onClick={() => emitir({ busqueda: borrador })}>
            Buscar
          </button>
        )}
        <button type="button" className="tb-btn" onClick={() => { setBorrador(''); onChange?.({ busqueda: '', filtros: {} }); }} disabled={!hayActivos}>
          Limpiar
        </button>
      </div>
      {chips.length > 0 && (
        <div className="tb-chips" role="group" aria-label="Filtros rápidos">
          {chips.map((c) => {
            const activo = String(sel[c.id] ?? '') === String(c.valor);
            return (
              <button
                key={`${c.id}-${c.valor}`}
                type="button"
                className={`tb-chip ${activo ? 'tb-chip--activo' : ''}`.trim()}
                aria-pressed={activo}
                onClick={() => cambiar(c.id, activo ? '' : c.valor)}
              >
                {c.etiqueta}
              </button>
            );
          })}
        </div>
      )}
      <ul className="tb-chips" aria-label="Filtros activos" aria-live="polite">
        {activos.map((a) => (
          <li className="tb-chip" key={a.id}>
            <span>{a.etiqueta}: {a.texto}</span>
            <button type="button" className="tb-chip__x" aria-label={`Quitar filtro ${a.etiqueta}: ${a.texto}`} onClick={() => cambiar(a.id, '')}>×</button>
          </li>
        ))}
        {hayBusqueda && (
          <li className="tb-chip">
            <span>Búsqueda: {busqueda}</span>
            <button type="button" className="tb-chip__x" aria-label={`Quitar búsqueda ${busqueda}`} onClick={() => emitir({ busqueda: '' })}>×</button>
          </li>
        )}
      </ul>
    </section>
  );
}
