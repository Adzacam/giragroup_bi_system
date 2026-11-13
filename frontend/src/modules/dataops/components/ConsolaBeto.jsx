import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronRight, ArrowDownToLine, Copy, EyeOff, Pause, Play } from 'lucide-react';
import { dataopsApi } from '../../../api/dataopsApi';
import { plural } from '../../../utils/plural';
import CampoCensurado from '../../../components/shared/CampoCensurado';
import { useRevealCampo } from '../hooks/useRevealCi';
import './ConsolaBeto.css';

/**
 * F14-L2 · Consola de BETO del Paso 2.
 *
 * Muestra, casi en vivo, lo que la cascada (CI exacta, encabezado, fuzzy, regex, BETO) va resolviendo fila por fila.
 * Los eventos llegan YA enmascarados desde el servidor (F14-L1). Esta pieza nunca pide ni muestra un dato sin censura:
 * además descarta de lo que pinta y copia cualquier número de 7 o más dígitos (defensa en profundidad).
 *
 * Revelación (F14B-S5b): cada evento trae `id_registro` (REG_{stg_id}_{n}, el id que acepta `revelar-ci`). Con él, la
 * línea ofrece Ver / Ocultar (CampoCensurado, origen registro, campo `raw`: la fila original, una revelación auditada
 * por vez). Un solo `useRevealCampo` sirve a todas las líneas y lo revelado se indexa por `id_registro`, no por posición.
 * El valor vive solo en memoria y se borra al ocultar, al cerrar la consola, al cambiar de tarea, al salir de la pantalla
 * y con «Ocultar todo». Lo revelado NUNCA entra al texto de Copiar (que sale de `textoLinea`, sin acceso a lo revelado).
 * Sin `id_registro` la línea no ofrece botón.
 *
 * Accesibilidad: el log tiene aria-live="off" siempre (cientos de líneas por minuto saturarían al lector de pantalla);
 * un resumen aparte (role="status", aria-live="polite") cambia solo cada 10 % de avance y al terminar.
 */

export const TOPE_LINEAS = 500;
export const INTERVALO_MS = 1000;
export const FALLOS_MAX = 5;
const MARGEN_FINAL_PX = 24;
const RE_NUMERO_LARGO = /\d{7,}/g;

/* ───────────── Lógica pura (se prueba sin DOM) ───────────── */

/** Cualquier número de 7 o más dígitos (CI, celular, NIT) se tapa antes de pintar o copiar. */
export const protegerNumeros = (valor) => String(valor ?? '').replace(RE_NUMERO_LARGO, '••••');

export const estadoInicial = (tareaId = null) => ({
  tareaId, cursor: 0, lineas: [], descartadas: 0, recibidas: 0, saltados: 0, estado: null, procesados: 0, total: 0,
});

/**
 * Suma una respuesta del endpoint al estado. Otro `tareaId` reinicia el cursor y las líneas (una lectura repetida crea una
 * tarea nueva). Solo entran eventos con n mayor que el cursor, así una respuesta repetida no duplica nada. `omitidos > 0`
 * agrega una línea de salto antes de los eventos nuevos. Se conservan como mucho TOPE_LINEAS líneas, las más recientes.
 */
