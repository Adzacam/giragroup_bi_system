import React from 'react';

/** Tarjeta de cifra de la auditoría: etiqueta en casing normal, acento solo en el icono. */
export default function KpiAuditoria({ icono: Icono, etiqueta, valor, unidad, nota, acento }) {
  return (
    <div className="aud-kpi" style={acento ? { '--aud-acento': acento } : undefined}>
      <div className="aud-kpi__cab">
        <div className="aud-kpi__icono"><Icono size={18} aria-hidden="true" /></div>
        <h3 className="aud-kpi__etiqueta">{etiqueta}</h3>
      </div>
      <div className="aud-kpi__valor serif-display">{valor} {unidad}</div>
      <div className="aud-kpi__nota">{nota}</div>
    </div>
  );
}
