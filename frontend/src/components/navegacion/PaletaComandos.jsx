import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import './navegacion.css';

const sinAcentos = (t = '') =>
  String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[①②③]/g, '').toLowerCase().trim();

/**
 * Paleta de comandos (Ctrl+K / Cmd+K) para saltar a SECCIONES (no a KPI).
 * Props: secciones [{path,label,grupo?}] ya filtradas por rol; onNavegar(path).
 */
export default function PaletaComandos({ secciones = [], onNavegar }) {
  const [abierta, setAbierta] = useState(false);
  const [consulta, setConsulta] = useState('');
  const [activo, setActivo] = useState(0);
  const idBase = useId();
  const dialogoRef = useRef(null);
  const inputRef = useRef(null);
  const previoRef = useRef(null);

  const resultados = useMemo(() => {
    const q = sinAcentos(consulta);
    if (!q) return secciones;
    return secciones.filter((s) => sinAcentos(`${s.label} ${s.grupo || ''}`).includes(q));
  }, [secciones, consulta]);

  const cerrar = useCallback(() => {
    setAbierta(false);
    setConsulta('');
    setActivo(0);
    const previo = previoRef.current;
    if (previo && typeof previo.focus === 'function') previo.focus();
  }, []);

  useEffect(() => {
    const alTecla = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
        e.preventDefault();
        if (abierta) return;
        previoRef.current = document.activeElement;
        setAbierta(true);
      }
    };
    document.addEventListener('keydown', alTecla);
    return () => document.removeEventListener('keydown', alTecla);
  }, [abierta]);

  useEffect(() => {
    if (abierta) inputRef.current?.focus();
  }, [abierta]);

  useEffect(() => { setActivo(0); }, [consulta]);

  if (!abierta) return null;

  const elegir = (item) => {
    if (!item) return;
    cerrar();
    onNavegar?.(item.path);
  };

  const alTeclaDialogo = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      cerrar();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActivo((i) => (resultados.length ? (i + 1) % resultados.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActivo((i) => (resultados.length ? (i - 1 + resultados.length) % resultados.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      elegir(resultados[activo]);
    } else if (e.key === 'Tab') {
      // Foco atrapado: el único control enfocable es el buscador.
      e.preventDefault();
      inputRef.current?.focus();
    }
  };

  const idOpcion = (i) => `${idBase}-op-${i}`;

  return (
    <div className="gira-paleta-fondo" onMouseDown={(e) => { if (e.target === e.currentTarget) cerrar(); }}>
      <div
        ref={dialogoRef}
        className="gira-paleta"
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos"
        onKeyDown={alTeclaDialogo}
      >
        <input
          ref={inputRef}
          type="text"
          className="gira-paleta-input"
          placeholder="Ir a una sección…"
          aria-label="Buscar sección"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${idBase}-lista`}
          aria-activedescendant={resultados.length ? idOpcion(activo) : undefined}
          value={consulta}
          onChange={(e) => setConsulta(e.target.value)}
          autoComplete="off"
        />
        <ul id={`${idBase}-lista`} role="listbox" aria-label="Secciones" className="gira-paleta-lista">
          {resultados.map((s, i) => (
            <li
              key={s.path}
              id={idOpcion(i)}
              role="option"
              aria-selected={i === activo}
              className={i === activo ? 'is-activo' : ''}
              onMouseEnter={() => setActivo(i)}
              onClick={() => elegir(s)}
            >
              <span>{s.label}</span>
              {s.grupo ? <small>{s.grupo}</small> : null}
            </li>
          ))}
          {resultados.length === 0 && (
            <li role="presentation" className="gira-paleta-vacio">Sin resultados</li>
          )}
        </ul>
      </div>
    </div>
  );
}
