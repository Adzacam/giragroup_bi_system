import React, { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { Eye, EyeOff } from 'lucide-react';
import Button from './Button';
import { useCampoCensuradoCon, useCampoEstudiante, useCampoRegistro, useCampoUsuario } from '../../hooks/useCampoCensurado';
import useOcultarTodo from '../../hooks/useOcultarTodo';
import { botonFlotante } from '../../utils/censura';

const ETIQUETA_VISIBLE = {
  ci: 'cédula', nombre: 'nombre', correo: 'correo', celular: 'celular', docente: 'docente', codigo_estudiante: 'código',
  sugerencia: 'nombre del padrón', raw: 'línea original', ejemplo: 'ejemplo', valor: 'valor recibido',
};

/**
 * Campo censurado con botón Ver / Ocultar (F14-R1). Un solo componente para toda la app.
 *
 * Props:
 *  - id: id del registro (origen registro) o del estudiante (origen estudiante).
 *  - campo: ci, nombre o correo; para origen registro también celular, docente, sugerencia, raw (línea original),
 *    ejemplo (texto de un grupo) y valor (valor recibido de un aviso, con id AVISO-n); para origen estudiante también
 *    codigo_estudiante (F14B-S2).
 *  - marcador: distingue dos botones del mismo campo y registro en una pantalla (nombre_a, nombre_b); solo cambia el id de la razón.
 *  - origen: registro, estudiante o usuario (correo de una cuenta, F14B-S2). Elige el hook y el endpoint auditado.
 *  - mascara: texto censurado que se muestra mientras el dato está oculto.
 *  - rotulo: texto antes del valor, por ejemplo Cédula.
 *  - etiqueta: nombre del dato para lectores de pantalla, por ejemplo cédula.
 *  - revelador: hook de la pantalla para compartir lo revelado entre controles.
 *  - hayDato: false cuando no hay nada que revelar; el botón queda deshabilitado con la razón.
 *  - sinValor: no pinta la máscara ni el valor, solo el botón. Útil si el valor se ve en otro texto.
 *
 * La revelación vive solo en memoria: se borra al salir de la pantalla, al cerrar sesión y con Ocultar todo.
 */
export default function CampoCensurado(props) {
  if (props.revelador) return <ConRevelador {...props} />;
  if (props.origen === 'estudiante') return <ConEstudiante {...props} />;
  if (props.origen === 'usuario') return <ConUsuario {...props} />;
  return <ConRegistro {...props} />;
}

const opcionesDe = (p) => ({
  origen: p.origen || 'registro',
  id: p.id,
  campo: p.campo || 'ci',
  etiqueta: p.etiqueta || ETIQUETA_VISIBLE[p.campo || 'ci'] || 'dato',
  hayDato: p.hayDato !== false,
});

function ConRevelador(props) {
  return <Vista {...props} control={useCampoCensuradoCon(props.revelador, opcionesDe(props))} />;
}
function ConRegistro(props) {
  return <Vista {...props} control={useCampoRegistro(opcionesDe(props))} />;
}
function ConEstudiante(props) {
  return <Vista {...props} control={useCampoEstudiante(opcionesDe(props))} />;
}
function ConUsuario(props) {
  return <Vista {...props} control={useCampoUsuario(opcionesDe(props))} />;
}

function Vista({
  id,
  campo = 'ci',
  origen = 'registro',
  mascara = '••••',
  rotulo = null,
  etiqueta = null,
  sinValor = false,
  marcador = null,
  mono = false,
  style = null,
  control,
}) {
  const nombre = etiqueta || ETIQUETA_VISIBLE[campo] || 'dato';
  const { valor, revelado, cargando, deshabilitado, razon, alternar } = control;
  const idRazon = `razon-${origen}-${String(id).replace(/[^A-Za-z0-9_-]/g, '')}-${campo}${marcador ? `-${marcador}` : ''}`;
  const titulo = deshabilitado
    ? razon
    : revelado
      ? `Ocultar ${nombre} de esta pantalla`
      : `Revelar ${nombre} con auditoría: queda un registro de quién lo vio`;

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, ...style }}>
      {!sinValor && (
        <span style={mono ? { fontFamily: 'var(--font-mono)' } : undefined}>
          {rotulo ? `${rotulo}: ` : ''}{revelado ? valor : mascara}
        </span>
      )}
      <Button
        variant="ghost"
        type="button"
        isLoading={cargando}
        loadingText="Consultando…"
        disabled={deshabilitado}
        aria-disabled={deshabilitado ? 'true' : undefined}
        aria-describedby={deshabilitado ? idRazon : undefined}
        aria-pressed={revelado}
        aria-label={revelado ? `Ocultar ${nombre}` : `Ver ${nombre} con auditoría`}
        title={titulo}
        onClick={alternar}
        style={{ padding: '3px 9px', fontSize: 11 }}
      >
        {revelado ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />}
        {revelado ? 'Ocultar' : 'Ver'}
      </Button>
      {deshabilitado && (
        <span id={idRazon} style={{ fontSize: 11, color: 'var(--color-slate-gray)' }}>{razon}</span>
      )}
    </span>
  );
}

/**
 * Botón Ocultar todo de la pantalla. No se pinta si no hay campos revelables.
 * Con flotante, un único botón fijo abajo al centro, lejos de los avisos de carga: sirve a pantallas cuyo encabezado no se puede editar.
 */
export function BotonOcultarTodo({ flotante = false, style = null }) {
  const { total, revelados, ocultarTodo } = useOcultarTodo();
  const [listo, setListo] = useState(false);
  const uid = useId();
  const duenio = useSyncExternalStore(botonFlotante.suscribir, botonFlotante.leer, botonFlotante.servidor);
  useEffect(() => {
    setListo(true);
    if (!flotante) return undefined;
    botonFlotante.reclamar(uid);
    return () => botonFlotante.soltar(uid);
  }, [flotante, uid]);
  if (!total) return null;

  const boton = (
    <Button
      variant="ghost"
      type="button"
      disabled={revelados === 0}
      aria-disabled={revelados === 0 ? 'true' : undefined}
      aria-label={revelados === 0 ? 'Ocultar todo: no hay datos a la vista' : `Ocultar todo: ${revelados} ${revelados === 1 ? 'dato a la vista' : 'datos a la vista'}`}
      title={revelados === 0 ? 'No hay datos revelados en esta pantalla' : 'Vuelve a ocultar todos los datos revelados de esta pantalla'}
      onClick={ocultarTodo}
      style={{ padding: '6px 14px', fontSize: 12, ...style }}
    >
      <EyeOff size={13} aria-hidden="true" /> Ocultar todo
    </Button>
  );

  if (!flotante) return boton;
  if (!listo || duenio !== uid || typeof document === 'undefined') return null;
  return createPortal(
    <div style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 20, zIndex: 40, background: 'var(--color-pure-white)', borderRadius: 999 }}>
      {boton}
    </div>,
    document.body
  );
}
