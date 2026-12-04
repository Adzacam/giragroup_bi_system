import React, { useId, useRef } from 'react';

/**
 * Pestañas accesibles (patrón WAI-ARIA tabs con activación automática).
 * Flechas izquierda/derecha mueven entre pestañas, Inicio/Fin saltan al extremo; solo la activa entra en el Tab.
 * Props: pestanas [{ id, etiqueta }], activa, onCambiar(id), nombre (aria-label), children(idPestana) → contenido.
 */
export default function TabsDrill({ pestanas, activa, onCambiar, nombre = 'Secciones del indicador', renderPanel }) {
  const uid = useId();
  const refs = useRef({});
  const ir = (i) => {
    const t = pestanas[(i + pestanas.length) % pestanas.length];
    onCambiar(t.id);
    refs.current[t.id]?.focus();
  };
  const alTecla = (e, i) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); ir(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); ir(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); ir(0); }
    else if (e.key === 'End') { e.preventDefault(); ir(pestanas.length - 1); }
  };
  return (
    <div className="drill-tabs">
      <div role="tablist" aria-label={nombre} className="drill-tabs__lista">
        {pestanas.map((t, i) => {
          const sel = t.id === activa;
          return (
            <button
              key={t.id}
              ref={(el) => { refs.current[t.id] = el; }}
              type="button"
              role="tab"
              id={`${uid}-tab-${t.id}`}
              aria-selected={sel}
              aria-controls={`${uid}-panel-${t.id}`}
              tabIndex={sel ? 0 : -1}
              className={`drill-tabs__tab ${sel ? 'is-activa' : ''}`.trim()}
              onClick={() => onCambiar(t.id)}
              onKeyDown={(e) => alTecla(e, i)}
            >
              {t.etiqueta}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${uid}-panel-${activa}`}
        aria-labelledby={`${uid}-tab-${activa}`}
        tabIndex={0}
        className="drill-tabs__panel"
      >
        {renderPanel(activa)}
      </div>
    </div>
  );
}
