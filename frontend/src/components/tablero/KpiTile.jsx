import React from 'react';
import AnimatedNumberV2 from '../../v2/motion/AnimatedNumberV2';
import usePrefersReducedMotion from '../../v2/motion/usePrefersReducedMotion';
import Sparkline from './Sparkline';
import { formatearNumero } from './formato';

/** Conteo de números del tablero: ≤ 300 ms (el default global de AnimatedNumberV2 es 900 ms y no se toca). */
const DURACION_CONTEO_MS = 280;

/**
 * Valor grande + variación contra el periodo anterior (signo, flecha y texto, no solo color) + meta + sparkline.
 * Props: nombre, valor, unidad ('numero'|'porcentaje'|'moneda'), decimales, anterior, etiquetaAnterior,
 * meta, serie, sentido ('sube' = subir es bueno | 'baja'), animar.
 * Para unidades en porcentaje la variación se expresa en puntos porcentuales (pp); las tasas no se suman.
 */
export function calcularDelta({ valor, anterior, unidad = 'numero', sentido = 'sube', decimales }) {
  if (valor == null || anterior == null || Number.isNaN(Number(valor)) || Number.isNaN(Number(anterior))) return null;
  const dif = Number(valor) - Number(anterior);
  const esPp = unidad === 'porcentaje';
  const magnitud = esPp ? Math.abs(dif) : (Number(anterior) === 0 ? null : Math.abs(dif / Number(anterior)) * 100);
  if (magnitud === null) return { direccion: 'sin-base', texto: 'Sin base de comparación', favorable: null, flecha: '■' };
  const redondeado = Number(magnitud.toFixed(decimales ?? 1));
  const direccion = redondeado === 0 ? 'igual' : dif > 0 ? 'sube' : 'baja';
  const num = new Intl.NumberFormat('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(magnitud);
  const medida = esPp ? `${num} pp` : `${num} %`;
  const favorable = direccion === 'igual' ? null : (direccion === sentido);
  return {
    direccion,
    favorable,
    flecha: direccion === 'sube' ? '▲' : direccion === 'baja' ? '▼' : '■',
    texto: direccion === 'igual' ? 'Sin cambio' : `${direccion === 'sube' ? 'Sube' : 'Baja'} ${medida}`,
  };
}

export default function KpiTile({
  nombre, valor, unidad = 'numero', decimales, anterior, etiquetaAnterior = 'vs. periodo anterior',
  meta, serie, sentido = 'sube', animar = true, className = '', indice,
}) {
  const reducido = usePrefersReducedMotion();
  const conMovimiento = animar && !reducido;
  const texto = formatearNumero(valor, { unidad, decimales });
  const delta = calcularDelta({ valor, anterior, unidad, sentido, decimales });
  const tono = delta?.favorable === true ? 'ok' : delta?.favorable === false ? 'bad' : 'neutro';
  const cumple = meta != null && valor != null && Number(meta) !== 0 ? (Number(valor) / Number(meta)) * 100 : null;
  const resumen = [
    `${nombre}: ${texto}`,
    delta ? `${delta.texto} ${etiquetaAnterior}${delta.favorable === null ? '' : delta.favorable ? ', favorable' : ', desfavorable'}` : null,
    meta != null ? `meta ${formatearNumero(meta, { unidad, decimales })}` : null,
  ].filter(Boolean).join('; ');

  return (
    <article
      className={`tb-kpi ${conMovimiento && indice != null ? 'tb-kpi--entra' : ''} ${className}`.replace(/\s+/g, ' ').trim()}
      style={conMovimiento && indice != null ? { '--tb-i': Math.min(indice, 5) } : undefined}
      aria-label={resumen}
    >
      <h3 className="tb-kpi__nombre">{nombre}</h3>
      <p className="tb-kpi__valor">
        {valor == null ? texto : <AnimatedNumberV2 value={texto} enabled={conMovimiento} duration={DURACION_CONTEO_MS} />}
      </p>
      {delta && (
        <p className={`tb-kpi__delta tb-kpi__delta--${tono}`}>
          <span aria-hidden="true">{delta.flecha}</span>{' '}
          <span>{delta.texto}</span>{' '}
          <span className="tb-kpi__ref">{etiquetaAnterior}</span>
          {delta.favorable !== null && <span className="tb-kpi__juicio"> · {delta.favorable ? 'favorable' : 'desfavorable'}</span>}
        </p>
      )}
      {meta != null && (
        <p className="tb-kpi__meta">
          Meta: {formatearNumero(meta, { unidad, decimales })}
          {cumple !== null && unidad !== 'porcentaje' && ` · alcanza ${formatearNumero(cumple, { unidad: 'porcentaje', decimales: 0 })} de la meta`}
        </p>
      )}
      <Sparkline serie={serie} nombre={nombre} />
    </article>
  );
}

/** Fila de KpiTile. `kpis` es una lista de props de KpiTile; `nombre` rotula la fila. */
export function FilaKpi({ kpis = [], nombre = 'Indicadores', className = '' }) {
  return (
    <section className={`tb-fila-kpi ${className}`.trim()} aria-label={nombre}>
      {kpis.map((k, i) => <KpiTile key={k.id ?? k.nombre ?? i} indice={i} {...k} />)}
    </section>
  );
}
