import React from 'react';
import CampoCensurado, { BotonOcultarTodo } from '../../../components/shared/CampoCensurado';
import EntityHighlightText from './EntityHighlightText';
import { campoDeEntidad, lineaTieneCelular, lineaTieneCorreo, lineaTieneDocente } from '../../../utils/censura';
import { useRevealCampo } from '../hooks/useRevealCi';
import AnimatedProgressBarV2 from '../../../v2/motion/AnimatedProgressBarV2';

const ESTADOS = { AUTOMATICO: 'Aceptación directa', REVISION: 'En revisión', INCONSISTENCIA: 'Con incidencias' };
const AREAS = { academica: 'Académica', evaluacion_docente: 'Evaluación docente', financiera: 'Financiera', comercial: 'Comercial', calidad: 'Calidad' };
const fmt = value => typeof value === 'number' ? value.toLocaleString('es-BO') : 'Sin dato';
const fmtDec = value => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2).replace('.', ',') : null;

export const ORIGEN_INFO = {
  CI_EXACTA: { label: 'Cédula exacta', bg: 'var(--dataops-success-bg)', color: 'var(--dataops-success-text)', bar: 'var(--dataops-success-text)' },
  REGLA_ENCABEZADO: { label: 'Encabezado del archivo', bg: 'var(--color-mist-gray)', color: 'var(--color-ink-black)', bar: 'var(--color-ink-black)' },
  ENCABEZADO: { label: 'Encabezado del archivo', bg: 'var(--color-mist-gray)', color: 'var(--color-ink-black)', bar: 'var(--color-ink-black)' },
  FUZZY: { label: 'Coincidencia aproximada', bg: 'var(--dataops-warning-bg)', color: 'var(--dataops-warning-text)', bar: 'var(--dataops-warning-text)' },
  REGEX: { label: 'Patrón', bg: 'var(--color-mist-gray)', color: 'var(--color-slate-gray)', bar: 'var(--color-slate-gray)' },
  BETO: { label: 'Leído por BETO', bg: 'var(--dataops-info-bg)', color: 'var(--dataops-info-text)', bar: 'var(--color-gira-gold)' },
};

function modeloEtiqueta(entity) {
  const lbl = String(entity?.label || '').toUpperCase();
  if (lbl.includes('ESTUDIANTE')) return 'PER_ESTUDIANTE';
  if (lbl.includes('DOCENTE')) return 'PER_DOCENTE';
  if (lbl.includes('MODULO') || lbl.includes('MÓDULO')) return 'MODULO';
  if (lbl.includes('PROGRAMA')) return 'PROGRAMA';
  if (lbl.includes('CI') || lbl.includes('DOCUMENTO')) return 'CI (por regla)';
  return entity?.tag || entity?.label || 'ENTIDAD';
}

function textoConfianzaEntidad(entity, info) {
  const origen = entity?.origen_confianza || entity?.fuente_resolucion || '';
  const conf = entity?.confianza ?? entity?.betoConfidence;
  if (origen === 'BETO' && conf != null) return `BETO p = ${fmtDec(Number(conf))}`;
  if (origen === 'REGLA_ENCABEZADO' || origen === 'ENCABEZADO') {
    const sim = entity?.detalleConfianza?.similitudEncabezado;
    const val = entity?.detalleConfianza?.validez ?? entity?.detalleConfianza?.catalogo;
    const simTxt = sim != null ? `similitud ${fmtDec(Number(sim))}` : 'encabezado';
    const valTxt = val != null && Number(val) < 0.99 ? `validez ${fmtDec(Number(val))}` : 'valor validado';
    return `Regla por encabezado: ${simTxt} · ${valTxt}`;
  }
  if (conf != null) return `${info.label}: ${fmtDec(Number(conf))}`;
  return info.label;
}

const SIN_DATO = ['', 'no provisto', 'no especificado', 'no detectado', 'sin dato', 'none', 'null'];
const esDato = (v) => Boolean(v) && !SIN_DATO.includes(String(v).trim().toLowerCase());
const ETIQUETA_PERSONA = /estudiante|docente|persona|nombre|asesor/i;

/** Hay un nombre que revelar: la fila trae estudiante o una entidad de persona. */
export const filaTieneNombre = (record) =>
  record.tiene_nombre === true ||
  esDato(record.estudiante) ||
  (record.lectura?.entidades || []).some((e) => ETIQUETA_PERSONA.test(String(e?.label || '')));

const ETIQUETA_DOCENTE = /docente/i;

