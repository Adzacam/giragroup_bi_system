import React from 'react';
import { Lock, FileSpreadsheet, Activity } from 'lucide-react';

/** Acento (solo para fondos, bordes e iconos) y etiqueta en español de cada severidad; el texto usa siempre el color de tinta. */
export const SEVERIDADES = {
  CRITICAL: { acento: 'var(--v2-tab-bad)', etiqueta: 'Crítica' },
  WARNING: { acento: 'var(--v2-tab-warn)', etiqueta: 'Advertencia' },
  SUCCESS: { acento: 'var(--v2-tab-ok)', etiqueta: 'Correcta' },
  INFO: { acento: 'var(--v2-cat-6)', etiqueta: 'Informativa' },
};

export const infoSeveridad = (sev) => SEVERIDADES[(sev || '').toUpperCase()] || SEVERIDADES.INFO;

export function PildoraSeveridad({ severidad }) {
  const s = infoSeveridad(severidad);
  return <span className="aud-pildora" style={{ '--aud-acento': s.acento }}>{s.etiqueta}</span>;
}

export function PildoraModulo({ modulo }) {
  const m = (modulo || '').toLowerCase();
  let Icono = Activity;
  let acento = 'var(--v2-cat-6)';
  if (m.includes('seguridad') || m.includes('2fa')) { Icono = Lock; acento = 'var(--v2-cat-4)'; }
  else if (m.includes('dataops') || m.includes('ingesta') || m.includes('pipeline')) { Icono = FileSpreadsheet; acento = 'var(--v2-cat-1)'; }
  return (
    <span className="aud-pildora" style={{ '--aud-acento': acento, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
      <Icono size={12} aria-hidden="true" />
      {modulo}
    </span>
  );
}

const ROLES = {
  DIRECTOR_ACADEMICO: { acento: 'var(--v2-cat-6)', etiqueta: 'Dirección académica' },
  ANALISTA_FINANCIERO: { acento: 'var(--v2-cat-2)', etiqueta: 'Analista financiero' },
  AUDITOR_CALIDAD: { acento: 'var(--v2-cat-4)', etiqueta: 'Auditor de calidad' },
  ADMIN: { acento: 'var(--v2-cat-1)', etiqueta: 'Administrador' },
};

export const etiquetaRol = (rol) => (ROLES[rol] || ROLES.ADMIN).etiqueta;

export function PildoraRol({ rol }) {
  const r = ROLES[rol] || ROLES.ADMIN;
  return <span className="aud-pildora" style={{ '--aud-acento': r.acento }}>{r.etiqueta}</span>;
}

/** Nombre con iniciales: nunca el nombre completo; la revelación pasa por CampoCensurado. */
export const maskNombre = (nombre) => {
  if (!nombre) return 'Estudiante anonimizado';
  const parts = String(nombre).trim().split(/\s+/);
  if (parts.length === 1) return `${parts[0][0]}.***`;
  return `${parts.map((p) => (p ? `${p[0]}.` : '')).join(' ')} (anonimizado)`;
};

export const accionSugerida = (al) => {
  if (al.tipo === 'RIESGO_CRUZADO') return 'Comité interdisciplinario: tutoría prioritaria y refinanciación de cuotas';
  if (al.tipo === 'DESERCION') return 'Intervención de bienestar estudiantil y seguimiento de inasistencia';
  if (al.tipo === 'ACADEMICO') return 'Tutoría académica preventiva y plan de reforzamiento modular';
  if (al.tipo === 'FINANCIERO') return 'Gestión de cobranza preventiva y facilidades de pago';
  if (al.tipo === 'CALIDAD') return 'Revisión humana en registros de ingesta y verificación de estructura';
  if (al.role_target === 'DIRECTOR_ACADEMICO') return 'Revisión pedagógica con docente a cargo';
  if (al.role_target === 'ANALISTA_FINANCIERO') return 'Contacto para regularización de cuotas';
  return 'Supervisión de cumplimiento institucional';
};
