import React from 'react';
import CampoCensurado from '../../../components/shared/CampoCensurado';
import { useRevealCampo } from '../hooks/useRevealCi';
import { revelarCiEnTexto, revelarNombreEnTexto } from '../../../utils/censura';
import { maskTexto, textoMotivo } from '../../../constants/motivosBandeja';
import EntityHighlightText from './EntityHighlightText';
import ReviewActionRenderer from './ReviewActionRenderer';
import { dataopsApi } from '../../../api/dataopsApi';
import { sileoToast } from '../../../services/sileoToast';
import { mensajeError } from '../../../utils/mensajeError';
import { DATAOPS_QUERY_KEY, queryClient } from '../../../api/queryClient';

export default function CasoDetallePanel({
  item,
  readOnly = false,
  isResuelto = false,
  busy = false,
  schedule,
  activeActionIdx = 0,
  onSelectActionIdx = null,
  revelador = null,
}) {
  // La bandeja puede compartir el hook para que la lista y el panel revelen la misma cédula con una sola auditoría.
  const propio = useRevealCampo();
  const rev = revelador || propio;
  const { getValor } = rev;

  if (!item) {
    return (
      <div style={{ padding: 24, border: '1px dashed var(--color-border)', borderRadius: 12, color: 'var(--color-slate-gray)', fontSize: 13 }}>
        Selecciona un caso de la lista para ver el detalle y las acciones disponibles.
      </div>
    );
  }

  const ciRev = getValor(item.id, 'ci');
  const nomRev = getValor(item.id, 'nombre');
  const sugRev = getValor(item.id, 'sugerencia');
  const rawRev = getValor(item.id, 'raw');
  const mailRev = getValor(item.id, 'correo');
  const docRev = getValor(item.id, 'docente');
  // Casos de hechos (HECHO-ACA-n, HECHO-FIN-n): el estudiante del hecho es el único nombre; su botón Nombre lo revela.
  const esHecho = String(item.id).startsWith('HECHO-');
  const hasCi = Boolean(item.ci_enmascarado && !['Sin dato', 'No provisto', 'No especificado'].includes(item.ci_enmascarado));
  const hasCorreo = Boolean(
    item.tiene_correo ||
    (item.correo_enmascarado && !['Sin dato', 'No provisto', 'No especificado'].includes(item.correo_enmascarado))
  );
  const hasNombre = item.tiene_nombre !== false || Boolean(item.docente && String(item.docente).includes('•'));
  const hasDocente = Boolean(item.docente && String(item.docente).includes('•'));
  const hasPadron = !esHecho && Boolean(item.sugerencia && String(item.sugerencia).includes('•'));
  const sugerenciaVisible = sugRev || (esHecho ? nomRev : null) || item.sugerencia;
  const lineaOriginal = esHecho ? revelarNombreEnTexto(item.que_vio, nomRev) : (rawRev || item.que_vio);
  // El motivo con la cédula revelada; los nombres que lleva se revelan con sus propios botones (marcadores nombre_a y nombre_b).
  const conCi = (texto) => (ciRev ? revelarCiEnTexto(maskTexto(texto), ciRev) : maskTexto(texto));
  const motivoEnTrozos = Array.isArray(item.motivo_partes) && item.motivo_partes.length > 0;
  const handleExecute = (targetItem, accion, form) => {
    const cleanPayload = { accion: accion.codigo };
    Object.entries(form || {}).forEach(([k, v]) => {
      if (v !== '' && v !== undefined && v !== null) cleanPayload[k] = v;
    });
    schedule(`${accion.etiqueta} (caso ${targetItem.id})`, () =>
      dataopsApi.resolveReviewItem(targetItem.id, cleanPayload)
    );
  };

  const handleReopen = async (targetItem) => {
    try {
      await dataopsApi.reopenReviewItem(targetItem.id);
      sileoToast.success({ title: 'Caso reabierto', description: 'El caso volvió a la bandeja de pendientes.' });
      queryClient.invalidateQueries({ queryKey: DATAOPS_QUERY_KEY });
    } catch (err) {
      sileoToast.error({ title: 'No se pudo reabrir el caso', description: mensajeError(err) });
    }
  };

  return (
    <div style={{ padding: 18, border: '1px solid var(--color-border)', borderRadius: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        <div>
          <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--color-slate-gray)' }}>Caso #{item.id}</span>
          <h3 className="serif-heading" style={{ fontSize: 17, margin: '2px 0' }}>{textoMotivo(item.motivo, item.motivo_label)}</h3>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', alignSelf: 'start', flexWrap: 'wrap' }}>
          {item.prioridad && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: '3px 9px',
                borderRadius: 999,
                background: item.prioridad === 'ALTA' ? 'var(--dataops-warning-bg)' : 'var(--dataops-info-bg)',
                color: item.prioridad === 'ALTA' ? 'var(--dataops-warning-text)' : 'var(--dataops-info-text)',
              }}
            >
              Prioridad {item.prioridad}
            </span>
          )}
          <span style={{ fontSize: 11.5, padding: '3px 10px', borderRadius: 999, background: 'var(--dataops-info-bg)', color: 'var(--dataops-info-text)' }}>
            {item.area || 'academica'}
          </span>
        </div>
      </div>

      <p style={{ fontSize: 13, color: 'var(--color-ink-black)', marginBottom: 8 }}>
        {motivoEnTrozos
          ? item.motivo_partes.map((parte, i) => (parte.marcador
            ? (
              <CampoCensurado
                key={`${parte.marcador}-${i}`}
                id={item.id}
                campo={parte.campo}
                marcador={parte.marcador}
                etiqueta={parte.marcador === 'nombre_b' ? 'nombre de la persona del padrón' : 'nombre de la fuente'}
                mascara={parte.mascara || '••••'}
                revelador={rev}
              />
            )
            : <React.Fragment key={`t-${i}`}>{conCi(parte.texto)}</React.Fragment>))
          : conCi(item.motivo_detalle || item.por_que_detuvo)}
      </p>
      {item.regla_relacion && (
        <div style={{ fontSize: 12, padding: '8px 10px', borderRadius: 8, background: 'var(--dataops-info-bg)', color: 'var(--dataops-info-text)', marginBottom: 10 }}>
          <strong>Regla:</strong> {item.regla_relacion}{item.valor_relacion ? ` · Valor: ${item.valor_relacion}` : ''}
          {item.detalle_relacion ? ` — ${item.detalle_relacion}` : ''}
        </div>
      )}
      <p style={{ fontSize: 12, color: 'var(--color-slate-gray)', marginBottom: 6, overflowWrap: 'anywhere' }}>
        Archivo: <strong>{(ciRev ? revelarCiEnTexto(item.archivo_origen, ciRev) : item.archivo_origen) || 'Sin dato'}</strong>
        {!hasCi && <> · CI: <strong>Sin CI</strong></>}
      </p>

      <div style={{ display: 'flex', gap: '6px 16px', flexWrap: 'wrap', alignItems: 'center', marginBottom: 12, fontSize: 12, color: 'var(--color-slate-gray)' }}>
        {hasCi && (
          <CampoCensurado id={item.id} campo="ci" rotulo="Cédula" etiqueta="cédula" mascara={item.ci_enmascarado} revelador={rev} mono />
        )}
        {hasNombre && (
          <CampoCensurado id={item.id} campo="nombre" rotulo="Nombre" etiqueta="nombre" mascara="••••" revelador={rev} />
        )}
        {hasCorreo && (
          <CampoCensurado id={item.id} campo="correo" rotulo="Correo" etiqueta="correo" mascara={item.correo_enmascarado || '••••@••••'} revelador={rev} />
        )}
        {hasDocente && (
          <CampoCensurado id={item.id} campo="docente" rotulo="Docente" etiqueta="docente" mascara="••••" revelador={rev} />
        )}
        {hasPadron && (
          <CampoCensurado id={item.id} campo="sugerencia" rotulo="Padrón" etiqueta="nombre del padrón" mascara="••••" revelador={rev} />
        )}
      </div>

      {(() => {
        const area = String(item.area || 'academica').toLowerCase();
        const chipsPorArea = [];
        if (item.programa) chipsPorArea.push(`Programa: ${item.programa}`);
        if (area === 'financiera' || area === 'financiero') {
          if (item.monto_deuda != null) chipsPorArea.push(`Deuda: ${item.monto_deuda}`);
          if (item.cuotas_impagas != null) chipsPorArea.push(`Cuotas impagas: ${item.cuotas_impagas}`);
          if (item.codigo_pos) chipsPorArea.push(`POS: ${item.codigo_pos}`);
        } else if (area === 'evaluacion_docente') {
          if (item.docente) chipsPorArea.push(`Docente: ${docRev || item.docente}`);
          if (item.modulo_detectado || item.numero_modulo != null) chipsPorArea.push(`Módulo: ${item.modulo_detectado || item.numero_modulo}`);
        } else if (area === 'comercial' || area === 'marketing' || area === 'admision') {
          if (item.codigo_pos) chipsPorArea.push(`POS: ${item.codigo_pos}`);
          if (item.modulo_detectado) chipsPorArea.push(`Programa/Módulo: ${item.modulo_detectado}`);
        } else {
          if (item.modulo_detectado || item.numero_modulo != null) chipsPorArea.push(`Módulo: ${item.modulo_detectado || item.numero_modulo}`);
          if (item.nota_final != null) chipsPorArea.push(`Nota: ${item.nota_final}`);
          if (item.docente) chipsPorArea.push(`Docente: ${docRev || item.docente}`);
        }
        const guia = item.motivo === 'DESACUERDO_REGLA_BETO'
          ? 'Recomendación: confirma si el nombre leído es una persona real (si es cuenta institucional o ruido, usa Descartar).'
          : (item.motivo === 'BAJA_CONFIANZA' || item.motivo === 'BAJA_CONFIANZA_IA')
            ? 'Recomendación: verifica los campos clave del área y confirma o corrige la entidad antes de consolidar.'
            : item.motivo === 'SIN_LECTURA'
              ? 'Recomendación: la fila no tiene estructura legible; completa los datos faltantes o descártala.'
              : item.sugerencia
                ? `Candidato sugerido: ${sugerenciaVisible}`
                : null;
        if (!chipsPorArea.length && !guia) return null;
        return (
          <div style={{ fontSize: 12, padding: '10px 12px', borderRadius: 10, background: 'var(--dataops-warning-bg)', color: 'var(--dataops-warning-text)', marginBottom: 10, lineHeight: 1.45 }}>
            {chipsPorArea.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: guia ? 6 : 0 }}>
                {chipsPorArea.map((chip) => (
                  <span key={chip} style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: 'var(--color-pure-white)', color: 'var(--color-ink-black)', border: '1px solid var(--color-border)' }}>
                    {chip}
                  </span>
                ))}
              </div>
            )}
            {guia && <div>{guia}</div>}
          </div>
        );
      })()}

      {item.que_vio && (
        <details style={{ marginBottom: 12 }}>
          <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--dataops-info-text)', fontWeight: 600 }}>
            Ver línea original y entidades IOB2
          </summary>
          <div style={{ fontSize: 12, padding: 10, marginTop: 6, borderRadius: 8, background: 'var(--color-mist-gray)', color: 'var(--color-ink-black)', wordBreak: 'break-word' }}>
            {!esHecho && (
              <div style={{ marginBottom: 6 }}>
                <CampoCensurado id={item.id} campo="raw" etiqueta="línea original" mascara="••••" revelador={rev} sinValor />
              </div>
            )}
            <EntityHighlightText text={lineaOriginal} betoEnts={item.beto_ents || []} entidades={item.entidades || []} />
          </div>
        </details>
      )}

      <ReviewActionRenderer
        item={item}
        readOnly={readOnly || isResuelto}
        busy={busy}
        onExecute={handleExecute}
        onReopen={isResuelto && !readOnly ? handleReopen : null}
        activeActionIdx={activeActionIdx}
        onSelectActionIdx={onSelectActionIdx}
        revealed={{ ci: ciRev, nombre: nomRev, sugerencia: esHecho ? (sugRev || nomRev) : sugRev, raw: esHecho ? lineaOriginal : rawRev }}
      />
    </div>
  );
}
