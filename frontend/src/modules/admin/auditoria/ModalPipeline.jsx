import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Terminal, X, UploadCloud, RefreshCw, Play, CheckCircle2, AlertTriangle, AlertCircle } from 'lucide-react';
import { auditApi } from '../../../api/auditApi';
import { sileoToast } from '../../../services/sileoToast';

const FOCABLES = 'a[href],button:not([disabled]),input:not([disabled]):not([type="file"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Diálogo accesible para ejecutar el pipeline bajo demanda (F1-AUD-01): role=dialog, aria-modal,
 * foco inicial, Escape, foco atrapado y retorno del foco. Pide confirmación antes de ejecutar.
 * Mismo endpoint y mismos parámetros que antes (auditApi.triggerManualPipeline).
 */
export default function ModalPipeline({ abierto, onCerrar, onEjecutado }) {
  const uid = useId();
  const dialogoRef = useRef(null);
  const previoRef = useRef(null);
  const archivoRef = useRef(null);
  const [manualDocId, setManualDocId] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [ejecutando, setEjecutando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [arrastrando, setArrastrando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);

  const cerrar = () => { if (!ejecutando) onCerrar?.(); };

  useEffect(() => {
    if (!abierto) {
      setConfirmando(false);
      return undefined;
    }
    previoRef.current = document.activeElement;
    const primero = dialogoRef.current?.querySelector(FOCABLES);
    (primero ?? dialogoRef.current)?.focus();
    const alTecla = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); if (!ejecutando) onCerrar?.(); return; }
      if (e.key !== 'Tab' || !dialogoRef.current) return;
      const f = [...dialogoRef.current.querySelectorAll(FOCABLES)];
      if (!f.length) { e.preventDefault(); dialogoRef.current.focus(); return; }
      const a = document.activeElement;
      if (e.shiftKey && (a === f[0] || !dialogoRef.current.contains(a))) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && (a === f[f.length - 1] || !dialogoRef.current.contains(a))) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', alTecla, true);
    return () => {
      document.removeEventListener('keydown', alTecla, true);
      const destino = previoRef.current;
      if (destino && typeof destino.focus === 'function') destino.focus();
    };
  }, [abierto]); // eslint-disable-line react-hooks/exhaustive-deps

  const alArrastrar = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') setArrastrando(true);
    else if (e.type === 'dragleave') setArrastrando(false);
  };

  const alSoltar = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setArrastrando(false);
    const archivo = e.dataTransfer?.files?.[0];
    if (!archivo) return;
    const ext = archivo.name.split('.').pop().toLowerCase();
    if (['xlsx', 'csv'].includes(ext)) setSelectedFile(archivo);
    else {
      sileoToast.icon({
        title: 'Formato no admitido',
        description: 'Solo se admiten archivos .xlsx y .csv.',
        icon: <AlertCircle size={16} color="var(--color-alert-red)" />,
      });
    }
  };

  const alEnviar = async (e) => {
    e.preventDefault();
    if (!selectedFile && !manualDocId) {
      sileoToast.icon({
        title: 'Faltan datos',
        description: 'Elige un archivo (.xlsx o .csv) o escribe el número de un documento existente.',
        icon: <AlertCircle size={16} color="var(--color-alert-red)" />,
      });
      return;
    }
    if (!confirmando) { setConfirmando(true); return; }

    setEjecutando(true);
    setResultado(null);
    try {
      const docIdNum = manualDocId ? parseInt(manualDocId, 10) : undefined;
      const res = await auditApi.triggerManualPipeline({ file: selectedFile || undefined, docId: docIdNum });
      setResultado(res);
      setConfirmando(false);
      sileoToast.icon({
        title: 'Pipeline ejecutado',
        description: `Procesamiento completado en ${res.tiempo_total_ms?.toFixed(0) || 0} ms.`,
        icon: <CheckCircle2 size={16} color="var(--color-alert-green)" />,
      });
      onEjecutado?.(res);
    } catch (err) {
      sileoToast.icon({
        title: 'No se pudo ejecutar',
        description: err.response?.data?.detail || err.message || 'Error en la ejecución del pipeline.',
        icon: <AlertTriangle size={16} color="var(--color-alert-red)" />,
      });
      setConfirmando(false);
    } finally {
      setEjecutando(false);
    }
  };

  if (!abierto) return null;

  const confianza = ((resultado?.nivel_confianza_promedio > 1 ? resultado?.nivel_confianza_promedio : (resultado?.nivel_confianza_promedio || 0) * 100) || 0).toFixed(1);
  const sinSeleccion = !selectedFile && !manualDocId;

  return createPortal(
    <div className="aud-capa" data-ui-version="v2" onClick={cerrar}>
      <div
        ref={dialogoRef}
        className="aud-dialogo"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-titulo`}
        aria-describedby={`${uid}-sub`}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="aud-dialogo__cab">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--v2-tab-text-muted)', marginBottom: 4, fontSize: 12.5, fontWeight: 600 }}>
              <Terminal size={16} aria-hidden="true" /> Procesamiento directo
            </div>
            <h2 id={`${uid}-titulo`} className="serif-heading aud-dialogo__titulo">Ejecutar pipeline bajo demanda</h2>
            <p id={`${uid}-sub`} className="aud-dialogo__sub">
              Lectura del archivo, reglas de calidad y carga a las tablas de hechos del almacén de datos.
            </p>
          </div>
          <button type="button" className="aud-dialogo__cerrar" onClick={cerrar} disabled={ejecutando} aria-label="Cerrar diálogo">
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={alEnviar}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginBottom: 22 }}>
            <div>
              <span className="aud-campo" id={`${uid}-archivo`}>Archivo (.xlsx o .csv)</span>
              <input
                ref={archivoRef}
                type="file"
                accept=".xlsx,.csv"
                tabIndex={-1}
                style={{ display: 'none' }}
                onChange={(e) => { if (e.target.files?.[0]) setSelectedFile(e.target.files[0]); }}
              />
              <button
                type="button"
                className={`aud-soltar${arrastrando ? ' is-activo' : ''}`}
                aria-labelledby={`${uid}-archivo`}
                aria-describedby={`${uid}-archivo-estado`}
                onDragEnter={alArrastrar}
                onDragLeave={alArrastrar}
                onDragOver={alArrastrar}
                onDrop={alSoltar}
                onClick={() => archivoRef.current?.click()}
              >
                <UploadCloud size={30} aria-hidden="true" style={{ margin: '0 auto 8px', display: 'block' }} />
                <span id={`${uid}-archivo-estado`}>
                  {selectedFile ? (
                    <>
                      <strong className="aud-soltar__linea">{selectedFile.name}</strong>
                      <span className="aud-soltar__ayuda">{(selectedFile.size / 1024).toFixed(1)} KB · pulsa para reemplazar</span>
                    </>
                  ) : (
                    <>
                      <span className="aud-soltar__linea">Arrastra el archivo aquí o pulsa para examinar</span>
                      <span className="aud-soltar__ayuda">Excel (.xlsx) o CSV delimitado por comas</span>
                    </>
                  )}
                </span>
              </button>
            </div>

            <div>
              <label className="aud-campo" htmlFor={`${uid}-doc`}>O procesa un documento existente (opcional)</label>
              <input
                id={`${uid}-doc`}
                type="number"
                min="1"
                className="form-input"
                placeholder="Ej. 12"
                value={manualDocId}
                onChange={(e) => setManualDocId(e.target.value)}
                style={{ width: '100%', padding: '9px 12px', fontSize: 13, borderRadius: 'var(--radius-inputs)' }}
              />
              <span className="aud-ayuda">Número de documento registrado en origen documental y lotes.</span>
            </div>
          </div>

          {confirmando && (
            <div className="aud-confirma" role="alert">
              <strong>Confirma la ejecución.</strong> Esto procesará {selectedFile ? `el archivo «${selectedFile.name}»` : `el documento ${manualDocId}`}
              {selectedFile && manualDocId ? ` y el documento ${manualDocId}` : ''} y cargará los hechos válidos en el almacén de datos.
              <ul>
                <li>La carga queda registrada en la bitácora de auditoría.</li>
                <li>Los registros con baja confianza pasan a la cola de revisión humana.</li>
              </ul>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
            <button type="button" className="btn-pill-ghost aud-btn" onClick={confirmando ? () => setConfirmando(false) : cerrar} disabled={ejecutando}>
              {confirmando ? 'Volver' : 'Cancelar'}
            </button>
            <button
              type="submit"
              className="btn-pill-dark aud-btn aud-btn--solido"
              disabled={ejecutando || sinSeleccion}
              style={{ opacity: ejecutando || sinSeleccion ? 0.6 : 1 }}
            >
              {ejecutando ? (<><RefreshCw size={15} className="spin" aria-hidden="true" /> Ejecutando…</>)
                : confirmando ? (<><Play size={15} fill="currentColor" aria-hidden="true" /> Confirmar y ejecutar</>)
                  : (<><Play size={15} fill="currentColor" aria-hidden="true" /> Revisar y ejecutar</>)}
            </button>
          </div>
        </form>

        {resultado && (
          <div role="status" style={{ borderTop: '1px solid var(--v2-tab-border)', paddingTop: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <CheckCircle2 size={18} color="var(--v2-tab-ok)" aria-hidden="true" />
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>Resultado de la ejecución: {resultado.status || 'completado'}</h3>
            </div>
            <dl className="aud-telemetria">
              <div><dt>Tiempo total</dt><dd>{resultado.tiempo_total_ms?.toFixed(0)} ms</dd></div>
              <div><dt>Filas procesadas</dt><dd>{resultado.total_filas_procesadas}</dd></div>
              <div><dt>Cargados al almacén</dt><dd>{resultado.hechos_cargados_dw}</dd></div>
              <div><dt>A revisión</dt><dd>{resultado.entidades_derivadas_staging}</dd></div>
              <div><dt>Confianza media</dt><dd>{confianza}%</dd></div>
            </dl>
            {resultado.requiere_revision_humana && (
              <div className="aud-aviso" style={{ marginBottom: 0 }}>
                Hay entidades con confianza bajo el umbral o sin llave resuelta. Se derivaron a la <strong>cola de revisión humana</strong>.
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