export function aplicarRespuesta(estado, tareaId, resp) {
  const base = estado && estado.tareaId === tareaId ? estado : estadoInicial(tareaId);
  const nuevos = (resp?.eventos || [])
    .filter((e) => e && Number.isInteger(e.n) && e.n > base.cursor)
    .sort((a, b) => a.n - b.n);
  const omitidos = Math.max(0, Number(resp?.omitidos) || 0);
  const agregadas = [];
  if (omitidos > 0 && nuevos.length) agregadas.push({ clave: `salto-${base.cursor}-${nuevos[0].n}`, clase: 'salto', omitidos });
  nuevos.forEach((e) => agregadas.push({ ...e, clave: `e-${e.n}`, clase: 'evento' }));
  const unidas = agregadas.length ? [...base.lineas, ...agregadas] : base.lineas;
  const exceso = Math.max(0, unidas.length - TOPE_LINEAS);
  const ultimo = nuevos.length ? nuevos[nuevos.length - 1].n : 0;
  return {
    tareaId,
    cursor: Math.max(base.cursor, Number(resp?.siguiente) || 0, ultimo),
    lineas: exceso ? unidas.slice(exceso) : unidas,
    descartadas: base.descartadas + exceso,
    recibidas: base.recibidas + agregadas.length,
    saltados: base.saltados + (omitidos > 0 && nuevos.length ? omitidos : 0),
    estado: resp?.estado ?? base.estado,
    procesados: Number.isFinite(Number(resp?.procesados)) ? Number(resp.procesados) : base.procesados,
    total: Number.isFinite(Number(resp?.total)) ? Number(resp.total) : base.total,
  };
}

export const ETAPAS = { CI_EXACTA: 'CI exacta', ENCABEZADO: 'Encabezado', FUZZY: 'Fuzzy', REGEX: 'Regex', BETO: 'BETO' };
export const BANDAS = { ALTA: 'Alta', MEDIA: 'Media', BAJA: 'Baja' };
export const DECISIONES = { AUTOMATICO: 'Automático', REVISION: 'Revisión', INCONSISTENCIA: 'Inconsistencia' };
const TIPOS = { 'DOCUMENTO / CI': 'Cédula', ESTUDIANTE: 'Estudiante', DOCENTE: 'Docente', 'MÓDULO': 'Módulo', PROGRAMA: 'Programa' };
const ORDEN_ENTIDAD = ['ESTUDIANTE', 'DOCENTE', 'MÓDULO', 'PROGRAMA'];