/** Hay un docente que revelar: la línea trae DOCENTE censurado o BETO marcó una entidad de docente. */
export const filaTieneDocente = (record) =>
  lineaTieneDocente(record.raw_text || record.lectura?.texto || '') ||
  (record.lectura?.entidades || []).some((e) => ETIQUETA_DOCENTE.test(String(e?.label || '')));

const MODULO_NO_DETECTADO = (m) => !m || m === 'No detectado';
/** La fila no trae módulo ni concepto: se muestra compacta y se cuenta aparte en la vista (F1-BETO-02). */
export const filaSinModulo = (record) => MODULO_NO_DETECTADO(record.modulo);

export default function RegistroBetoRow({ record }) {
  // Un hook por fila: lo revelado con un botón se ve también en las entidades y en la línea original (F14B-S5).
  const rev = useRevealCampo();
  const ci = record.ci_enmascarado || record.ci;
  const hasCi = esDato(ci);
  const hasNombre = filaTieneNombre(record);
  const rawText = record.raw_text || record.lectura?.texto || '';
  const hasCorreo = Boolean(
    record.tiene_correo ||
    esDato(record.correo_enmascarado) ||
    lineaTieneCorreo(rawText)
  );
  const hasDocente = filaTieneDocente(record);
  const hasCelular = lineaTieneCelular(rawText);
  const hasRaw = /•/.test(rawText);
  const rawRev = rev.getValor(record.id, 'raw');
  // La entidad personal enmascarada muestra el valor revelado de su campo; el resto de entidades no cambia.
  const verToken = (valor, entity) => {
    const campo = /•/.test(String(valor ?? '')) ? campoDeEntidad(entity?.label) : null;
    return (campo && rev.getValor(record.id, campo)) || valor;
  };
  return (
    <tr>
      <td className="dataops-celda-controles" style={{ overflowWrap: 'anywhere', verticalAlign: 'top' }}>
        <strong>Fila {record.line_number ?? 'Sin dato'}</strong>
        <p style={{ fontSize: 12, color: 'var(--color-slate-gray)', margin: '6px 0' }}>{record.nombre_archivo || 'Sin dato'}</p>
        <div style={{ display: 'grid', gap: 6, marginTop: 6, fontSize: 12 }}>
          {hasCi
            ? <CampoCensurado id={record.id} campo="ci" rotulo="Cédula" etiqueta="cédula" mascara={ci} revelador={rev} mono />
            : <span>Cédula: Sin dato</span>}
          {hasNombre
            ? <CampoCensurado id={record.id} campo="nombre" rotulo="Nombre" etiqueta="nombre" mascara="••••" revelador={rev} />
            : <span>Nombre: Sin dato</span>}
          {hasCorreo && <CampoCensurado id={record.id} campo="correo" rotulo="Correo" etiqueta="correo" mascara="••••@••••" revelador={rev} />}
        </div>
        <BotonOcultarTodo flotante />
      </td>
      <td style={{ overflowWrap: 'anywhere', verticalAlign: 'top' }}>
        {filaSinModulo(record)
          ? <p style={{ color: 'var(--color-slate-gray)' }}>Sin módulo</p>
          : <p>{record.modulo}</p>}
        {AREAS[record.area] && <p style={{ fontSize: 12, color: 'var(--color-slate-gray)', marginTop: 6 }}>{AREAS[record.area]}</p>}
        {record.nota_normalizada != null && <p style={{ marginTop: 6 }}>Nota: {record.nota_normalizada}/100</p>}
        {record.monto != null && <p style={{ marginTop: 6 }}>Monto: {record.monto}</p>}
      </td>
      <td style={{ verticalAlign: 'top', fontVariantNumeric: 'tabular-nums' }}>{record.indice_registro == null ? 'Sin dato' : `${fmt(record.indice_registro)} %`}</td>
      <td className="dataops-celda-controles" style={{ overflowWrap: 'anywhere', verticalAlign: 'top' }}>
        <strong style={{ color: record.estado === 'AUTOMATICO' ? 'var(--dataops-success-text)' : 'var(--dataops-warning-text)' }}>{ESTADOS[record.estado] || 'Sin dato'}</strong>
        <p style={{ fontSize: 12, color: 'var(--color-slate-gray)', marginTop: 4 }}>{record.decision?.motivo_llano || 'Sin observaciones adicionales.'}</p>
        {(record.lectura?.entidades || []).length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
            {(record.lectura?.entidades || []).slice(0, 4).map((e, idx) => {
              const info = ORIGEN_INFO[e.origen_confianza || e.fuente_resolucion || 'REGLA_ENCABEZADO'] || ORIGEN_INFO.REGLA_ENCABEZADO;
              const conf = e.confianza ?? e.betoConfidence;
              return (
                <span key={idx} style={{ fontSize: 12, padding: '2px 7px', borderRadius: 999, background: info.bg, color: info.color }}>
                  {modeloEtiqueta(e)}: {verToken(e.token, e) ?? 'Sin dato'}{conf != null ? ` (${Math.round(Number(conf) * 100)}%)` : ''}
                </span>
              );
            })}
          </div>
        )}
        <details style={{ marginTop: 8 }}>
          <summary style={{ cursor: 'pointer', color: 'var(--dataops-info-text)', fontSize: 12 }}>Ver línea original y desglose de entidades</summary>
          <div style={{ marginTop: 8, fontSize: 12, color: 'var(--color-slate-gray)' }}>
            {hasRaw && (
              <div style={{ marginBottom: 6 }}>
                <CampoCensurado id={record.id} campo="raw" rotulo="Línea original" etiqueta="línea original" mascara="••••" revelador={rev} sinValor />
              </div>
            )}
            <EntityHighlightText
              text={rawRev || rawText}
              betoEnts={record.lectura?.beto_ents || []}
              entidades={(record.lectura?.entidades || []).map((e) => ({ ...e, token: verToken(e?.token, e) }))}
            />
            {(hasDocente || hasCelular) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', marginTop: 8 }}>
                {hasDocente && <CampoCensurado id={record.id} campo="docente" rotulo="Docente" etiqueta="docente" mascara="••••" revelador={rev} />}
                {hasCelular && <CampoCensurado id={record.id} campo="celular" rotulo="Celular" etiqueta="celular" mascara="••••" revelador={rev} mono />}
              </div>
            )}
          </div>
          <dl style={{ marginTop: 10 }}>{(record.lectura?.entidades || []).map((entity, index) => {
            const origen = entity.origen_confianza || entity.fuente_resolucion || 'REGLA_ENCABEZADO';
            const info = ORIGEN_INFO[origen] || ORIGEN_INFO.REGLA_ENCABEZADO;
            const confFinal = entity.confianza ?? entity.betoConfidence;
            const lecturaMod = entity.lecturaModelo ?? (origen === 'BETO' ? confFinal : null);
            return (
              <div key={index} style={{ marginTop: 10, paddingTop: 8, borderTop: index > 0 ? '1px solid var(--color-border)' : 'none' }}>
                <dt style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <span>{String(entity.label || 'Dato').replaceAll('_', ' ').toLocaleLowerCase('es')}</span>
                  <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', padding: '2px 7px', borderRadius: 999, background: 'var(--color-mist-gray)', border: '1px solid var(--color-border)', color: 'var(--color-ink-black)' }}>{modeloEtiqueta(entity)}</span>
                  <span style={{ fontSize: 12, padding: '2px 8px', borderRadius: 999, background: info.bg, color: info.color }}>{info.label}</span>
                </dt>
                <dd style={{ fontSize: 12, marginTop: 4 }}>
                  {verToken(entity.token, entity) ?? 'Sin dato'}{entity.matchedCanonical != null && entity.matchedCanonical !== entity.token ? ` · Catálogo: ${verToken(entity.matchedCanonical, entity)}` : ''}
                  <p style={{ fontSize: 12, color: 'var(--color-slate-gray)', marginTop: 3 }}>{textoConfianzaEntidad(entity, info)}</p>
                  {(lecturaMod != null || confFinal != null) && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 8, marginTop: 5 }}>
                      {lecturaMod != null && <div>
                        <span style={{ fontSize: 12, color: 'var(--color-slate-gray)' }}>Lectura del modelo ({Math.round(Number(lecturaMod) * 100)} %)</span>
                        <AnimatedProgressBarV2 value={Number(lecturaMod) * 100} color="var(--color-gira-gold)" height={6} ariaLabel="Lectura del modelo" />
                      </div>}
                      {confFinal != null && <div>
                        <span style={{ fontSize: 12, color: 'var(--color-slate-gray)' }}>Confianza medida ({Math.round(Number(confFinal) * 100)} %)</span>
                        <AnimatedProgressBarV2 value={Number(confFinal) * 100} color={info.bar} height={6} ariaLabel="Confianza medida" />
                      </div>}
                    </div>
                  )}
                </dd>
              </div>
            );
          })}</dl>
        </details>
      </td>
    </tr>
  );
}
