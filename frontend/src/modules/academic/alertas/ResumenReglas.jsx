import React, { useMemo } from 'react';
import { TopNBarras, EstadoVacio, formatearNumero } from '../../../components/tablero';
import { formatearPct } from '../../../components/tablero/apilada-util';
import { resumenReglas } from './reglas';

const textoPct = (f) => (f.pct == null ? 'sin base' : formatearPct(f.pct));

/**
 * Resumen por regla: alumnos en cada regla y en cada intersección, con su % de la matrícula activa. Se usan barras
 * de alumnos con alerta (no barras al 100 %: con 3–18 % en alerta, la parte «sin alerta» ocupaba casi toda la barra). Un alumno puede estar en varias reglas, así que las filas no se suman entre sí.
 */
export default function ResumenReglas({ datos }) {
  const r = useMemo(() => resumenReglas(datos), [datos]);
  if (!r.base) {
    return (
      <section className="fa-bloque" aria-label="Resumen por regla">
        <div className="fa-bloque__titulo"><h3>Resumen por regla</h3></div>
        <EstadoVacio titulo="Sin matrícula activa" motivo="La fuente de alertas no informó la matrícula activa, por eso no hay base para los porcentajes." />
      </section>
    );
  }
  return (
    <section className="fa-bloque" aria-label="Resumen por regla">
      <div className="fa-bloque__titulo"><h3>Resumen por regla</h3></div>
      <p className="fa-nota">
        Base: {formatearNumero(r.base)} alumnos de matrícula activa. Un alumno puede cumplir más de una regla; las filas no se suman entre sí.
      </p>
      <div className="fa-rejilla">
        <div>
          <TopNBarras nombre="Alumnos por regla" items={r.reglas.map((f) => ({ nombre: f.nombre, valor: f.total }))} n={r.reglas.length} decimales={0} color="var(--v2-tab-bad)" />
          <ul className="al-resumen" aria-label="Alumnos por regla">
            {r.reglas.map((f) => (
              <li key={f.id}>{f.nombre}: {formatearNumero(f.total)} de {formatearNumero(f.base)} alumnos ({textoPct(f)})</li>
            ))}
          </ul>
        </div>
        <div>
          <TopNBarras nombre="Alumnos por intersección de reglas" items={r.cruces.map((f) => ({ nombre: f.nombre, valor: f.total }))} n={r.cruces.length} decimales={0} color="var(--v2-tab-warn)" />
          <ul className="al-resumen" aria-label="Alumnos por intersección">
            {r.cruces.map((f) => (
              <li key={f.id}>{f.nombre}: {formatearNumero(f.total)} de {formatearNumero(f.base)} alumnos ({textoPct(f)})</li>
            ))}
          </ul>
        </div>
      </div>
      <p className="fa-nota">La fuente de alertas no trae escuela; el resumen por escuela no se muestra.</p>
    </section>
  );
}
