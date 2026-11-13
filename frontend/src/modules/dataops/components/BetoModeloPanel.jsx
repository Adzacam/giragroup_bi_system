import React, { useState } from 'react';
import Button from '../../../components/shared/Button';
import { fmtNum, fmtPct } from './BetoMetricasTablas';
import './BetoModelo.css';

export const MINIMO_POR_DEFECTO = 50;
const FASES = { preparando: 'Preparando el entrenamiento', entrenando: 'Entrenando', evaluando: 'Evaluando contra la puerta de calidad' };
const ESTADOS = {
  PROMOVIDA: 'Promovida', RETIRADA: 'Retirada', NO_PROMOVIDA: 'No promovida', ENTRENANDO: 'Entrenando',
  EVALUANDO: 'Evaluando', CANCELADA: 'Cancelada', ERROR: 'Con error',
};

export function fmtFecha(iso) {
  if (!iso) return 'Sin dato';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Sin dato' : d.toLocaleDateString('es-BO', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

export function fmtDuracion(seg) {
  if (typeof seg !== 'number' || !Number.isFinite(seg) || seg < 0) return null;
  if (seg < 90) return 'menos de 2 min';
  const min = Math.round(seg / 60);
  if (min < 90) return `unos ${min} min`;
  return `unas ${(min / 60).toLocaleString('es-BO', { maximumFractionDigits: 1 })} h`;
}

export function puedeActivar(v) {
  return !!v && !v.activo && (v.estado === 'PROMOVIDA' || v.estado === 'RETIRADA');
}

// Confirmación en línea (sin ventanas del navegador): el primer clic pide confirmar, el segundo ejecuta.
function BotonConfirmado({ etiqueta, pregunta, confirmar, onConfirm, cargando = false, peligro = false }) {
  const [pide, setPide] = useState(false);
  if (!pide) {
    return (
      <Button variant="ghost" className={peligro ? 'dataops-btn-danger' : ''} isLoading={cargando}
        loadingText="Procesando…" onClick={() => setPide(true)} style={{ padding: '4px 12px', fontSize: 12 }}>{etiqueta}</Button>
    );
  }
  return (
    <span className="bmv__confirma" role="alertdialog" aria-label={pregunta}>
      <span>{pregunta}</span>
      <Button variant="ghost" className={peligro ? 'dataops-btn-danger' : ''} style={{ padding: '4px 10px', fontSize: 12 }}
        onClick={() => { setPide(false); onConfirm(); }}>{confirmar}</Button>
      <Button variant="ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setPide(false)}>No</Button>
    </span>
  );
}

export function CabeceraVersion({ estado }) {
  const version = estado?.activa?.version;
  if (!version) return null;
  const esTesis = version === (estado.version_tesis || 'beto-v2');
  return (
    <div className="bmv__fila" style={{ marginBottom: 14 }}>
      <p className="bmv__texto">Versión activa: <strong>{version}</strong></p>
      {esTesis && <span className="bmv__etiqueta">Versión de la tesis</span>}
    </div>
  );
}

export function AvisoEjemplos({ estado, esAdmin, accion, onEntrenar }) {
  if (!estado || estado.entrenamiento) return null;
  const ej = estado.ejemplos_nuevos || {};
  const minimo = ej.minimo ?? MINIMO_POR_DEFECTO;
  let texto;
  let boton = false;
  if (ej.disponible === false) {
    texto = 'El conteo de ejemplos nuevos no está disponible por ahora.';
  } else if (estado.puede_entrenar) {
    texto = `Hay ${ej.n} ${ej.n === 1 ? 'ejemplo nuevo' : 'ejemplos nuevos'} de la bandeja de revisión.`;
    boton = esAdmin;
  } else if (typeof ej.n === 'number' && ej.n < minimo) {
    texto = `${ej.n} de ${minimo} ejemplos para poder entrenar.`;
  } else {
    texto = `Hay ${ej.n} ejemplos nuevos de la bandeja de revisión. ${estado.razon || ''}`.trim();
  }
  return (
    <section className="floating-artifact bmv" aria-label="Ejemplos nuevos de la bandeja de revisión">
      <div className="bmv__fila">
        <p className="bmv__texto" style={{ flex: 1 }}>{texto}</p>
        {boton && (
          <Button variant="dark" onClick={onEntrenar} isLoading={accion?.tipo === 'entrenar'} loadingText="Iniciando…"
            style={{ padding: '6px 16px', fontSize: 13 }}>Entrenar</Button>
        )}
      </div>
      {accion?.tipo === null && !accion?.version && accion?.error && <p className="bmv__error" role="alert">{accion.error}</p>}
    </section>
  );
}

export function ProgresoEntrenamiento({ entrenamiento, esAdmin, accion, onCancelar }) {
  if (!entrenamiento) return null;
  const { fase, epoch, epochs, procesados, total, eta_s: eta, eventos = [], version } = entrenamiento;
  const pct = total > 0 ? Math.min(100, Math.round((procesados / total) * 100)) : 0;
  const restante = fmtDuracion(eta);
  return (
    <section className="floating-artifact bmv" role="status" aria-live="polite" aria-label="Entrenamiento en curso">
      <h3 className="bmv__tit">Entrenando {version || 'una versión nueva'}</h3>
      <div className="bmv__fila">
        <p className="bmv__texto" style={{ flex: 1 }}>
          {FASES[fase] || 'Entrenando'}{fase === 'entrenando' && epoch ? `. Época ${epoch} de ${epochs}` : ''}
        </p>
        <span className="bmv__texto" style={{ fontVariantNumeric: 'tabular-nums' }}>{pct} %</span>
        {esAdmin && (
          <BotonConfirmado etiqueta="Cancelar" peligro pregunta="¿Cancelar el entrenamiento?" confirmar="Sí, cancelar"
            cargando={accion?.tipo === 'cancelar'} onConfirm={() => onCancelar(entrenamiento.id_tarea)} />
        )}
      </div>
      <div className="bmv__barra" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Avance del entrenamiento">
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="bmv__nota">{restante ? `Tiempo restante estimado: ${restante}.` : 'Tiempo restante: calculando.'}</p>
      {eventos.length > 0 && (
        <ul className="bmv__epocas" aria-label="Épocas terminadas">
          {eventos.map((ev) => (
            <li key={`${ev.epoch}-${ev.n ?? ''}`}>Época {ev.epoch} de {ev.epochs ?? epochs}: F1 en validación {fmtNum(ev.dev_f1, 4)}</li>
          ))}
        </ul>
      )}
      {accion?.tipo === null && !accion?.version && accion?.error && <p className="bmv__error" role="alert">{accion.error}</p>}
    </section>
  );
}

function ResultadoPuerta({ puerta }) {
  if (!puerta || typeof puerta.pasa !== 'boolean') return <span>Sin dato</span>;
  return <span>{puerta.pasa ? 'Superada' : 'No superada'}</span>;
}

export function HistorialVersiones({ versiones, esAdmin, accion, onActivar, versionTesis = 'beto-v2' }) {
  if (!versiones || versiones.length === 0) return null;
  return (
    <section className="floating-artifact bmv" aria-label="Historial de versiones">
      <h3 className="bmv__tit">Historial de versiones</h3>
      <div style={{ overflowX: 'auto' }} tabIndex={0} role="region" aria-label="Historial de versiones del modelo">
        <table className="dataops-table bmv__tabla">
          <thead>
            <tr><th>Versión</th><th>Fecha</th><th>Ejemplos de la bandeja</th><th>F1 estricto en gold_510</th><th>Puerta</th><th>Estado</th><th>Acción</th></tr>
          </thead>
          <tbody>
            {versiones.map((v) => {
              const tesis = v.es_version_tesis || v.version === versionTesis;
              const motivos = Array.isArray(v.puerta?.motivos) ? v.puerta.motivos.join('; ') : '';
              return (
                <tr key={v.version}>
                  <td>
                    <strong>{v.version}</strong>
                    {v.activo && <div className="bmv__motivo">Activa</div>}
                    {tesis && <div><span className="bmv__etiqueta">Versión de la tesis</span></div>}
                  </td>
                  <td>{fmtFecha(v.promovido_en || v.creado_en)}</td>
                  <td>{typeof v.n_ejemplos_hitl === 'number' ? v.n_ejemplos_hitl.toLocaleString('es-BO') : 'Sin dato'}</td>
                  <td>{fmtPct(v.f1_gold_estricto)}</td>
                  <td>
                    <ResultadoPuerta puerta={v.puerta} />
                    {v.estado === 'NO_PROMOVIDA' && motivos && <p className="bmv__motivo">Motivo: {motivos}</p>}
                  </td>
                  <td>{ESTADOS[v.estado] || v.estado}</td>
                  <td>
                    {esAdmin && puedeActivar(v) && (
                      <BotonConfirmado etiqueta="Activar" pregunta={`¿Activar ${v.version}?`} confirmar="Sí, activar"
                        cargando={accion?.tipo === 'activar' && accion.version === v.version} onConfirm={() => onActivar(v.version)} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {accion?.tipo === null && accion?.version && accion?.error && <p className="bmv__error" role="alert">{accion.error}</p>}
    </section>
  );
}
