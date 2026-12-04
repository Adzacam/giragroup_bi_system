import React from 'react';
import { FileSpreadsheet, ShieldCheck } from 'lucide-react';
import { TablaDensa } from '../../../components/tablero';
import AnimatedNumberV2 from '../../../v2/motion/AnimatedNumberV2';

export default function IngestBatchFilesTable({ prepKpis, inspectedFiles = [] }) {
  const columnas = [
    {
      id: 'archivo', titulo: 'Archivo', valor: (item) => item.nombre,
      render: (item) => (
        <>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, color: 'var(--color-ink-black)' }}>
            <FileSpreadsheet size={15} color="var(--color-ink-black)" aria-hidden="true" />
            <span>{item.nombre}</span>
          </span>
          <span style={{ display: 'block', fontSize: 12, color: 'var(--color-slate-gray)', marginTop: 3 }}>
            Fechas: {item.fechas}
          </span>
        </>
      ),
    },
    { id: 'origen', titulo: 'Origen detectado', valor: (item) => item.origen, render: (item) => <span className="chip-cat chip-origen" style={{ fontWeight: 700 }}>{item.origen}</span> },
    { id: 'filas', titulo: 'Filas', tipo: 'numero', valor: (item) => (typeof item.filas === 'number' ? item.filas : null), render: (item) => <span style={{ fontFamily: 'var(--font-mono)' }}>{typeof item.filas === 'number' ? item.filas.toLocaleString('es-BO') : item.filas}</span> },
    {
      id: 'proteccion', titulo: 'Protección', valor: () => 'Protección del servidor',
      render: () => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700, color: 'var(--dataops-success-text)', backgroundColor: 'var(--dataops-success-bg)', padding: '2px 8px', borderRadius: 4 }}>
          <ShieldCheck size={12} aria-hidden="true" /> Protección del servidor
        </span>
      ),
    },
    { id: 'estado', titulo: 'Estado', valor: (item) => item.estado, render: (item) => <span className="chip-cat chip-fecha">{item.estado}</span> },
  ];
  return (
    <>
      {prepKpis && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 14 }}>
          {prepKpis.map(([label, value]) => (
            <div key={label} style={{ padding: '12px 16px', borderRadius: 10, border: '1px solid var(--color-border)', backgroundColor: 'var(--color-mist-gray)' }}>
              <p style={{ color: 'var(--color-slate-gray)', fontSize: 12, margin: 0 }}>{label}</p>
              <p style={{ color: 'var(--color-ink-black)', fontSize: 20, fontWeight: 700, margin: '4px 0 0' }}>
                {value == null ? 'Sin dato' : <AnimatedNumberV2 value={value.toLocaleString('es-BO')} />}
              </p>
            </div>
          ))}
        </div>
      )}
      <TablaDensa
        nombre="Archivos del lote"
        columnas={columnas}
        filas={inspectedFiles}
        idFila={(item) => item.key}
        tamPagina={10}
        nombreArchivo="archivos_del_lote"
        expandible={(item) => (
          <div className="dataops-row-detail">
            <span><strong>Archivo:</strong> {item.nombre}</span>
            <span><strong>Origen:</strong> {item.origen}</span>
            <span><strong>Registros:</strong> {item.filas}</span>
            <span><strong>Fechas:</strong> {item.fechas}</span>
            <span><strong>Estado:</strong> {item.estado}</span>
          </div>
        )}
      />
    </>
  );
}
