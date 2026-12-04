import React, { useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import MargenProgramas from './rentabilidad/MargenProgramas';
import TechosConvenio from './rentabilidad/TechosConvenio';
import './area/area.css';
import './rentabilidad/rentabilidad.css';

export const SUBVISTAS = [
  { id: 'margen', titulo: 'Margen por programa' },
  { id: 'convenios', titulo: 'Convenios' },
];

export default function RentabilidadProgramas({ filtros, params, setFiltros, activa }) {
  const [sp, setSp] = useSearchParams();
  const sub = sp.get('sub') === 'convenios' ? 'convenios' : 'margen';
  const refs = useRef([]);

  const elegir = (id) => setSp((prev) => { const n = new URLSearchParams(prev); n.set('sub', id); return n; }, { replace: true });
  const alTeclear = (e, i) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const j = (i + (e.key === 'ArrowRight' ? 1 : -1) + SUBVISTAS.length) % SUBVISTAS.length;
    elegir(SUBVISTAS[j].id);
    refs.current[j]?.focus();
  };

  return (
    <div className="fa-vista">
      <div className="rp-subtabs" role="tablist" aria-label="Secciones de rentabilidad">
        {SUBVISTAS.map((s, i) => (
          <button
            key={s.id} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={`rp-tab-${s.id}`}
            className="rp-subtab" aria-selected={sub === s.id} aria-controls={`rp-panel-${s.id}`}
            tabIndex={sub === s.id ? 0 : -1} onClick={() => elegir(s.id)} onKeyDown={(e) => alTeclear(e, i)}
          >{s.titulo}</button>
        ))}
      </div>
      <div role="tabpanel" id={`rp-panel-${sub}`} aria-labelledby={`rp-tab-${sub}`}>
        {sub === 'convenios'
          ? <TechosConvenio filtros={filtros} params={params} setFiltros={setFiltros} activa={activa} />
          : <MargenProgramas filtros={filtros} params={params} setFiltros={setFiltros} activa={activa} />}
      </div>
    </div>
  );
}