const fraseTipo = (tipo) => {
  if (!tipo) return '';
  const t = String(tipo);
  if (TIPOS[t]) return TIPOS[t];
  const s = t.toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Nombre de archivo sin carpetas y recortado en el medio para conservar la extensión. */
const nombreDeArchivo = (ruta) => String(ruta ?? '').split(/[\\/]/).pop() || '';

export function archivoCorto(ruta, max = 24) {
  const nombre = nombreDeArchivo(ruta);
  if (nombre.length <= max) return nombre;
  return `${nombre.slice(0, max - 9)}…${nombre.slice(-8)}`;
}

export function formatoPuntaje(p) {
  if (p === null || p === undefined || p === '' || !Number.isFinite(Number(p))) return null;
  return Number(p).toFixed(2).replace('.', ',');
}

/** Lo que se ve de un evento. Es la única fuente: lo que se pinta y lo que se copia salen de aquí. */
export function partesLinea(l) {
  const ents = Array.isArray(l?.entidades) ? l.entidades.filter((e) => e && e.texto) : [];
  const principal = ORDEN_ENTIDAD.map((t) => ents.find((e) => e.tipo === t)).find(Boolean) || ents[0] || null;
  const cand = l?.candidato && l.candidato.nombre ? l.candidato : null;
  const puntaje = formatoPuntaje(cand?.puntaje ?? (l?.indice != null ? Number(l.indice) / 100 : null));
  const p = (v) => (v ? protegerNumeros(v) : null);
  return {
    fila: l?.fila != null ? String(l.fila) : null,
    archivo: p(archivoCorto(l?.archivo)),
    etapa: l?.etapa ? (ETAPAS[l.etapa] || l.etapa) : 'Sin etapa',
    entidad: principal ? p(`${fraseTipo(principal.tipo)} ${principal.texto}`.trim()) : null,
    candidato: cand ? p(`${fraseTipo(cand.tipo)} ${cand.nombre}`.trim()) : null,
    puntaje,
    banda: BANDAS[l?.banda] || BANDAS.BAJA,
    bandaClave: BANDAS[l?.banda] ? l.banda : 'BAJA',
    decision: l?.decision ? (DECISIONES[l.decision] || fraseTipo(l.decision)) : null,
    texto: p(l?.texto),
  };
}

export const textoSalto = (omitidos) => `Salto de ${omitidos} ${plural(omitidos, 'evento', 'eventos')}`;

/** Una línea como texto plano (para Copiar). */
export function textoLinea(l) {
  if (l?.clase === 'salto') return textoSalto(l.omitidos);
  const x = partesLinea(l);
  return protegerNumeros([
    x.fila && `fila ${x.fila}`, x.archivo, x.etapa, x.entidad,
    x.candidato && `candidato ${x.candidato}`, x.puntaje && `puntaje ${x.puntaje}`,
    `banda ${x.banda}`, x.decision, x.texto,
  ].filter(Boolean).join(' | '));
}

export const textoVisible = (lineas) => (lineas || []).map(textoLinea).join('\n');

/** Verdadero si el área está al final (o a menos de `margen` px). Con esto el autodesplazamiento sabe cuándo el usuario subió. */
export const estaAlFinal = ({ scrollTop, scrollHeight, clientHeight }, margen = MARGEN_FINAL_PX) =>
  scrollHeight - scrollTop - clientHeight <= margen;

const fmtN = (n) => Number(n || 0).toLocaleString('es-BO');

export function estadoTexto(estado) {
  if (estado === 'EN_CURSO') return 'Leyendo';
  if (estado === 'COMPLETADA') return 'Lectura terminada';
  if (estado === 'ERROR') return 'Lectura interrumpida';
  return estado ? 'Lectura detenida' : 'Preparando';
}

/** Resumen para lector de pantalla: cambia cada 10 % y al terminar, no con cada línea. */
export function resumenLector(estado, procesados, total) {
  if (estado === 'EN_CURSO') {
    if (!total) return 'Leyendo';
    const paso = Math.min(100, Math.floor((Number(procesados) || 0) / total * 10) * 10);
    return `Leyendo, ${paso} % de las filas`;
  }
  if (estado === 'COMPLETADA') return `Lectura terminada, ${fmtN(procesados || total)} filas`;
  if (estado === 'ERROR') return 'La lectura se interrumpió';
  return '';
}

/**
 * Consulta periódica sin React. `consultar()` devuelve { terminada } o lanza. Reglas: una primera consulta inmediata y luego
 * una por intervalo; sin solaparse; en pausa si `oculto()` es verdadero; al ver `terminada` hace UNA última consulta y se
 * detiene; tras `fallosMax` fallos seguidos se detiene y avisa con `alRendirse`. `detener()` limpia el intervalo.
 */
export function crearSondeo({ consultar, intervaloMs = INTERVALO_MS, oculto = () => false, alRendirse = null, fallosMax = FALLOS_MAX }) {
  let id = null;
  let activo = false;
  let enVuelo = false;
  let fallos = 0;

  async function tick() {
    if (!activo || enVuelo || oculto()) return;
    enVuelo = true;
    try {
      const r = await consultar();
      fallos = 0;
      if (activo && r && r.terminada) {
        await consultar(); // última consulta: recoge lo que se escribió justo antes de cambiar el estado
        detener();
      }
    } catch {
      fallos += 1;
      if (fallos >= fallosMax && activo) { detener(); if (alRendirse) alRendirse(); }
    } finally {
      enVuelo = false;
    }
  }
  function detener() {
    activo = false;
    if (id !== null) { clearInterval(id); id = null; }
  }
  function iniciar() {
    if (activo) return;
    activo = true;
    fallos = 0;
    id = setInterval(tick, intervaloMs);
    tick();
  }
  return { iniciar, detener, ahora: tick, activo: () => activo };
}

/* ───────────── Hook: estado de la consola y consulta ───────────── */

function useEventosTarea({ tareaId, abierta }) {
  const almacen = useRef(estadoInicial(tareaId));
  const [vista, setVista] = useState(almacen.current);
  const [rendido, setRendido] = useState(false);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    if (almacen.current.tareaId !== tareaId) {
      almacen.current = estadoInicial(tareaId);
      setVista(almacen.current);
    }
    setRendido(false);
  }, [tareaId]);

  useEffect(() => {
    if (!tareaId || !abierta) return undefined;
    const sondeo = crearSondeo({
      oculto: () => typeof document !== 'undefined' && document.hidden === true,
      alRendirse: () => setRendido(true),
      consultar: async () => {
        const cursor = almacen.current.tareaId === tareaId ? almacen.current.cursor : 0;
        const resp = await dataopsApi.getEventosTarea(tareaId, cursor);
        if (almacen.current.tareaId !== null && almacen.current.tareaId !== tareaId) return { terminada: true }; // llegó tarde: otra tarea
        almacen.current = aplicarRespuesta(almacen.current, tareaId, resp);
        setVista(almacen.current);
        return { terminada: !!resp?.estado && resp.estado !== 'EN_CURSO' };
      },
    });
    const alCambiarVisibilidad = () => { if (!document.hidden) sondeo.ahora(); };
    document.addEventListener('visibilitychange', alCambiarVisibilidad);
    sondeo.iniciar();
    return () => {
      document.removeEventListener('visibilitychange', alCambiarVisibilidad);
      sondeo.detener();
    };
  }, [tareaId, abierta, intento]);

  const reintentar = useCallback(() => { setRendido(false); setIntento((n) => n + 1); }, []);
  return { vista: vista.tareaId === tareaId ? vista : estadoInicial(tareaId), rendido, reintentar };
}

