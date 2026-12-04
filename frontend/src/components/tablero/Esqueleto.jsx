import React from 'react';

/** Marcador de carga con shimmer ('tarjeta' reserva el alto de un KpiTile para no mover el layout); el CSS lo apaga con prefers-reduced-motion. */
export default function Esqueleto({ nombre = 'contenido', lineas = 3, alto, forma = 'lineas', className = '' }) {
  const bloques = forma === 'bloque' || forma === 'tarjeta' ? 1 : Math.max(1, lineas);
  return (
    <div className={`tb-esq ${className}`.trim()} role="status" aria-busy="true" aria-label={`Cargando ${nombre}`}>
      {Array.from({ length: bloques }, (_, i) => (
        <span
          key={i}
          className={`tb-esq__linea ${forma === 'bloque' ? 'tb-esq__linea--bloque' : forma === 'tarjeta' ? 'tb-esq__linea--tarjeta' : ''}`.trim()}
          style={{ height: alto, width: forma === 'lineas' && i === bloques - 1 && bloques > 1 ? '60%' : undefined }}
        />
      ))}
    </div>
  );
}
