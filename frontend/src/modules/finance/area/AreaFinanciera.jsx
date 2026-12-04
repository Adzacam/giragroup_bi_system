import React, { lazy, Suspense, useCallback, useMemo } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarraFiltros, Esqueleto } from '../../../components/tablero';
import CachedSubTabsV2 from '../../../v2/components/CachedSubTabsV2';
import useFiltrosUrl from '../../../hooks/useFiltrosUrl';
import { FILTROS_DEFECTO, aParams, consultas, nombreMes } from './consultas';
import './area.css';

const MetasGestion = lazy(() => import('../MetasGestion'));
const RecaudacionCobranzas = lazy(() => import('../RecaudacionCobranzas'));
const CarteraMora = lazy(() => import('../CarteraMora'));
const RentabilidadProgramas = lazy(() => import('../RentabilidadProgramas'));
const ProyeccionFinanciera = lazy(() => import('../ProyeccionFinanciera'));

/**
 * V1.1-D7: las 5 vistas del área en una sola ruta `/financiero/:vista`.
 * - Las vistas visitadas quedan montadas (CachedSubTabsV2): volver a una no recarga.
 * - Los filtros viven en la URL y se conservan al cambiar de vista (los enlaces llevan `location.search`).
 * - Pasar el cursor o el foco por una pestaña precarga sus datos con las mismas opciones de react-query.
 */
export const VISTAS = [
  { id: 'metas', etiqueta: 'Metas', Componente: MetasGestion, precarga: ['resumen'] },
  { id: 'recaudacion', etiqueta: 'Recaudación', Componente: RecaudacionCobranzas, precarga: ['cobranza'] },
  { id: 'cartera', etiqueta: 'Cartera y mora', Componente: CarteraMora, precarga: ['cartera'] },
  { id: 'rentabilidad', etiqueta: 'Rentabilidad', Componente: RentabilidadProgramas, precarga: ['rentabilidad', 'techos'] },
  { id: 'proyeccion', etiqueta: 'Proyección', Componente: ProyeccionFinanciera, precarga: [] },
];

function opcionesFaceta(facetas, id) {
  const lista = facetas?.facetas?.[id] || [];
  return lista.map(({ valor }) => ({
    valor: String(valor),
    etiqueta: id === 'mes' ? nombreMes(valor) : String(valor),
  }));
}

export default function AreaFinanciera() {
  const { vista } = useParams();
  const { search } = useLocation();
  const qc = useQueryClient();
  const { filtros, setFiltros, reiniciar } = useFiltrosUrl(FILTROS_DEFECTO);
  const params = useMemo(() => aParams(filtros), [filtros]);
  const { data: facetas } = useQuery(consultas.facetas());

  const definicionFiltros = useMemo(() => [
    { id: 'gestion', etiqueta: 'Gestión', placeholder: 'Vigente', opciones: opcionesFaceta(facetas, 'gestion') },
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
    const parche = { ...FILTROS_DEFECTO, ...sel };
    if (Object.values(sel).every((v) => v === '' || v == null)) reiniciar(); else setFiltros(parche);
  }, [setFiltros, reiniciar]);

  const precargar = useCallback((v) => {
    for (const nombre of v.precarga) qc.prefetchQuery(consultas[nombre](params));
  }, [qc, params]);

  const tabs = useMemo(() => VISTAS.map((v) => ({
    id: v.id,
    render: () => (
      <Suspense fallback={<Esqueleto nombre="la vista" lineas={6} />}>
        <v.Componente filtros={filtros} params={params} setFiltros={setFiltros} activa={v.id === vista} />
      </Suspense>
    ),
  })), [filtros, params, setFiltros, vista]);

  if (!VISTAS.some((v) => v.id === vista)) return <Navigate to={`/financiero/metas${search}`} replace />;

  return (
    <div className="fa-area">
      <nav className="fa-pestanas" role="tablist" aria-label="Vistas del Área Financiera">
        {VISTAS.map((v) => {
          const activa = v.id === vista;
          return (
            <Link
              key={v.id}
              role="tab"
              aria-selected={activa}
              aria-current={activa ? 'page' : undefined}
              className={`fa-pestana${activa ? ' is-active' : ''}`}
              to={{ pathname: `/financiero/${v.id}`, search }}
              onMouseEnter={() => precargar(v)}
              onFocus={() => precargar(v)}
            >
              {v.etiqueta}
            </Link>
          );
        })}
      </nav>

      <BarraFiltros
        nombre="Filtros del Área Financiera"
        filtros={definicionFiltros}
        value={valorBarra}
        onChange={onCambiarFiltros}
        conBusqueda={false}
        className="fa-filtros"
      />

      <CachedSubTabsV2 tabs={tabs} activeTabId={vista} maxCached={5} className="fa-vistas" />
    </div>
  );
}
