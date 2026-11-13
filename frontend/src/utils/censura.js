/**
 * Utilidades de censura y revelación (F14-R1). Sin React: se prueban en Node.
 *
 * Origenes de la revelación auditada:
 *  - registro: GET /api/v1/dataops/registro/{id}/revelar-ci (bandeja y lectura de lote).
 *    Roles del endpoint: ADMIN y AUDITOR_CALIDAD (backend/routers/dataops/lectura.py).
 *  - estudiante: GET /api/v1/riesgos/estudiante/{id}/revelar (alertas y cartera): campos nombre, ci y codigo_estudiante.
 *    Roles del endpoint: ADMIN, ANALISTA_FINANCIERO y DIRECTOR_ACADEMICO (backend/routers/riesgos.py).
 *  - usuario: GET /api/v1/users/{id}/revelar-correo (listado de /admin/usuarios, F14B-S2).
 *    Rol del endpoint: ADMIN (backend/routers/users.py).
 *
 * El servidor es quien decide; esta lista solo evita ofrecer un botón que acabaría en 403.
 */
export const ROLES_REVELAR = {
  registro: ['ADMIN', 'AUDITOR_CALIDAD'],
  estudiante: ['ADMIN', 'ANALISTA_FINANCIERO', 'DIRECTOR_ACADEMICO'],
  usuario: ['ADMIN'],
};

export const RAZON_SIN_PERMISO = 'Tu rol no puede ver este dato';
export const RAZON_SIN_DATO = 'No hay dato que ver';

/** Sin rol conocido (pantalla sin sesión en pruebas) se deja pasar: el servidor sigue siendo la barrera. */
export const puedeRevelar = (origen, rol) => {
  if (!rol) return true;
  return (ROLES_REVELAR[origen] || ROLES_REVELAR.registro).includes(String(rol).toUpperCase());
};

/** Rol desde el contexto de sesión (role) o desde el usuario guardado (user.role o user.rol). */
export const rolDeSesion = (auth) => auth?.role || auth?.user?.role || auth?.user?.rol || null;

const YA_ENMASCARADO = /•{2,}[0-9A-Za-z-]*/g;

/**
 * Pone la cédula revelada en un texto ya enmascarado (p. ej. el motivo de un caso).
 * Solo reemplaza máscaras de cédula cuyo final coincide con el final de la cédula revelada,
 * así un nombre enmascarado o la cédula de otra persona no se tocan.
 */
export const revelarCiEnTexto = (texto, ciReal) => {
  if (!texto || !ciReal) return texto || '';
  const ci = String(ciReal).trim();
  return String(texto).replace(YA_ENMASCARADO, (m) => {
    const cola = m.replace(/^•+/, '').replace(/^-/, '');
    return cola.length >= 2 && /\d/.test(cola) && ci.endsWith(cola) ? ci : m;
  });
};

/** Hay una máscara de cédula revelable en el texto (puntos seguidos de al menos 2 dígitos). */
export const tieneMascaraCi = (texto) => /•{2,}\d{2,}/.test(String(texto || ''));

/** Detecta un correo censurado o rotulado en una línea de texto de lote (E-MAIL: ••••, CORREO ELECTRONICO: ••••). */
export const lineaTieneCorreo = (texto) =>
  /@|\b(?:e-?mail|correo(?:\s+electr[oó]nico)?)\s*:/i.test(String(texto || ''));

/** Celular o teléfono censurado y rotulado en una línea (CELULAR: ••••567). */
export const lineaTieneCelular = (texto) =>
  /\b(?:celular|tel[eé]fono|m[oó]vil)\s*:\s*•/i.test(String(texto || ''));

/** Docente censurado y rotulado en una línea (DOCENTE: ••••). Distinto del nombre del estudiante. */
export const lineaTieneDocente = (texto) =>
  /\bdocente\s*:\s*•/i.test(String(texto || ''));

/**
 * Máscara de cédula del lado del cliente, idempotente (F14B-S5): una cédula que ya viene enmascarada del servidor
 * (••••190) se deja tal cual; solo se enmascara un valor completo. Antes volvía a cortarla y la dejaba como •••***90.
 */