/* ───────────── Revelación por línea (F14B-S5b) ───────────── */

export const CAMPO_REVELAR = 'raw';

/** Claves reveladas (`id:campo`) cuya línea ya no está a la vista (salió del tope de 500 o cambió la tarea). */
export function clavesSinLinea(revelados, lineas) {
  const claves = Object.keys(revelados || {});
  if (!claves.length) return [];
  const ids = new Set((lineas || []).map((l) => l?.id_registro).filter(Boolean));
  return claves.filter((k) => !ids.has(k.slice(0, k.lastIndexOf(':'))));
}

/** Nombre de la fila para lector de pantalla: «fila 12 del archivo acta.xlsx». Los números largos se tapan como en el resto. */
export function etiquetaFila(linea) {
  const archivo = protegerNumeros(nombreDeArchivo(linea?.archivo));
  const fila = linea?.fila != null ? `fila ${linea.fila}` : 'esta fila';
  return archivo ? `${fila} del archivo ${archivo}` : fila;
}

/**
 * Estado de lo revelado en la consola. Un solo `useRevealCampo` para todas las líneas (revela con el endpoint auditado,
 * una fila de bitácora por revelación). Borra todo al cerrar la consola, al cambiar de tarea y al salir de la pantalla
 * (esto último lo hace useRevealCampo al desmontar); también suelta lo de una línea que ya salió del tope de 500.
 * `revelador` solo cambia cuando cambia lo revelado, así las líneas memorizadas no se redibujan con cada consulta.
 */
export function useRevelacionConsola({ tareaId, abierta, lineas }) {
  const rev = useRevealCampo();
  const { revealed, ocultarTodo } = rev;
  const revelador = useMemo(() => rev, [revealed, rev.toggleCampo, rev.getValor, rev.ocultar, ocultarTodo]); // eslint-disable-line react-hooks/exhaustive-deps

  const previo = useRef({ tareaId, abierta });
  useEffect(() => {
    const p = previo.current;
    previo.current = { tareaId, abierta };
    // Siempre se llama (aunque no haya nada revelado): sube la época y una respuesta que llega tarde no se muestra.
    if (p.tareaId !== tareaId || (p.abierta && !abierta)) ocultarTodo();
  }, [tareaId, abierta, ocultarTodo]);

  useEffect(() => {
    clavesSinLinea(revealed, lineas).forEach((k) => {
      const i = k.lastIndexOf(':');
      rev.ocultar(k.slice(0, i), k.slice(i + 1));
    });
  }, [lineas, revealed]); // eslint-disable-line react-hooks/exhaustive-deps

  return { revelador, revelados: Object.keys(revealed).length, ocultarTodo };
}

