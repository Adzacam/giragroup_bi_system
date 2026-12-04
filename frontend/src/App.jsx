import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import TareasSegundoPlano from './components/shared/TareasSegundoPlano';
import { NotificationProvider } from './context/NotificationContext';
import { Toaster } from 'sileo';
import IsometricCanvasBackground from './components/canvas3d/IsometricCanvasBackground';

/* ─── Lazy-loaded modules ─── */
const LoginPage           = lazy(() => import('./modules/auth/LoginPage'));
const NotificationsPage   = lazy(() => import('./modules/notifications/NotificationsPage'));

// DataOps (Flujo Canónico Guiado de 3 Pasos & Módulos Especializados)
const IngestView                  = lazy(() => import('./modules/dataops/IngestView'));
const BetoReadingFlowView         = lazy(() => import('./modules/dataops/BetoReadingFlowView'));
const HumanReviewFlowView         = lazy(() => import('./modules/dataops/HumanReviewFlowView'));
const MasterDataView              = lazy(() => import('./modules/dataops/MasterDataView'));

function TextoRedirect({ prefix = '' }) {
  const { id } = useParams();
  const target = id ? `${prefix}/dataops/lote/${id}/beto?tab=texto` : `${prefix}/dataops/beto?tab=texto`;
  return <Navigate to={target} replace />;
}

// Academic
const RendimientoAlertas  = lazy(() => import('./modules/academic/RendimientoAlertas'));
const AreaAcademica = lazy(() => import('./modules/academic/area/AreaAcademica'));

// Finance
const AreaFinanciera = lazy(() => import('./modules/finance/area/AreaFinanciera'));

// Admin
const CuadroMandoIntegral = lazy(() => import('./modules/admin/CuadroMandoIntegral'));
const GestionUsuarios     = lazy(() => import('./modules/admin/GestionUsuarios'));
const CatalogosMaestros   = lazy(() => import('./modules/admin/CatalogosMaestros'));
const AuditoriaSistema    = lazy(() => import('./modules/admin/AuditoriaSistema'));
const MuestrarioTablero   = lazy(() => import('./modules/admin/tablero/MuestrarioTablero'));
const AjustesSistema      = lazy(() => import('./modules/settings/AjustesSistema'));
const CentroReportes      = lazy(() => import('./modules/reports/CentroReportes'));

import { ThemeProvider } from './context/ThemeContext';
import { FuenteProvider } from './v2/context/FuenteContext';
import { V2_ROLE_REDIRECTS, quitarPrefijoV2 } from './v2/utils/v2Routes';
import MainLayoutV2 from './v2/layout/MainLayoutV2';

import { queryClient } from './api/queryClient';
import { LoteFlowRoute } from './modules/dataops/context/LoteFlowContext';

/* ─── Structured Institutional Section Loading Fallback ─── */
function LoadingFallback() {
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('gira:suspense-state', { detail: { active: true } }));
    return () => {
      window.dispatchEvent(new CustomEvent('gira:suspense-state', { detail: { active: false } }));
    };
  }, []);

  return (
    <div className="section-loading-container" role="status" aria-live="polite">
      {/* Top animated progress bar inside the loading section */}
      <div className="section-loading-topbar">
        <div className="section-loading-topbar-fill" />
      </div>

      {/* Institutional Loading Banner */}
      <div className="section-loading-banner">
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '50%',
              border: '3px solid var(--color-border)',
              borderTopColor: 'var(--color-gira-gold)',
              animation: 'spin 0.75s linear infinite',
              flexShrink: 0,
            }}
          />
          <div>
            <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--color-ink-black)' }}>
              Cargando sección del sistema...
            </div>
            <div style={{ fontSize: '12px', color: 'var(--color-slate-gray)', marginTop: '2px' }}>
              Sincronizando módulo analítico y vistas operativas · GIRA Group BI
            </div>
          </div>
        </div>
        <span
          style={{
            fontSize: '10.5px',
            fontFamily: 'var(--font-mono)',
            fontWeight: 700,
            padding: '4px 10px',
            borderRadius: '9999px',
            backgroundColor: 'rgba(217, 155, 38, 0.14)',
            color: 'var(--color-gira-gold)',
            whiteSpace: 'nowrap',
          }}
        >
          CARGANDO MÓDULO
        </span>
      </div>

      {/* Skeleton KPI Row */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '16px',
        }}
      >
        <div className="skeleton-shimmer" style={{ height: '104px' }} />
        <div className="skeleton-shimmer" style={{ height: '104px' }} />
        <div className="skeleton-shimmer" style={{ height: '104px' }} />
      </div>

      {/* Skeleton Main Content Area */}
      <div className="skeleton-shimmer" style={{ height: '280px', width: '100%' }} />
    </div>
  );
}

