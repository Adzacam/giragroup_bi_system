import React from 'react';
import { TODOS } from './reglas';

// El backend acota cada selector (más casos primero); si hay más valores, un aviso remite a la búsqueda.
function opcionesConAviso(lista = [], total = 0) {
  const opciones = lista.map((v) => <option key={v} value={v}>{v}</option>);
  if (total > lista.length) {
    opciones.push(<option key="__mas__" value="__mas__" disabled>{`… ${total - lista.length} más: usa la búsqueda`}</option>);
  }
  return opciones;
}

function Selector({ etiqueta, valor, onCambio, todos, children }) {
  return (
    <label className="tb-campo">
      <span className="tb-campo__etiqueta">{etiqueta}</span>
      <select className="tb-select al-control" value={valor} onChange={(e) => onCambio(e.target.value)}>
        <option value={TODOS}>{todos}</option>
        {children}
      </select>
    </label>
  );
}

/** Filtros propios de la vista de alertas (periodo, programa, módulo, docente y búsqueda nominal). */
export default function FiltrosAlertas({ alertas }) {
  const { datos, filtros, busquedaEscrita, hayFiltros, restablecer } = alertas;
  const disp = datos.filtros_disponibles || {};
  const tot = datos.filtros_totales || {};
  return (
    <section className="fa-bloque" aria-label="Filtros de alertas">
      <div className="al-gobernanza">
        <p className="al-gobernanza__texto">
          <strong>Motor determinístico de reglas fijas (IF/THEN).</strong> Sin inferencia de aprendizaje automático por estudiante.
        </p>
        <p className="al-gobernanza__base">
          Matrícula activa auditada: <strong>{Number(datos.total_matricula_activa || 0).toLocaleString('es-BO')} alumnos</strong>
        </p>
      </div>
      <div className="al-filtros">
        <Selector etiqueta="Periodo académico" valor={filtros.periodo} onCambio={alertas.setPeriodo} todos="Todos los periodos">
          {(disp.periodos || []).map((p) => <option key={p} value={p}>{p}</option>)}
        </Selector>
        <Selector etiqueta="Programa académico" valor={filtros.programa} onCambio={alertas.setPrograma} todos="Todos los programas">
          {opcionesConAviso(disp.programas, tot.programas)}
        </Selector>
        <Selector etiqueta="Módulo curricular" valor={filtros.modulo} onCambio={alertas.setModulo} todos="Todos los módulos">
          {opcionesConAviso(disp.modulos, tot.modulos)}
        </Selector>
        <Selector etiqueta="Docente" valor={filtros.docente} onCambio={alertas.setDocente} todos="Todos los docentes">
          {opcionesConAviso(disp.docentes, tot.docentes)}
        </Selector>
        <label className="tb-campo">
          <span className="tb-campo__etiqueta">Búsqueda nominal (CI o alumno)</span>
          <input type="text" className="tb-input al-control" value={busquedaEscrita} onChange={(e) => alertas.setBusqueda(e.target.value)} placeholder="CI o apellido..." />
        </label>
      </div>
      {hayFiltros && (
        <div className="al-filtros__activos">
          <span>Regla activa: <strong>{filtros.reglaFiltro === TODOS ? 'ninguna' : filtros.reglaFiltro}</strong></span>
          <button type="button" className="tb-btn" onClick={restablecer}>Restablecer todos los filtros</button>
        </div>
      )}
    </section>
  );
}
