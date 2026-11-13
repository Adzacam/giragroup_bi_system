import React, { useEffect, useSyncExternalStore } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { UploadCloud, Cpu, UserCheck, CheckCircle2, Circle, Loader2 } from 'lucide-react';
import { useParentChildTransitionV2 } from '../../../v2/transitions/useParentChildTransitionV2';
import { toDataopsPath } from '../../../v2/utils/v2Routes';

/**
 * Estado de cada paso del flujo: 'pendiente' | 'en_curso' | 'listo'.
 * Cada vista publica el estado real de su paso (carga, lectura, consolidación) y el stepper solo lo muestra.
 * Sin publicación, se deduce de la posición: pasos anteriores listos, el actual en curso, los siguientes pendientes.
 */
export const ESTADOS_PASO = {
  pendiente: { texto: 'Pendiente', Icono: Circle },
  en_curso: { texto: 'En curso', Icono: Loader2 },
  listo: { texto: 'Listo', Icono: CheckCircle2 },
};

export function resolverEstadoPasos({ currentStep = 1, allCompleted = false, override = null } = {}) {
  if (allCompleted) return { 1: 'listo', 2: 'listo', 3: 'listo' };
  const base = {};
  [1, 2, 3].forEach((n) => { base[n] = n < currentStep ? 'listo' : n === currentStep ? 'en_curso' : 'pendiente'; });
  return override ? { ...base, ...override } : base;
}

let publicado = null;
const oyentes = new Set();
const suscribir = (fn) => { oyentes.add(fn); return () => oyentes.delete(fn); };
const leerPublicado = () => publicado;
function publicar(valor) {
  publicado = valor;
  oyentes.forEach((fn) => fn());
}

