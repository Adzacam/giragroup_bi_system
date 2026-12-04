import React from 'react';

// Respeta prefers-reduced-motion en el indicador (los avisos lo hacen en services/sileoToast.js).
const CSS = `
@media (prefers-reduced-motion: reduce) {
  .gira-sin-conexion__punto { animation: none; }
}
.gira-sin-conexion {
  position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 99998;
  display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px; border-radius: 999px;
  background: var(--color-toast-background); color: var(--color-pure-white);
  border: 1.5px solid var(--sileo-state-warning); font: 13px/1.2 var(--font-v2-sans);
}
.gira-sin-conexion__punto { width: 8px; height: 8px; border-radius: 50%; background: var(--sileo-state-error); animation: gira-sin-conexion-pulso 1.6s ease-in-out infinite; }
@keyframes gira-sin-conexion-pulso { 50% { opacity: 0.35; } }
`;

/** Aviso visible solo con el socket caido; role=status + aria-live lo anuncia a lectores de pantalla. */
export default function IndicadorConexion({ caido }) {
  if (!caido) return null;
  return (
    <>
      <style>{CSS}</style>
      <div role="status" aria-live="polite" aria-atomic="true" data-testid="indicador-conexion" className="gira-sin-conexion">
        <span className="gira-sin-conexion__punto" aria-hidden="true" />
        <span>Sin conexión</span>
      </div>
    </>
  );
}