/* ───────────── Presentación ───────────── */

function LineaConsolaBase({ linea, revelador = null, valor = null }) {
  if (linea.clase === 'salto') {
    return <div className="cbeto__salto">{textoSalto(linea.omitidos)}</div>;
  }
  const x = partesLinea(linea);
  const conBoton = Boolean(revelador && linea.id_registro);
  return (
    <div className="cbeto__linea" data-banda={x.bandaClave} data-revelada={valor ? 'si' : undefined}>
      <div className="cbeto__meta">
        {x.fila && <span className="cbeto__fila"><span className="cbeto__rotulo">fila </span>{x.fila}</span>}
        {x.archivo && <span className="cbeto__archivo" title={protegerNumeros(nombreDeArchivo(linea.archivo))}>{x.archivo}</span>}
        <span className="cbeto__etapa">{x.etapa}</span>
        {x.entidad && <span className="cbeto__entidad">{x.entidad}</span>}
        {x.candidato && <span className="cbeto__candidato"><span className="cbeto__rotulo">candidato </span>{x.candidato}</span>}
        {x.puntaje && <span className="cbeto__puntaje">{x.puntaje}</span>}
        <span className="cbeto__banda" data-banda={x.bandaClave}>{x.banda}</span>
        {x.decision && <span className="cbeto__decision">{x.decision}</span>}
        {conBoton && (
          <span className="cbeto__ver">
            <CampoCensurado
              id={linea.id_registro} campo={CAMPO_REVELAR} etiqueta={etiquetaFila(linea)} mascara="••••"
              revelador={revelador} sinValor
            />
          </span>
        )}
      </div>
      {x.texto && <div className="cbeto__texto" title={x.texto}>{x.texto}</div>}
      {valor && (
        <div className="cbeto__revelado">
          <span className="cbeto__rotulo">fila original </span><span className="cbeto__valor">{valor}</span>
        </div>
      )}
    </div>
  );
}

// Se vuelve a pintar solo si cambia el evento o SU valor revelado. El `revelador` cambia con cada revelación de cualquier
// línea; ignorarlo aquí es seguro porque el valor de esta línea viaja aparte (`valor`) y el botón lee del mismo estado.
const mismaLinea = (a, b) => a.linea === b.linea && a.valor === b.valor && (!!a.revelador === !!b.revelador);
export const LineaConsola = memo(LineaConsolaBase, mismaLinea);