export const maskCiCliente = (ci) => {
  if (!ci || ci === 'S/C') return 'S/C';
  const str = String(ci).trim();
  if (str.includes('•') || str.length <= 4) return str;
  return `${str.slice(0, 3)}***${str.slice(-2)}`;
};

/** Campo revelable al que corresponde una entidad de BETO según su etiqueta; null si no es un dato personal. */
export const campoDeEntidad = (etiqueta) => {
  const e = String(etiqueta || '').toLowerCase();
  if (/docente/.test(e)) return 'docente';
  if (/estudiante|persona|nombre|per|asesor/.test(e)) return 'nombre';
  if (/correo|e-?mail/.test(e)) return 'correo';
  if (/celular|tel[eé]fono/.test(e)) return 'celular';
  if (/ci|documento|c[eé]dula/.test(e)) return 'ci';
  return null;
};

/** Celdas de una línea original, como el servidor las parte: por barra vertical o, si no hay, por coma. */
export const partirCeldas = (linea) => {
  const texto = String(linea ?? '').trim();
  if (!texto) return [];
  return (texto.includes('|') ? texto.split('|') : texto.split(',')).map((c) => c.trim());
};

/** El nombre de un caso de hecho (HECHO-ACA-n, HECHO-FIN-n) abre el texto del caso; con el nombre revelado se pone en su lugar. */
export const revelarNombreEnTexto = (texto, nombre) => {
  if (!texto || !nombre) return texto || '';
  return String(texto).replace(/^••••/, nombre);
};

/** Alguna de las celdas o textos trae el patrón dado. */
export const algunaTiene = (valores, patron) =>
  (Array.isArray(valores) ? valores : [valores]).some((v) => patron(v));

/* ---------------------------------------------------------------------------
 * Registro de campos revelables de la pantalla montada (para «Ocultar todo»).
 * Solo guarda funciones y banderas; el valor revelado nunca pasa por aquí.
 * ------------------------------------------------------------------------- */
const campos = new Map();
const oyentes = new Set();
const VACIO = Object.freeze({ total: 0, revelados: 0 });
let instantanea = VACIO;

const recalcular = () => {
  let revelados = 0;
  campos.forEach((c) => { if (c.revelado) revelados += 1; });
  if (instantanea.total === campos.size && instantanea.revelados === revelados) return;
  instantanea = campos.size ? Object.freeze({ total: campos.size, revelados }) : VACIO;
  oyentes.forEach((fn) => fn());
};

export const registroCensura = {
  registrar(uid, estado) {
    campos.set(uid, { revelado: Boolean(estado?.revelado), ocultar: estado?.ocultar });
    recalcular();
  },
  quitar(uid) {
    if (campos.delete(uid)) recalcular();
  },
  ocultarTodo() {
    campos.forEach((c) => { if (c.revelado && typeof c.ocultar === 'function') c.ocultar(); });
  },
  suscribir(fn) {
    oyentes.add(fn);
    return () => oyentes.delete(fn);
  },
  leer: () => instantanea,
  servidor: () => VACIO,
  /** Solo para pruebas. */
  _reiniciar() {
    campos.clear();
    instantanea = VACIO;
  },
};

/* Un único botón Ocultar todo flotante por pantalla, aunque lo pidan muchas filas. */
const flotantes = [];
const oyentesFlotante = new Set();
const avisarFlotante = () => oyentesFlotante.forEach((fn) => fn());
export const botonFlotante = {
  reclamar(uid) {
    if (!flotantes.includes(uid)) flotantes.push(uid);
    avisarFlotante();
  },
  soltar(uid) {
    const i = flotantes.indexOf(uid);
    if (i >= 0) flotantes.splice(i, 1);
    avisarFlotante();
  },
  suscribir(fn) {
    oyentesFlotante.add(fn);
    return () => oyentesFlotante.delete(fn);
  },
  leer: () => flotantes[0] || null,
  servidor: () => null,
};
