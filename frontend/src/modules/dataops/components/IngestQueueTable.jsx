import React from 'react';
import { FileSpreadsheet, ShieldCheck, Trash2 } from 'lucide-react';
import Button from '../../../components/shared/Button';
import { TablaDensa } from '../../../components/tablero';
import { formatFileSize, isAcademicSourceType, toCanonicalSourceCode, UNRECOGNIZED_SOURCE_LABEL } from '../../../utils/fileTypeDetector';
import { ESCALAS_ACADEMICAS, TIPOS_FUENTE_DATAOPS, getTipoFuenteLabel } from '../../../constants/dataopsConfig';
import { toggleSelectAllQueue, toggleUidSelection } from '../utils/cargaHistorialHelpers';

// Controles de la cola con altura táctil mínima de 32 px (WCAG 2.5.8, F1-ING-05).
const ESTILO_SELECT = { padding: '6px 8px', fontSize: 12.5, minHeight: 32, minWidth: 150, backgroundColor: 'var(--color-paper-white)', color: 'var(--color-ink-black)' };
const ESTILO_BOTON = { padding: '6px 12px', fontSize: 12.5, minHeight: 32 };
const ESTILO_CASILLA = { width: 18, height: 18 };

export default function IngestQueueTable({
  queuedFiles,
  selectedQueueUids,
  setSelectedQueueUids,
  allQueueSelected,
  expandedDetailKey,
  isProcessing,
  isCheckingFiles,
  onChangeFileSourceType,
  onChangeFileScale,
  onTogglePreview,
  onRemoveFile,
}) {
  const columnas = [
    {
      id: 'sel', titulo: 'Incluir', valor: (item) => (selectedQueueUids.includes(item.uid) ? 'Sí' : 'No'),
      render: (item) => (
        <input
          type="checkbox"
          style={ESTILO_CASILLA}
          aria-label={`Seleccionar ${item.file.name}`}
          checked={selectedQueueUids.includes(item.uid)}
          disabled={isProcessing || isCheckingFiles}
          onChange={() => setSelectedQueueUids((prev) => toggleUidSelection(prev, item.uid))}
        />
      ),
    },
    {
      id: 'archivo', titulo: 'Archivo', valor: (item) => item.file.name,
      render: (item) => (
        <>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, color: 'var(--color-ink-black)' }}>
            <FileSpreadsheet size={15} color="var(--color-ink-black)" style={{ flexShrink: 0 }} aria-hidden="true" />
            <span>{item.file.name}</span>
          </span>
          <span style={{ display: 'block', fontSize: 12, color: 'var(--color-slate-gray)', marginTop: 3 }}>
            {formatFileSize(item.file.size)} · {getTipoFuenteLabel(item.sourceType) || 'Por seleccionar'}
          </span>
        </>
      ),
    },
    {
      id: 'tipo', titulo: 'Tipo documental', valor: (item) => getTipoFuenteLabel(item.sourceType) || 'Por seleccionar',
      render: (item) => (
        <select
          aria-label={`Tipo de archivo de ${item.file.name}`}
          disabled={isProcessing}
          value={item.sourceType}
          onChange={(e) => onChangeFileSourceType(item.uid, e.target.value)}
          className="dataops-select"
          style={ESTILO_SELECT}
        >
          <option value="">{UNRECOGNIZED_SOURCE_LABEL}</option>
          {TIPOS_FUENTE_DATAOPS.map((tf) => <option key={tf.code} value={tf.code}>{tf.label}</option>)}
        </select>
      ),
    },
    {
      id: 'escala', titulo: 'Escala', valor: (item) => item.tipoEscala || '',
      render: (item) => {
        if (isAcademicSourceType(item.sourceType)) {
          return (
            <select
              value={item.tipoEscala || ''}
              aria-label={`Escala de notas de ${item.file.name}`}
              disabled={isProcessing}
              onChange={(e) => onChangeFileScale(item.uid, e.target.value)}
              className="dataops-select"
              style={ESTILO_SELECT}
            >
              <option value="">Selecciona la escala de notas</option>
              {ESCALAS_ACADEMICAS.map((esc) => <option key={esc.value} value={esc.value}>{esc.label}</option>)}
            </select>
          );
        }
        if (toCanonicalSourceCode(item.sourceType) === 'EVALUACION_DOCENTE') {
          return <span role="note" style={{ fontSize: 12, color: 'var(--color-slate-gray)' }}>Escala de respuesta: 1 a 5 / 1 a 10 (detectada)</span>;
        }
        return <span style={{ fontSize: 12, color: 'var(--color-slate-gray)' }}>No aplica</span>;
      },
    },
    {
      id: 'proteccion', titulo: 'Protección', valor: () => 'Se protege al procesar',
      render: () => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700, color: 'var(--dataops-success-text)', backgroundColor: 'var(--dataops-success-bg)', padding: '2px 8px', borderRadius: 4 }}>
          <ShieldCheck size={12} aria-hidden="true" /> Se protege al procesar
        </span>
      ),
    },
    // El estado va solo como chip: antes se repetía bajo el nombre del archivo (F1-ING-04).
    { id: 'estado', titulo: 'Estado', valor: (item) => item.status, render: (item) => <span className="chip-cat chip-fecha">{item.status}</span> },
    {
      id: 'acciones', titulo: 'Acciones', valor: () => '',
      render: (item) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Button variant="ghost" type="button" onClick={() => onTogglePreview(item)} aria-label={`${expandedDetailKey === item.uid ? 'Ocultar' : 'Ver'} vista previa de ${item.file.name}`} style={ESTILO_BOTON}>
            {expandedDetailKey === item.uid ? 'Ocultar' : 'Vista previa'}
          </Button>
          <Button variant="ghost" type="button" onClick={() => onRemoveFile(item.uid)} disabled={isProcessing || isCheckingFiles} aria-label={`Quitar ${item.file.name}`} title="Quitar archivo" style={{ ...ESTILO_BOTON, minWidth: 36 }}>
            <Trash2 size={14} aria-hidden="true" />
          </Button>
        </span>
      ),
    },
  ];

  return (
    <div className="dataops-cola">
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, minHeight: 32, marginBottom: 8 }}>
        <input
          type="checkbox"
          style={ESTILO_CASILLA}
          aria-label="Seleccionar todo"
          checked={allQueueSelected}
          disabled={isProcessing || isCheckingFiles}
          onChange={() => setSelectedQueueUids((prev) => toggleSelectAllQueue(queuedFiles, prev))}
        />
        Seleccionar todos los archivos
      </label>
      <TablaDensa nombre="Cola de archivos" columnas={columnas} filas={queuedFiles} idFila={(item) => item.uid} tamPagina={10} nombreArchivo="cola_de_archivos" />
    </div>
  );
}
