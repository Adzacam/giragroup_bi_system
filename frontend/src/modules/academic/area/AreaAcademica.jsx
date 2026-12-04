import React, { lazy, Suspense, useCallback, useMemo } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarraFiltros, Esqueleto } from '../../../components/tablero';
import CachedSubTabsV2 from '../../../v2/components/CachedSubTabsV2';
import useFiltrosUrl from '../../../hooks/useFiltrosUrl';
import { useAuth } from '../../../context/AuthContext';
import { FILTROS_DEFECTO, aParams, consultas, nombreMes } from './consultas';
import '../../finance/area/area.css';

const EstadoInscritos = lazy(() => import('../EstadoInscritos'));
const PerfilDemografico = lazy(() => import('../PerfilDemografico'));
const DesempenoDocente = lazy(() => import('../DesempenoDocente'));
const RendimientoAlertas = lazy(() => import('../RendimientoAlertas'));
const CatalogoCurricular = lazy(() => import('../CatalogoCurricular'));
const ProyeccionAlumnos = lazy(() => import('../ProyeccionAlumnos'));

const DIR = 'DIRECTOR_ACADEMICO';
const MKT = 'ANALISTA_MARKETING';
/** Roles con acceso a /areas/facetas?ambito=academica (B6) */
const ROLES_FACETAS = ['ADMIN', DIR, MKT];

/**
 * V1.1-E7: las vistas del área en una sola ruta `/academico/:vista`, como el Área Financiera (D7).
 * Cada vista declara sus roles (los mismos que tenía su ruta o su endpoint); las pestañas solo muestran las
 * permitidas. `usaFiltros`: la vista lee la barra compartida (Alertas y Proyección tienen sus propios controles).
 */
export const VISTAS = [
  { id: 'inscritos', etiqueta: 'Inscritos', Componente: EstadoInscritos, roles: ['ADMIN', DIR, MKT], usaFiltros: true, precarga: ['inscritos'] },
  { id: 'perfil', etiqueta: 'Perfil del estudiante', Componente: PerfilDemografico, roles: ['ADMIN', DIR, MKT], usaFiltros: true, precarga: ['perfil'] },
  { id: 'docente', etiqueta: 'Evaluación docente', Componente: DesempenoDocente, roles: ['ADMIN', DIR], usaFiltros: true, precarga: ['docentes'] },
  { id: 'rendimiento', etiqueta: 'Alertas tempranas', Componente: RendimientoAlertas, roles: ['ADMIN', DIR, 'ANALISTA_FINANCIERO', 'AUDITOR_CALIDAD'], usaFiltros: false, precarga: [] },
  { id: 'catalogo', etiqueta: 'Catálogo', Componente: CatalogoCurricular, roles: ['ADMIN', DIR, MKT], usaFiltros: true, precarga: ['programas'] },
  { id: 'proyeccion', etiqueta: 'Proyección', Componente: ProyeccionAlumnos, roles: ['ADMIN', DIR, MKT], usaFiltros: false, precarga: [] },
];

/** Rutas anteriores que siguen funcionando */
export const ALIAS = { alertas: 'rendimiento', programas: 'catalogo', docentes: 'docente' };

/** Todos los roles que ven al menos una vista (para la RoleRoute de App.jsx) */
export const ROLES_AREA = [...new Set(VISTAS.flatMap((v) => v.roles))];

function opcionesFaceta(facetas, id) {
  return (facetas?.facetas?.[id] || []).map(({ valor }) => ({
    valor: String(valor),
    etiqueta: id === 'mes' ? nombreMes(valor) : String(valor),
  }));
}

export default function AreaAcademica() {
  const { vista } = useParams();
  const { search } = useLocation();
  const { role } = useAuth();
  const qc = useQueryClient();
  const { filtros, setFiltros, reiniciar } = useFiltrosUrl(FILTROS_DEFECTO);
  const params = useMemo(() => aParams(filtros), [filtros]);
  const permitidas = useMemo(() => VISTAS.filter((v) => v.roles.includes(role)), [role]);
  const activa = permitidas.find((v) => v.id === vista);
  const { data: facetas } = useQuery({ ...consultas.facetas(), enabled: ROLES_FACETAS.includes(role) && Boolean(activa?.usaFiltros) });

  const definicionFiltros = useMemo(() => [
    { id: 'gestion', etiqueta: 'Gestión', placeholder: 'Todas', opciones: opcionesFaceta(facetas, 'gestion') },
    { id: 'mes', etiqueta: 'Mes', placeholder: 'Todos', opciones: opcionesFaceta(facetas, 'mes') },
    { id: 'escuela', etiqueta: 'Escuela', placeholder: 'Todas', opciones: opcionesFaceta(facetas, 'escuela') },
    { id: 'tipo', etiqueta: 'Tipo de programa', placeholder: 'Todos', opciones: opcionesFaceta(facetas, 'tipo') },
    { id: 'programa', etiqueta: 'Programa', placeholder: 'Todos', opciones: opcionesFaceta(facetas, 'programa') },
  ], [facetas]);

  const valorBarra = useMemo(() => ({
    busqueda: '',
    filtros: Object.fromEntries(Object.entries(filtros).filter(([, v]) => v !== '')),
  }), [filtros]);

  const onCambiarFiltros = useCallback(({ filtros: sel }) => {
    if (Object.values(sel).every((v) => v === '' || v == null)) reiniciar(); else setFiltros({ ...FILTROS_DEFECTO, ...sel });
  }, [setFiltros, reiniciar]);

  const precargar = useCallback((v) => {
    for (const nombre of v.precarga) qc.prefetchQuery(consultas[nombre](params));
  }, [qc, params]);

  const tabs = useMemo(() => permitidas.map((v) => ({
    id: v.id,
    render: () => (
      <Suspense fallback={<Esqueleto nombre="la vista" lineas={6} />}>
        <v.Componente filtros={filtros} params={params} setFiltros={setFiltros} activa={v.id === vista} enArea />
      </Suspense>
    ),
  })), [permitidas, filtros, params, setFiltros, vista]);

  if (ALIAS[vista]) return <Navigate to={`/academico/${ALIAS[vista]}${search}`} replace />;
  if (!activa) {
    const primera = permitidas[0];
    return primera ? <Navigate to={`/academico/${primera.id}${search}`} replace /> : <Navigate to="/" replace />;
  }

  return (
    <div className="fa-area">
      <nav className="fa-pestanas" role="tablist" aria-label="Vistas del Área Académica">
        {permitidas.map((v) => {
          const sel = v.id === vista;
          return (
            <Link
              key={v.id}
              role="tab"
              aria-selected={sel}
              aria-current={sel ? 'page' : undefined}
              className={`fa-pestana${sel ? ' is-active' : ''}`}
              to={{ pathname: `/academico/${v.id}`, search }}
              onMouseEnter={() => precargar(v)}
              onFocus={() => precargar(v)}
            >
              {v.etiqueta}
            </Link>
          );
        })}
      </nav>

      {activa.usaFiltros && (
        <BarraFiltros
          nombre="Filtros del Área Académica"
          filtros={definicionFiltros}
          value={valorBarra}
          onChange={onCambiarFiltros}
          conBusqueda={false}
          className="fa-filtros"
        />
      )}

      <CachedSubTabsV2 tabs={tabs} activeTabId={vista} maxCached={6} className="fa-vistas" />
    </div>
  );
}
