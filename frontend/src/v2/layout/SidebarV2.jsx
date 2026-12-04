import React, { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import {
  ChevronDown, ChevronRight, LogOut
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import GiraAnimatedLogoButton from '../components/GiraAnimatedLogoButton';
import { quitarPrefijoV2 } from '../utils/v2Routes';
import {
  ROLE_MENUS, ADMIN_OPERATIVE_CLUSTERS, AJUSTES_CLUSTER,
  ITEM_DASHBOARD, ITEM_REPORTES, ITEM_AJUSTES,
} from '../navigation/rutasMenu';

const SELECTOR_ENFOCABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isRouteActive(itemPath, v1Pathname) {
  if (v1Pathname === itemPath || v1Pathname.startsWith(`${itemPath}/`)) return true;
  if (itemPath === '/dataops/beto' && /^\/dataops\/(?:texto|lote\/[^/]+\/(?:beto|texto))/.test(v1Pathname)) return true;
  if (itemPath === '/dataops/revision' && /^\/dataops\/lote\/[^/]+\/revision/.test(v1Pathname)) return true;
  return false;
}

export default function SidebarV2({
  isOpen = false,
  esMovil = false,
  onClose,
  navigateV2,
  prefetchOnIntent,
}) {
  const { role, logout } = useAuth();
  const location = useLocation();
  const v1Pathname = quitarPrefijoV2(location.pathname);

  const [expanded, setExpanded] = useState(() => {
    const init = { ajustes: false };
    ADMIN_OPERATIVE_CLUSTERS.forEach((c) => {
      init[c.id] = c.defaultOpen;
    });
    return init;
  });

  useEffect(() => {
    ADMIN_OPERATIVE_CLUSTERS.forEach((cluster) => {
      if (cluster.items.some((i) => isRouteActive(i.path, v1Pathname))) {
        setExpanded((prev) => (prev[cluster.id] ? prev : { ...prev, [cluster.id]: true }));
      }
    });
    if (AJUSTES_CLUSTER.items.some((i) => isRouteActive(i.path, v1Pathname))) {
      setExpanded((prev) => (prev.ajustes ? prev : { ...prev, ajustes: true }));
    }
  }, [v1Pathname]);

  // En móvil el menú es un diálogo modal: foco inicial, Escape y foco atrapado (F1-NAV-03).
  const asideRef = useRef(null);
  const modal = Boolean(isOpen && esMovil);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || !esMovil) return;
    const aside = asideRef.current;
    const primero = aside?.querySelector('.v2-sidebar-scroll a[href]')
      || aside?.querySelector(SELECTOR_ENFOCABLE);
    primero?.focus({ preventScroll: true });
  }, [isOpen, esMovil]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const aside = asideRef.current;
    const enfocables = () => [...(aside?.querySelectorAll(SELECTOR_ENFOCABLE) || [])];
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (esMovil || aside?.contains(document.activeElement)) {
          e.preventDefault();
          onCloseRef.current?.();
        }
        return;
      }
      if (e.key !== 'Tab' || !esMovil) return;
      const lista = enfocables();
      if (lista.length === 0) return;
      const primero = lista[0];
      const ultimo = lista[lista.length - 1];
      const dentro = aside?.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === primero || !dentro)) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && (document.activeElement === ultimo || !dentro)) {
        e.preventDefault();
        primero.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, esMovil]);

  const handleNav = (path) => {
    navigateV2(quitarPrefijoV2(path));
    if (typeof window !== 'undefined' && window.innerWidth <= 960 && onClose) {
      onClose();
    }
  };

  const renderLink = (item) => {
    const Icon = item.icon;
    const active = isRouteActive(item.path, v1Pathname);
    return (
      <a
        key={item.path}
        href={quitarPrefijoV2(item.path)}
        onClick={(e) => {
          e.preventDefault();
          handleNav(item.path);
        }}
        onMouseEnter={() => prefetchOnIntent?.(quitarPrefijoV2(item.path))}
        onFocus={() => prefetchOnIntent?.(quitarPrefijoV2(item.path))}
        className={`v2-sidebar-link ${active ? 'is-active' : ''}`}
      >
        <Icon size={15} style={{ flexShrink: 0 }} />
        <span>{item.label}</span>
      </a>
    );
  };

  return (
    <aside
      ref={asideRef}
      className={`v2-sidebar ${isOpen ? 'is-open' : ''}`}
      aria-label="Menú principal"
      role={modal ? 'dialog' : undefined}
      aria-modal={modal ? 'true' : undefined}
      aria-hidden={!isOpen}
      inert={!isOpen ? '' : undefined}
    >
      <div className="v2-sidebar-header">
        <div className="v2-sidebar-brand">
          <GiraAnimatedLogoButton
            isOpen={isOpen}
            onClick={onClose}
            ariaLabel="Ocultar menú lateral"
            title="Ocultar menú lateral"
          />
          <div onClick={() => handleNav('/dashboard')} style={{ minWidth: 0 }}>
            <div className="v2-sidebar-brand-title">
              GIRA <span className="v2-sidebar-brand-gold">Group</span>
            </div>
            <div className="v2-sidebar-brand-sub">BI &amp; Intelligence System</div>
          </div>
        </div>
      </div>

      <div className="v2-sidebar-scroll">
        {renderLink(ITEM_DASHBOARD)}
        {renderLink(ITEM_REPORTES)}

        {role === 'ADMIN'
          ? ADMIN_OPERATIVE_CLUSTERS.map((cluster) => {
              const groupOpen = Boolean(expanded[cluster.id]);
              return (
                <div key={cluster.id}>
                  <button
                    type="button"
                    className="v2-sidebar-group-btn"
                    onClick={() => setExpanded((prev) => ({ ...prev, [cluster.id]: !prev[cluster.id] }))}
                  >
                    <span>{cluster.label}</span>
                    {groupOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </button>
                  {groupOpen && cluster.items.map(renderLink)}
                </div>
              );
            })
          : (ROLE_MENUS[role] || []).map(renderLink)}
      </div>

      <div className="v2-sidebar-footer">
        {role === 'ADMIN' ? (
          <div>
            <button
              type="button"
              className="v2-sidebar-group-btn"
              onClick={() => setExpanded((prev) => ({ ...prev, ajustes: !prev.ajustes }))}
            >
              <span>{AJUSTES_CLUSTER.label}</span>
              {expanded.ajustes ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            {expanded.ajustes && AJUSTES_CLUSTER.items.map(renderLink)}
          </div>
        ) : (
          renderLink(ITEM_AJUSTES)
        )}

        <button
          type="button"
          onClick={logout}
          className="v2-sidebar-link"
          style={{ width: '100%', background: 'transparent', cursor: 'pointer' }}
        >
          <LogOut size={15} style={{ flexShrink: 0 }} />
          <span>Cerrar sesión</span>
        </button>

        <div className="v2-db-status-pill" aria-label="Estado de base de datos">
          <span className="v2-db-status-dot" aria-hidden="true" />
          <span>Base de datos: Conectada</span>
        </div>
      </div>
    </aside>
  );
}