/** Vista sin estado propio: recibe todo por props (así se prueba con renderToStaticMarkup). */
export function ConsolaVista({
  abierta, estado, procesados, total, lineas, descartadas = 0, pausada = false, nuevas = 0, sigueAlFinal = true,
  aviso = '', rendido = false, idPanel = 'consola-beto-panel', logRef = null, revelador = null, nRevelados = 0,
  onAlternar, onPausar, onCopiar, onIrAlFinal, onScroll, onReintentar, onOcultarTodo,
}) {
  const corriendo = estado === 'EN_CURSO';
  const pct = total > 0 ? Math.min(100, (procesados / total) * 100) : (estado === 'COMPLETADA' ? 100 : 0);
  const cuenta = total > 0 ? `${fmtN(procesados)} de ${fmtN(total)} filas` : (procesados > 0 ? `${fmtN(procesados)} filas` : '');
  const filasFin = fmtN(procesados || total);
  return (
    <section className="cbeto" aria-label="Consola de BETO" data-estado={estado || 'SIN_ESTADO'} data-abierta={abierta ? 'si' : 'no'}>
      <header className="cbeto__cab">
        <button type="button" className="cbeto__toggle" aria-expanded={abierta} aria-controls={idPanel} onClick={onAlternar}>
          <ChevronRight size={15} aria-hidden="true" className="cbeto__chevron" />
          <span className="cbeto__titulo">Consola de BETO</span>
          <span className="cbeto__estado">{estadoTexto(estado)}</span>
        </button>
        {cuenta && <span className="cbeto__cuenta">{cuenta}</span>}
        {abierta && (
          <div className="cbeto__acciones">
            {nRevelados > 0 && (
              <button
                type="button" className="cbeto__btn cbeto__btn--ocultar" onClick={onOcultarTodo}
                aria-label={`Ocultar todo: ${nRevelados} ${plural(nRevelados, 'fila a la vista', 'filas a la vista')}`}
                title="Vuelve a ocultar las filas originales reveladas en esta consola"
              >
                <EyeOff size={13} aria-hidden="true" /> Ocultar todo
              </button>
            )}
            <button type="button" className="cbeto__btn" onClick={onPausar}>
              {pausada ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
              {pausada ? 'Reanudar' : 'Pausar'}
            </button>
            <button type="button" className="cbeto__btn" onClick={onCopiar} disabled={!lineas.length}>
              <Copy size={13} aria-hidden="true" /> Copiar
            </button>
          </div>
        )}
      </header>
      <div className="cbeto__progreso" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>

      {abierta && (
        <div id={idPanel} className="cbeto__panel">
          <p className="cbeto__sr" role="status" aria-live="polite">{resumenLector(estado, procesados, total)}</p>
          <div className="cbeto__marco">
            <div
              ref={logRef} className="cbeto__log" role="log" aria-live="off" aria-relevant="additions"
              aria-label="Resultados de la lectura en vivo" tabIndex={0} onScroll={onScroll}
            >
              {lineas.length === 0 ? (
                <p className="cbeto__vacio">
                  {corriendo || !estado ? 'Esperando los primeros resultados' : estado === 'COMPLETADA' ? `Lectura terminada, ${filasFin} filas` : 'La lectura no dejó eventos para mostrar'}
                </p>
              ) : (
                <>
                  {lineas.map((l) => (
                    <LineaConsola
                      key={l.clave} linea={l} revelador={revelador}
                      valor={revelador && l.id_registro ? revelador.getValor(l.id_registro, CAMPO_REVELAR) : null}
                    />
                  ))}
                  {estado === 'COMPLETADA' && <div className="cbeto__fin">Lectura terminada, {filasFin} filas</div>}
                  {corriendo && !pausada && <span className="cbeto__cursor" aria-hidden="true" />}
                </>
              )}
            </div>
            {!sigueAlFinal && !pausada && lineas.length > 0 && (
              <button type="button" className="cbeto__btn cbeto__ir" onClick={onIrAlFinal}>
                <ArrowDownToLine size={13} aria-hidden="true" /> Ir al final
              </button>
            )}
          </div>
          <div className="cbeto__pie">
            {pausada && <p className="cbeto__nota cbeto__nota--fuerte">Vista pausada, {fmtN(nuevas)} {plural(nuevas, 'línea nueva', 'líneas nuevas')} {plural(nuevas, 'espera', 'esperan')}.</p>}
            {descartadas > 0 && <p className="cbeto__nota">Se muestran las últimas {TOPE_LINEAS} líneas.</p>}
            {rendido && (
              <p className="cbeto__nota cbeto__nota--fuerte">
                No se pudieron consultar los eventos.{' '}
                <button type="button" className="cbeto__enlace" onClick={onReintentar}>Reintentar</button>
              </p>
            )}
            <p className="cbeto__nota">Los eventos van enmascarados. Ver muestra la fila original con auditoría y no entra al copiado. Cerrar la consola no detiene el análisis.</p>
            {nRevelados > 0 && <p className="cbeto__nota">El desplazamiento automático se detiene mientras haya filas a la vista.</p>}
            <span className="cbeto__aviso" role="status" aria-live="polite">{aviso}</span>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Consola en vivo del Paso 2. `tarea` es la tarea LECTURA_BETO (id, estado, procesados, total). Sin tarea no pinta nada.
 * Se abre sola una vez por tarea cuando está EN_CURSO; si la persona la cierra, no se vuelve a abrir para esa tarea.
 */
export default function ConsolaBeto({ tarea = null }) {
  const tareaId = tarea?.id ?? null;
  const idPanel = `consola-beto-${useId().replace(/:/g, '')}`;
  const [abierta, setAbierta] = useState(false);
  const [pausa, setPausa] = useState(null);
  const [sigue, setSigue] = useState(true);
  const [aviso, setAviso] = useState('');
  const logRef = useRef(null);
  const aperturaAuto = useRef(null);
  const temporizadorAviso = useRef(null);
  const { vista, rendido, reintentar } = useEventosTarea({ tareaId, abierta });

  useEffect(() => {
    if (tareaId && tarea?.estado === 'EN_CURSO' && aperturaAuto.current !== tareaId) {
      aperturaAuto.current = tareaId;
      setAbierta(true);
    }
  }, [tareaId, tarea?.estado]);

  useEffect(() => { setPausa(null); setSigue(true); setAviso(''); }, [tareaId]);
  useEffect(() => () => { if (temporizadorAviso.current) clearTimeout(temporizadorAviso.current); }, []);

  const visibles = pausa ? pausa.lineas : vista.lineas;
  const { revelador, revelados, ocultarTodo } = useRevelacionConsola({ tareaId, abierta, lineas: visibles });
  // Con una fila revelada a la vista no se sigue el final: la línea no se va de la pantalla con cada evento nuevo.
  const siguiendo = sigue && revelados === 0;

  useEffect(() => {
    const el = logRef.current;
    if (abierta && siguiendo && !pausa && el) el.scrollTop = el.scrollHeight;
  }, [visibles, siguiendo, pausa, abierta]);

  const alScroll = useCallback((e) => setSigue(estaAlFinal(e.currentTarget)), []);
  const irAlFinal = useCallback(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    setSigue(true);
  }, []);
  const alternarPausa = useCallback(() => {
    setPausa((p) => (p ? null : { lineas: vista.lineas, recibidas: vista.recibidas }));
    setSigue(true);
  }, [vista.lineas, vista.recibidas]);
  const mostrarAviso = (texto) => {
    setAviso(texto);
    if (temporizadorAviso.current) clearTimeout(temporizadorAviso.current);
    temporizadorAviso.current = setTimeout(() => setAviso(''), 2500);
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(textoVisible(visibles));
      mostrarAviso('Copiado');
    } catch {
      mostrarAviso('No se pudo copiar');
    }
  };

  if (!tareaId) return null;
  // Un estado terminal de la tarea manda sobre el último dato de la consola (la consola puede estar cerrada y sin consultar).
  const terminalDeTarea = !!tarea?.estado && tarea.estado !== 'EN_CURSO';
  const usarVista = !!vista.estado && !terminalDeTarea;
  const estado = usarVista ? vista.estado : (tarea?.estado || vista.estado || null);
  const procesados = usarVista ? vista.procesados : (tarea?.procesados ?? vista.procesados ?? 0);
  const total = usarVista ? vista.total : (tarea?.total ?? vista.total ?? 0);

  return (
    <ConsolaVista
      abierta={abierta} estado={estado} procesados={procesados} total={total}
      lineas={visibles} descartadas={vista.descartadas} pausada={!!pausa} nuevas={pausa ? vista.recibidas - pausa.recibidas : 0}
      sigueAlFinal={siguiendo} aviso={aviso} rendido={rendido} idPanel={idPanel} logRef={logRef}
      revelador={revelador} nRevelados={revelados}
      onAlternar={() => setAbierta((a) => !a)} onPausar={alternarPausa} onCopiar={copiar}
      onIrAlFinal={irAlFinal} onScroll={alScroll} onReintentar={reintentar} onOcultarTodo={ocultarTodo}
    />
  );
}
