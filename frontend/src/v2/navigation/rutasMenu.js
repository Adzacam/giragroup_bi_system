/**
 * Fuente única del menú de navegación v2 (A6): el Sidebar, las migas de pan y la
 * paleta de comandos derivan de aquí los nombres y las rutas visibles por rol.
 */
import {
  LayoutDashboard, ShieldCheck, FileUp, Wand2, CheckSquare,
  GitMerge, GraduationCap, Star, BookOpen, TrendingUp, DollarSign,
  PieChart, Target, LineChart, Users, Settings,
  SlidersHorizontal, FileSpreadsheet, Scale, UserRound } from 'lucide-react';

export const ITEM_DASHBOARD = { path: '/dashboard', label: 'Cuadro de Mando Integral', icon: LayoutDashboard };
export const ITEM_REPORTES = { path: '/reportes', label: 'Centro de Reportes', icon: FileSpreadsheet };
export const ITEM_AJUSTES = { path: '/ajustes', label: 'Ajustes del Sistema', icon: SlidersHorizontal };

export const ROLE_MENUS = {
  AUDITOR_CALIDAD: [
    { id: 'ingesta', path: '/dataops/ingesta', label: '① Ingesta de Archivos', icon: FileUp },
    { id: 'beto', path: '/dataops/beto', label: '② Lectura de BETO', icon: Wand2 },
    { id: 'revision', path: '/dataops/revision', label: '③ Revisión Humana', icon: CheckSquare },
    { id: 'datos-maestros', path: '/dataops/datos-maestros', label: 'Datos Maestros & Catálogo', icon: GitMerge },
    { id: 'auditoria', path: '/admin/auditoria', label: 'Auditoría del Sistema', icon: ShieldCheck },
  ],
  DIRECTOR_ACADEMICO: [
    { id: 'inscritos', path: '/academico/inscritos', label: 'Estado de Inscritos', icon: Users },
    { id: 'perfil', path: '/academico/perfil', label: 'Perfil del Estudiante', icon: UserRound },
    { id: 'rendimiento', path: '/academico/rendimiento', label: 'Alertas Tempranas (IF/THEN)', icon: GraduationCap },
    { id: 'docente', path: '/academico/docente', label: 'Evaluación Docente', icon: Star },
    { id: 'catalogo', path: '/academico/catalogo', label: 'Catálogo Curricular y Actas', icon: BookOpen },
    { id: 'proyeccion', path: '/academico/proyeccion', label: 'Proyección de Alumnos', icon: TrendingUp },
  ],
  ANALISTA_FINANCIERO: [
    { id: 'recaudacion', path: '/financiero/recaudacion', label: 'Cobranzas y Recaudación', icon: DollarSign },
    { id: 'cartera', path: '/financiero/cartera', label: 'Gestión de Cartera y Mora', icon: PieChart },
    { id: 'alertas', path: '/alertas-tempranas', label: 'Alertas Tempranas (IF/THEN)', icon: GraduationCap },
    { id: 'metas', path: '/financiero/metas', label: 'Metas vs. Ejecutado', icon: Target },
    { id: 'rentabilidad', path: '/financiero/rentabilidad', label: 'Rentabilidad de Programas', icon: Scale },
    { id: 'proyeccion', path: '/financiero/proyeccion', label: 'Proyección Financiera', icon: LineChart },
  ],
  ANALISTA_MARKETING: [
    { id: 'inscritos', path: '/academico/inscritos', label: 'Estado de Inscritos', icon: Users },
    { id: 'perfil', path: '/academico/perfil', label: 'Perfil del Estudiante', icon: UserRound },
    { id: 'proyeccion', path: '/academico/proyeccion', label: 'Demanda y Viabilidad', icon: TrendingUp },
    { id: 'catalogo', path: '/academico/programas', label: 'Catálogo de Oferta', icon: BookOpen },
  ],
};

export const ADMIN_OPERATIVE_CLUSTERS = [
  {
    id: 'dataops',
    label: 'Flujo DataOps & BETO',
    defaultOpen: true,
    items: [
      { path: '/dataops/ingesta', label: '① Ingesta de Archivos', icon: FileUp },
      { path: '/dataops/beto', label: '② Lectura de BETO', icon: Wand2 },
      { path: '/dataops/revision', label: '③ Revisión Humana', icon: CheckSquare },
    ],
  },
  {
    id: 'acad',
    label: 'Área Académica',
    defaultOpen: false,
    items: [
      { path: '/academico/inscritos', label: 'Estado de Inscritos', icon: Users },
      { path: '/academico/perfil', label: 'Perfil del Estudiante', icon: UserRound },
      { path: '/academico/rendimiento', label: 'Alertas Tempranas (IF/THEN)', icon: GraduationCap },
      { path: '/academico/docente', label: 'Evaluación Docente', icon: Star },
      { path: '/academico/catalogo', label: 'Catálogo Curricular', icon: BookOpen },
      { path: '/academico/proyeccion', label: 'Proyección de Alumnos', icon: TrendingUp },
    ],
  },
  {
    id: 'fin',
    label: 'Área Financiera',
    defaultOpen: false,
    items: [
      { path: '/financiero/recaudacion', label: 'Recaudación', icon: DollarSign },
      { path: '/financiero/cartera', label: 'Cartera y Mora', icon: PieChart },
      { path: '/financiero/metas', label: 'Metas de Gestión', icon: Target },
      { path: '/financiero/rentabilidad', label: 'Rentabilidad', icon: Scale },
      { path: '/financiero/proyeccion', label: 'Proyección Financiera', icon: LineChart },
    ],
  },
];

