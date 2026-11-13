import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Cpu } from 'lucide-react';
import Button from '../../../components/shared/Button';
import { useAuth } from '../../../context/AuthContext';
import useBetoModelo from '../hooks/useBetoModelo';
import BetoMetricasTablas, { fmtNum, filasPorTipo } from './BetoMetricasTablas';
import BetoAporteMedido from './BetoAporteMedido';
import { AvisoEjemplos, CabeceraVersion, HistorialVersiones, ProgresoEntrenamiento } from './BetoModeloPanel';

const NOTA = { fontSize: 12, color: 'var(--color-slate-gray)', margin: '0 0 16px', lineHeight: 1.45 };

// Contenido de la ventana, sin ganchos: recibe los datos ya cargados (probable con renderToStaticMarkup).
export function BetoMetricasContenido({ estado, versiones, metricas, error, accion = {}, esAdmin = false, onEntrenar, onCancelar, onActivar }) {
  const versionTesis = estado?.version_tesis || 'beto-v2';
  const tesis = (versiones || []).find((v) => v.es_version_tesis || v.version === versionTesis);
  const activa = estado?.activa?.version;
  const f1Activa = metricas?.f1_gold_estricto ?? estado?.activa?.f1_gold_estricto ?? null;
  const cargando = !estado && !error;

  return (
    <>
      {error && !estado && (
        <p className="bmv__error" role="alert" style={{ marginBottom: 16 }}>{error} Se vuelve a intentar sola cada minuto.</p>
      )}
      {cargando && <p style={NOTA} role="status">Consultando el estado del modelo…</p>}
      {estado && <CabeceraVersion estado={estado} />}
      {estado && error && <p className="bmv__error" role="alert" style={{ margin: '0 0 12px' }}>{error}</p>}
      <AvisoEjemplos estado={estado} esAdmin={esAdmin} accion={accion} onEntrenar={onEntrenar} />
      <ProgresoEntrenamiento entrenamiento={estado?.entrenamiento} esAdmin={esAdmin} accion={accion} onCancelar={onCancelar} />

      <BetoAporteMedido />
      <p style={{ ...NOTA, marginTop: -8 }}>Resultados medidos con {versionTesis}.</p>

      {activa && (
        <BetoMetricasTablas
          porClase={filasPorTipo(metricas)}
          versionActiva={metricas?.version || activa}
          f1Activa={f1Activa}
          f1Tesis={tesis?.f1_gold_estricto ?? null}
          versionTesis={versionTesis}
        />
      )}

      <HistorialVersiones versiones={versiones} esAdmin={esAdmin} accion={accion} onActivar={onActivar} versionTesis={versionTesis} />

      {metricas && (
        <p style={{ fontSize: 12, color: 'var(--color-slate-gray)', margin: 0, lineHeight: 1.45 }}>
          Modelo base: <strong>{metricas.modelo_base || 'Sin dato'}</strong>. Mejor F1 en validación: <strong>{fmtNum(metricas.best_dev_f1, 4)}</strong>
          {metricas.best_epoch != null ? `, época ${metricas.best_epoch}` : ''}.
        </p>
      )}
    </>
  );
}

// Ventana de métricas: datos vivos del registro de versiones; consulta solo mientras está abierta.
export default function BetoMetricasModal({ isOpen, onClose }) {
  const { role } = useAuth();
  const modelo = useBetoModelo(!!isOpen);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prevOverflow; window.removeEventListener('keydown', onKey); };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const modalContent = (
    <div className="modal-backdrop show" style={{ zIndex: 2000, padding: 16 }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="modal-panel" role="dialog" aria-modal="true" aria-label="Métricas del Modelo BETO" style={{ maxWidth: 880, width: '100%', maxHeight: '90vh', overflowY: 'auto', overscrollBehavior: 'contain', padding: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 18 }}>
          <div>
            <h2 className="serif-heading" style={{ fontSize: 20, display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <Cpu size={20} color="var(--color-gira-gold, #D99B26)" /> Métricas del Modelo BETO
            </h2>
            <p style={{ fontSize: 12.5, color: 'var(--color-slate-gray)', marginTop: 4 }}>
              Cifras medidas; cada una indica sobre qué base se obtuvo.
            </p>
          </div>
          <Button variant="ghost" type="button" aria-label="Cerrar Métricas del Modelo BETO" onClick={onClose} style={{ padding: '6px 10px' }}><X size={16} /></Button>
        </div>

        <BetoMetricasContenido
          estado={modelo.estado}
          versiones={modelo.versiones}
          metricas={modelo.metricas}
          error={modelo.error}
          accion={modelo.accion}
          esAdmin={role === 'ADMIN'}
          onEntrenar={modelo.entrenar}
          onCancelar={modelo.cancelar}
          onActivar={modelo.activar}
        />
      </section>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
}