/* ─── Protected Route ─── */
function ProtectedRoute({ children }) {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return children;
}

/* ─── Role-based route guard ─── */
function RoleRoute({ allowedRoles, fallbackPath = '/dashboard', children }) {
  const { role } = useAuth();
  if (!allowedRoles.includes(role)) return <Navigate to={fallbackPath} replace />;
  return children;
}

/* ─── Default dashboard redirect by role (UI oficial en raíz) ─── */
function DashboardRedirect() {
  const { role } = useAuth();
  return <Navigate to={V2_ROLE_REDIRECTS[role] || '/dashboard'} replace />;
}

/* ─── Retrocompatibilidad /v2/* -> /* ─── */
function V2LegacyRedirect() {
  const location = useLocation();
  const stripped = quitarPrefijoV2(location.pathname);
  const target = !stripped || stripped === '/' ? '/dashboard' : stripped;
  return <Navigate to={`${target}${location.search || ''}${location.hash || ''}`} replace />;
}

/* ─── App ─── */
function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <ThemeProvider>
            <FuenteProvider>
            <NotificationProvider>
              {/* Un solo Toaster dibuja las dos zonas: arriba al centro y cargas abajo a la derecha (ver services/sileoToast.js) */}
              <Toaster
                position="top-center"
                offset={{ top: 12, right: 16, bottom: 20 }}
                options={{
                  fill: "#17191c",
                  roundness: 16,
                  styles: {
                    title: "sileo-title",
                    description: "sileo-desc",
                    badge: "sileo-badge",
                    button: "sileo-btn",
                  },
                }}
              />
              <IsometricCanvasBackground />
            <Suspense fallback={<LoadingFallback />}>
              <Routes>
                {/* Public */}
                <Route path="/login" element={<LoginPage />} />
                <Route path="/v2/login" element={<Navigate to="/login" replace />} />


                {/* Protected shell (Interfaz oficial) */}
                <Route path="/" element={
                  <ProtectedRoute>
                    <MainLayoutV2 />
                  </ProtectedRoute>
                }>
                  {/* Default redirect */}
                  <Route index element={<DashboardRedirect />} />

                  {/* Admin dashboard (also accessible to all roles as overview) */}
                  <Route path="dashboard" element={<CuadroMandoIntegral />} />
                  <Route path="cmi" element={<CuadroMandoIntegral />} />

                  {/* Centro de Reportes Institucionales (HU-12) */}
                  <Route path="reportes" element={
                    <RoleRoute allowedRoles={['ADMIN', 'DIRECTOR_ACADEMICO', 'ANALISTA_FINANCIERO', 'AUDITOR_CALIDAD', 'ANALISTA_MARKETING']}>
                      <CentroReportes />
                    </RoleRoute>
                  } />

                  {/* Notifications (all roles) */}
                  <Route path="notificaciones" element={<NotificationsPage />} />

                  {/* System Settings (all roles) */}
                  <Route path="ajustes" element={<AjustesSistema />} />

                {/* ─── DataOps: Flujo Canónico Guiado de 3 Pasos (AUDITOR_CALIDAD + ADMIN) ─── */}
                <Route path="dataops/ingesta" element={
                  <RoleRoute allowedRoles={['AUDITOR_CALIDAD', 'ADMIN']}>
                    <IngestView />
                  </RoleRoute>
                } />
                {/* Pasos ②③ comparten borradores y estado de solo lectura (LoteFlowContext) */}
                <Route element={<LoteFlowRoute />}>
                <Route path="dataops/texto" element={<TextoRedirect />} />
                <Route path="dataops/lote/:id/texto" element={<TextoRedirect />} />
                <Route path="dataops/beto" element={
                  <RoleRoute allowedRoles={['AUDITOR_CALIDAD', 'ADMIN']}>
                    <BetoReadingFlowView />
                  </RoleRoute>
                } />
                <Route path="dataops/lote/:id/beto" element={
                  <RoleRoute allowedRoles={['AUDITOR_CALIDAD', 'ADMIN']}>
                    <BetoReadingFlowView />
                  </RoleRoute>
                } />
                <Route path="dataops/revision" element={
                  <RoleRoute allowedRoles={['AUDITOR_CALIDAD', 'ADMIN']}>
                    <HumanReviewFlowView />
                  </RoleRoute>
                } />
                <Route path="dataops/lote/:id/revision" element={
                  <RoleRoute allowedRoles={['AUDITOR_CALIDAD', 'ADMIN']}>
                    <HumanReviewFlowView />
                  </RoleRoute>
                } />
                </Route>

                {/* Vistas Avanzadas y de Soporte — G3: ruta única hacia /admin/catalogos */}
                <Route path="dataops/datos-maestros" element={<Navigate to="/admin/catalogos" replace />} />

                {/* Redirecciones de Compatibilidad */}
                <Route path="dataops/beto-ner" element={<Navigate to="/dataops/beto" replace />} />
                <Route path="dataops/hitl" element={<Navigate to="/dataops/revision" replace />} />
                <Route path="dataops/auditoria-humana" element={<Navigate to="/dataops/revision" replace />} />
                <Route path="dataops/nlp-lab" element={<Navigate to="/dataops/beto" replace />} />
                <Route path="dataops/fuentes" element={<Navigate to="/dataops/ingesta" replace />} />
                <Route path="dataops/procesamiento" element={<Navigate to="/dataops/ingesta" replace />} />
                <Route path="dataops/entidades" element={<Navigate to="/dataops/revision" replace />} />
                <Route path="dataops/inconsistencias" element={<Navigate to="/dataops/revision" replace />} />
                <Route path="dataops/telemetria" element={<Navigate to="/dataops/beto" replace />} />

                {/* ─── Academic & Early Warning routes (Vista 3: Monitoreo de Reglas de Umbral y Alertas Tempranas) ─── */}
                <Route path="alertas-tempranas" element={
                  <RoleRoute allowedRoles={['DIRECTOR_ACADEMICO', 'ANALISTA_FINANCIERO', 'AUDITOR_CALIDAD', 'ADMIN']}>
                    <RendimientoAlertas />
                  </RoleRoute>
                } />
                {/* V1.1-E7: las vistas del área en una ruta; cada vista filtra por rol dentro de AreaAcademica */}
                <Route path="academico/:vista" element={
                  <RoleRoute allowedRoles={['DIRECTOR_ACADEMICO', 'ANALISTA_MARKETING', 'ANALISTA_FINANCIERO', 'AUDITOR_CALIDAD', 'ADMIN']}>
                    <AreaAcademica />
                  </RoleRoute>
                } />

                {/* ─── Finance routes (ANALISTA_FINANCIERO + ADMIN) ─── */}
                {/* V1.1-D7: las 5 vistas del área en una ruta; filtros compartidos en la URL */}
                <Route path="financiero/:vista" element={
                  <RoleRoute allowedRoles={['ANALISTA_FINANCIERO', 'ADMIN']}>
                    <AreaFinanciera />
                  </RoleRoute>
                } />

                {/* ─── Admin & Auditoría routes ─── */}
                <Route path="admin/usuarios" element={
                  <RoleRoute allowedRoles={['ADMIN']}>
                    <GestionUsuarios />
                  </RoleRoute>
                } />
                <Route path="_tablero" element={
                  <RoleRoute allowedRoles={['ADMIN']}>
                    <MuestrarioTablero />
                  </RoleRoute>
                } />
                <Route path="admin/catalogos" element={
                  <RoleRoute allowedRoles={['ADMIN']}>
                    <CatalogosMaestros />
                  </RoleRoute>
                } />
                <Route path="admin/auditoria" element={
                  <RoleRoute allowedRoles={['ADMIN', 'AUDITOR_CALIDAD']}>
                    <AuditoriaSistema />
                  </RoleRoute>
                } />
                <Route path="admin/human-review" element={
                  <RoleRoute allowedRoles={['ADMIN', 'AUDITOR_CALIDAD']}>
                    <HumanReviewFlowView />
                  </RoleRoute>
                } />
                <Route path="admin/revision" element={
                  <RoleRoute allowedRoles={['ADMIN', 'AUDITOR_CALIDAD']}>
                    <HumanReviewFlowView />
                  </RoleRoute>
                } />
              </Route>

              {/* ─── Retrocompatibilidad /v2/* -> rutas raíz oficiales /* ─── */}
              <Route path="/v2" element={<Navigate to="/dashboard" replace />} />
              <Route path="/v2/*" element={<V2LegacyRedirect />} />

              {/* Catch-all */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
            </NotificationProvider>
            </FuenteProvider>
          </ThemeProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