export const AJUSTES_CLUSTER = {
  id: 'ajustes',
  label: 'Administración',
  defaultOpen: false,
  items: [
    { path: '/admin/usuarios', label: 'Gestión de Usuarios', icon: Users },
    { path: '/admin/catalogos', label: 'Catálogos Maestros', icon: Settings },
    { path: '/admin/auditoria', label: 'Auditoría del Sistema', icon: ShieldCheck },
    { path: '/ajustes', label: 'Ajustes del Sistema', icon: SlidersHorizontal },
  ],
};


/** Nombres de rutas que no están en el menú (o con otro alias). */
const NOMBRES_EXTRA = {
  '/cmi': 'Cuadro de Mando Integral',
  '/notificaciones': 'Notificaciones',
  '/alertas-tempranas': 'Alertas Tempranas (IF/THEN)',
  '/academico/alertas': 'Alertas Tempranas (IF/THEN)',
  '/academico/programas': 'Catálogo de Oferta',
  '/admin/human-review': 'Revisión Humana',
  '/admin/revision': 'Revisión Humana',
};

const GRUPOS_POR_PREFIJO = [
  ['/dataops', 'Flujo DataOps & BETO'],
  ['/academico', 'Área Académica'],
  ['/alertas-tempranas', 'Área Académica'],
  ['/financiero', 'Área Financiera'],
  ['/admin', 'Administración'],
];

function todosLosItems() {
  return [
    ITEM_DASHBOARD, ITEM_REPORTES, ITEM_AJUSTES,
    ...ADMIN_OPERATIVE_CLUSTERS.flatMap((c) => c.items),
    ...AJUSTES_CLUSTER.items,
    ...Object.values(ROLE_MENUS).flat(),
  ];
}

/** Mapa ruta -> nombre legible (único lugar). El primero que aparece gana. */
export const NOMBRES_RUTA = (() => {
  const mapa = {};
  for (const it of todosLosItems()) {
    if (!(it.path in mapa)) mapa[it.path] = it.label;
  }
  for (const [k, v] of Object.entries(NOMBRES_EXTRA)) {
    if (!(k in mapa)) mapa[k] = v;
  }
  return mapa;
})();

export function grupoDeRuta(path = '') {
  const hit = GRUPOS_POR_PREFIJO.find(([p]) => path === p || path.startsWith(`${p}/`));
  return hit ? hit[1] : null;
}

/**
 * Barra inferior móvil (F5): 4 rutas más usadas por rol; el quinto lugar es «Más»,
 * que abre el menú completo. Las rutas salen del menú del rol (no se inventan) y
 * la etiqueta corta, cuando el nombre de pantalla no cabe, se declara aquí.
 */
const RUTAS_BARRA_MOVIL = {
  ADMIN: ['/dashboard', '/dataops/ingesta', '/academico/inscritos', '/financiero/recaudacion'],
  AUDITOR_CALIDAD: ['/dashboard', '/dataops/ingesta', '/dataops/beto', '/dataops/revision'],
  DIRECTOR_ACADEMICO: ['/dashboard', '/academico/inscritos', '/academico/rendimiento', '/academico/docente'],
  ANALISTA_FINANCIERO: ['/dashboard', '/financiero/recaudacion', '/financiero/cartera', '/financiero/metas'],
  ANALISTA_MARKETING: ['/dashboard', '/academico/inscritos', '/academico/proyeccion', '/academico/programas'],
};

export const ETIQUETA_CORTA = {
  '/dashboard': 'Inicio',
  '/dataops/ingesta': 'Ingesta',
  '/dataops/beto': 'BETO',
  '/dataops/revision': 'Revisión',
  '/academico/inscritos': 'Inscritos',
  '/academico/rendimiento': 'Alertas',
  '/academico/docente': 'Docentes',
  '/academico/proyeccion': 'Demanda',
  '/academico/programas': 'Oferta',
  '/financiero/recaudacion': 'Cobranza',
  '/financiero/cartera': 'Cartera',
  '/financiero/metas': 'Metas',
};

export function etiquetaCorta(path) {
  return ETIQUETA_CORTA[path] || NOMBRES_RUTA[path] || path;
}

/** Ítems de la barra inferior móvil para un rol (sin «Más»). Solo rutas visibles para el rol. */
export function itemsBarraMovil(role) {
  const visibles = new Map(seccionesParaRol(role).map((s) => [s.path, s]));
  const rutas = RUTAS_BARRA_MOVIL[role] || RUTAS_BARRA_MOVIL.ADMIN;
  return rutas
    .filter((p) => visibles.has(p))
    .map((p) => ({ path: p, label: etiquetaCorta(p), nombre: NOMBRES_RUTA[p] || visibles.get(p).label, icon: visibles.get(p).icon }));
}

/** Secciones (rutas del menú) visibles para un rol, sin duplicados. No incluye KPI. */
export function seccionesParaRol(role) {
  const base = role === 'ADMIN'
    ? [
        ITEM_DASHBOARD, ITEM_REPORTES,
        ...ADMIN_OPERATIVE_CLUSTERS.flatMap((c) => c.items.map((i) => ({ ...i, grupo: c.label }))),
        ...AJUSTES_CLUSTER.items.map((i) => ({ ...i, grupo: AJUSTES_CLUSTER.label })),
      ]
    : [ITEM_DASHBOARD, ITEM_REPORTES, ...(ROLE_MENUS[role] || []), ITEM_AJUSTES];
  const vistos = new Set();
  return base.filter((i) => (vistos.has(i.path) ? false : (vistos.add(i.path), true)));
}