/** Publica el estado de los pasos mientras la vista del paso `paso` está montada. */
export function usePublicarEstadoPasos(paso, estados) {
  const clave = `${estados?.[1]}|${estados?.[2]}|${estados?.[3]}`;
  useEffect(() => {
    const valor = { paso, estados: { 1: estados?.[1], 2: estados?.[2], 3: estados?.[3] } };
    publicar(valor);
    return () => { if (publicado === valor) publicar(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paso, clave]);
}

const COLOR_ESTADO = {
  pendiente: 'var(--color-slate-gray)',
  en_curso: 'var(--dataops-info-text)',
  listo: 'var(--dataops-success-text, #1B8754)',
};

export default function BatchFlowStepper({ currentStep = 1, batchId = null, pendientesCount = 0, allCompleted = false, estadosPasos = null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { triggerParentChild } = useParentChildTransitionV2();
  const pub = useSyncExternalStore(suscribir, leerPublicado, () => null);
  let ultimoActivo = null;
  try { ultimoActivo = localStorage.getItem('last_active_batch_id'); } catch { /* sin storage */ }
  const effectiveBatchId = batchId || ultimoActivo;
  const estados = resolverEstadoPasos({
    currentStep,
    allCompleted,
    override: estadosPasos || (pub && pub.paso === currentStep ? pub.estados : null),
  });

  const steps = [
    {
      num: 1,
      title: 'Carga',
      subtitle: '¿Qué estoy cargando y reglas?',
      path: '/dataops/ingesta',
      icon: UploadCloud,
      available: true
    },
    {
      num: 2,
      title: 'Lectura de BETO',
      subtitle: '¿Qué entendió el modelo?',
      path: effectiveBatchId ? `/dataops/lote/${effectiveBatchId}/beto` : '/dataops/beto',
      icon: Cpu,
      available: true
    },
    {
      num: 3,
      title: `Revisión ${pendientesCount > 0 ? `(${pendientesCount})` : ''}`,
      subtitle: '¿Qué debo decidir yo?',
      path: effectiveBatchId ? `/dataops/lote/${effectiveBatchId}/revision` : '/dataops/revision',
      icon: UserCheck,
      available: true,
      badge: pendientesCount > 0 ? pendientesCount : null
    }
  ];

  const handleStepClick = (step, sourceEl) => {
    if (step.available) {
      const target = toDataopsPath(step.path, location.pathname);
      triggerParentChild(sourceEl, () => navigate(target));
    }
  };

  return (
    <div className="floating-artifact v2-stepper-pill" style={{
      padding: '16px 28px',
      marginBottom: '28px',
      overflowX: 'auto',
      borderRadius: '32px',
      backgroundColor: 'var(--color-paper-white)',
      width: '100%',
      display: 'block'
    }}>
      <style>{`@keyframes f14-paso-giro{to{transform:rotate(360deg)}}.f14-paso-giro{animation:f14-paso-giro 1s linear infinite}@media (prefers-reduced-motion: reduce){.f14-paso-giro{animation:none!important}}`}</style>
      <div style={{
        display: 'grid',
        // Los tres pasos caben siempre en el ancho disponible (a 375 px el tercero quedaba cortado por el borde).
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        alignItems: 'start',
        gap: '8px',
        position: 'relative',
        width: '100%',
        minWidth: 0
      }}>
        {/* Línea conectora de fondo */}
        <div style={{
          position: 'absolute',
          top: '36px',
          left: '16.67%',
          right: '16.67%',
          height: '2px',
          backgroundColor: 'var(--color-border)',
          zIndex: 0
        }} />

        {steps.map((step) => {
          const estado = estados[step.num] || 'pendiente';
          const isCompleted = estado === 'listo';
          const isRunning = estado === 'en_curso';
          const isCurrent = !allCompleted && step.num === currentStep;
          const Icon = step.icon;
          const info = ESTADOS_PASO[estado];
          const IconoEstado = info.Icono;

          return (
            <div
              key={step.num}
              className={`v2-stepper-step ${isCurrent ? 'is-active' : ''}`}
              data-estado={estado}
              aria-current={isCurrent ? 'step' : undefined}
              onClick={(e) => handleStepClick(step, e.currentTarget)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                position: 'relative',
                zIndex: 1,
                cursor: step.available ? 'pointer' : 'not-allowed',
                opacity: step.available ? 1 : 0.45,
                transition: 'all 0.2s ease',
                padding: '12px 10px',
                borderRadius: '22px',
                border: isCurrent ? '1.8px solid var(--color-gira-gold)' : '1.8px solid transparent',
                backgroundColor: isCurrent ? 'var(--color-mist-gray)' : 'transparent'
              }}
            >
              {/* Círculo del icono */}
              <div
                style={{
                  width: '48px',
                  height: '48px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: isCompleted
                    ? '#1B8754'
                    : isRunning
                    ? 'var(--color-gira-gold, #D99B26)'
                    : 'var(--color-paper-white)',
                  color: isCompleted || isRunning ? '#ffffff' : 'var(--color-slate-gray)',
                  border: isCompleted || isRunning ? 'none' : '2px solid var(--color-border)',
                  boxShadow: isRunning
                    ? '0 0 0 5px rgba(217, 155, 38, 0.25)'
                    : isCompleted
                    ? '0 2px 6px rgba(27, 135, 84, 0.25)'
                    : 'none',
                  transition: 'all 0.3s ease',
                  position: 'relative'
                }}
              >
                {isCompleted ? <CheckCircle2 size={22} /> : <Icon size={20} />}

                {step.badge && (
                  <span style={{
                    position: 'absolute',
                    top: '-4px',
                    right: '-4px',
                    backgroundColor: '#ef4444',
                    color: '#ffffff',
                    fontSize: '11px',
                    fontWeight: '700',
                    borderRadius: '9999px',
                    padding: '2px 6px',
                    lineHeight: '1',
                    border: '2px solid var(--color-paper-white)'
                  }}>
                    {step.badge}
                  </span>
                )}
              </div>

              {/* Etiqueta, subtítulo y estado (alto fijo: el estado cambia sin mover el diseño) */}
              <div style={{ marginTop: '10px', textAlign: 'center' }}>
                <div style={{
                  fontSize: '13px',
                  fontWeight: isCurrent ? '700' : '600',
                  color: isCurrent ? 'var(--dataops-info-text)' : isCompleted ? 'var(--color-ink-black)' : 'var(--color-slate-gray)'
                }}>
                  {step.num === 1 ? '①' : step.num === 2 ? '②' : step.num === 3 ? '③' : '④'} {step.title}
                </div>
                <div style={{
                  fontSize: '11px',
                  color: 'var(--color-ash-gray)',
                  marginTop: '2px',
                  lineHeight: '1.2'
                }}>
                  {step.subtitle}
                </div>
                <div
                  data-testid={`estado-paso-${step.num}`}
                  style={{
                    marginTop: '6px',
                    minHeight: '18px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '4px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    color: COLOR_ESTADO[estado],
                  }}
                >
                  <IconoEstado size={12} aria-hidden="true" className={isRunning ? 'f14-paso-giro' : undefined} />
                  <span>{info.texto}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
