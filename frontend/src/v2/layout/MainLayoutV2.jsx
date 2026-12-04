import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import TareasSegundoPlano from '../../components/shared/TareasSegundoPlano';
import { useFuente } from '../context/FuenteContext';
import { useSynchronizedNavigationV2 } from '../navigation/useSynchronizedNavigationV2';
import Migas from '../../components/navegacion/Migas';
import PaletaComandos from '../../components/navegacion/PaletaComandos';
import { seccionesParaRol } from '../navigation/rutasMenu';
import { marcarFinNavegacion } from '../navigation/medicionNavegacion';
import useRestauraScroll from '../../hooks/useRestauraScroll';
import { useScrollFlowV2 } from '../transitions/useScrollFlowV2';
import SidebarV2 from './SidebarV2';
import NavbarV2 from './NavbarV2';
import MobileBottomNavV2 from './MobileBottomNavV2';
import '../styles/v2-tokens.css';
import '../styles/v2-layout.css';
import '../styles/v2-buttons.css';
import '../styles/v2-transitions.css';

const MQ_MOVIL = '(max-width: 960px)';

function V2LoadingFallback() {
  return (
    <div className="section-loading-container" role="status" aria-live="polite">
      <div className="section-loading-topbar">
        <div className="section-loading-topbar-fill" />
      </div>
      <div className="skeleton-shimmer" style={{ height: '104px' }} />
      <div className="skeleton-shimmer" style={{ height: '280px', width: '100%' }} />
    </div>
  );
}

export default function MainLayoutV2() {
  const { role } = useAuth();
  const { fontPreset } = useFuente();
  const location = useLocation();
  // Sidebar oculto por defecto en V2
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const {
    navigateV2,
    prefetchOnIntent,
    isNavigating,
    topProgress,
  } = useSynchronizedNavigationV2();

  useScrollFlowV2(location.pathname);
  useRestauraScroll();

  useEffect(() => {
    marcarFinNavegacion(location.pathname);
  }, [location.pathname]);

  const secciones = useMemo(() => seccionesParaRol(role), [role]);

  // Sincroniza el atributo data-ui-version="v2" en <html> solo mientras V2 está montado
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-ui-version', 'v2');
    root.setAttribute('data-v2-font', fontPreset);
    return () => {
      root.removeAttribute('data-ui-version');
      root.removeAttribute('data-v2-font');
    };
  }, [fontPreset]);

  // Cierra el sidebar en móvil al cambiar de ruta
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      setIsSidebarOpen(false);
    }
  }, [location.pathname]);

  // Móvil (<= 960 px): el menú es un diálogo modal (F1-NAV-03).
  const [esMovil, setEsMovil] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(MQ_MOVIL).matches
      : false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(MQ_MOVIL);
    const alCambiar = () => setEsMovil(mq.matches);
    alCambiar();
    mq.addEventListener?.('change', alCambiar);
    return () => mq.removeEventListener?.('change', alCambiar);
  }, []);

  const abridorRef = useRef(null);
  const toggleSidebar = () => {
    if (!isSidebarOpen) abridorRef.current = document.activeElement;
    setIsSidebarOpen((prev) => !prev);
  };

  // Devuelve el foco a quien abrió el menú (o al botón equivalente si ese nodo se desmontó).
  const abiertoAntesRef = useRef(false);
  useEffect(() => {
    if (abiertoAntesRef.current && !isSidebarOpen && esMovil) {
      const previo = abridorRef.current;
      const destino = previo && previo.isConnected && previo !== document.body
        ? previo
        : document.querySelector('[data-abre-menu="mas"]')
          || document.querySelector('button[aria-label="Abrir menú lateral GIRA"]');
      destino?.focus({ preventScroll: true });
    }
    abiertoAntesRef.current = isSidebarOpen;
  }, [isSidebarOpen, esMovil]);

  const menuModal = isSidebarOpen && esMovil;

  const saltarAlContenido = (e) => {
    e.preventDefault();
    document.getElementById('v2-main-content')?.focus();
  };

  return (
    <div
      className="v2-shell-root"
      data-ui-version="v2"
      data-v2-font={fontPreset}
      data-sidebar-open={isSidebarOpen ? 'true' : 'false'}
    >
      <a href="#v2-main-content" className="v2-skip-link" onClick={saltarAlContenido}>
        Saltar al contenido
      </a>

      {isSidebarOpen && (
        <div
          className="v2-sidebar-backdrop"
          onClick={() => setIsSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <SidebarV2
        isOpen={isSidebarOpen}
        esMovil={esMovil}
        onClose={() => setIsSidebarOpen(false)}
        navigateV2={navigateV2}
        prefetchOnIntent={prefetchOnIntent}
      />

      <div className="v2-workspace-frame" inert={menuModal ? '' : undefined}>
        <NavbarV2
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={toggleSidebar}
          navigateV2={navigateV2}
          prefetchOnIntent={prefetchOnIntent}
          topLoadingProgress={topProgress}
          isNavigating={isNavigating}
        />

        <main className="v2-main-content v2-stage" id="v2-main-content" tabIndex={-1}>
          <Migas />
          <Suspense fallback={<V2LoadingFallback />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      <PaletaComandos secciones={secciones} onNavegar={navigateV2} />

      <TareasSegundoPlano role={role} />

      <MobileBottomNavV2
        onOpenMenu={toggleSidebar}
        isMenuOpen={isSidebarOpen}
        navigateV2={navigateV2}
        prefetchOnIntent={prefetchOnIntent}
      />
    </div>
  );
}
