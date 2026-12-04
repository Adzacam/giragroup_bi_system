import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * Drawer derecho. Props: abierto, onCerrar, titulo, migas [{ id, etiqueta }], onMiga(id), disparadorRef, children.
 * role=dialog aria-modal; Esc cierra; Tab queda atrapado; al cerrar devuelve el foco al disparador.
 */
const FOCABLES = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export default function PanelLateral({ abierto, onCerrar, titulo, migas = [], onMiga, disparadorRef, children, className = '' }) {
  const idTitulo = useId();
  const panelRef = useRef(null);
  const previoRef = useRef(null);

  useEffect(() => {
    if (!abierto) return undefined;
    previoRef.current = disparadorRef?.current ?? document.activeElement;
    const panel = panelRef.current;
    const primero = panel?.querySelector(FOCABLES);
    (primero ?? panel)?.focus();
    const alTecla = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onCerrar?.(); return; }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const f = [...panelRef.current.querySelectorAll(FOCABLES)];
      if (!f.length) { e.preventDefault(); panelRef.current.focus(); return; }
      const a = document.activeElement;
      if (e.shiftKey && (a === f[0] || !panelRef.current.contains(a))) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && (a === f[f.length - 1] || !panelRef.current.contains(a))) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', alTecla, true);
    return () => {
      document.removeEventListener('keydown', alTecla, true);
      const destino = previoRef.current;
      if (destino && typeof destino.focus === 'function') destino.focus();
    };
  }, [abierto]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!abierto) return null;
  return createPortal(
    <div className="tb-panel-capa" data-ui-version="v2">
      <div className="tb-panel-fondo" onClick={onCerrar} aria-hidden="true" />
      <aside ref={panelRef} className={`tb-panel ${className}`.trim()} role="dialog" aria-modal="true" aria-labelledby={idTitulo} tabIndex={-1}>
        <header className="tb-panel__cab">
          {migas.length > 0 && (
            <nav aria-label="Ruta de navegación">
              <ol className="tb-migas">
                {migas.map((m, i) => {
                  const ultima = i === migas.length - 1;
                  return (
                    <li key={m.id}>
                      {ultima ? <span aria-current="page">{m.etiqueta}</span>
                        : <button type="button" className="tb-migas__btn" onClick={() => onMiga?.(m.id)}>{m.etiqueta}</button>}
                    </li>
                  );
                })}
              </ol>
            </nav>
          )}
          <div className="tb-panel__fila">
            <h2 id={idTitulo} className="tb-panel__titulo">{titulo}</h2>
            <button type="button" className="tb-btn" onClick={onCerrar} aria-label={`Cerrar panel ${titulo}`}>Cerrar</button>
          </div>
        </header>
        <div className="tb-panel__cuerpo">{children}</div>
      </aside>
    </div>,
    document.body,
  );
}
