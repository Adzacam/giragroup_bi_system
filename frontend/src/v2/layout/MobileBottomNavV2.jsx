import React from 'react';
import { useLocation } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { quitarPrefijoV2 } from '../utils/v2Routes';
import { itemsBarraMovil } from '../navigation/rutasMenu';

/**
 * Barra inferior móvil: 4 rutas del rol (derivadas de rutasMenu.js) y «Más», que abre el
 * menú completo. Enlaces reales (<a href>) para poder abrirlos en otra pestaña.
 */
export default function MobileBottomNavV2({
  isMenuOpen = false,
  onOpenMenu,
  navigateV2,
  prefetchOnIntent,
}) {
  const { role } = useAuth();
  const location = useLocation();

  const navItems = itemsBarraMovil(role);
  const pathActual = quitarPrefijoV2(location.pathname);
  const activeIdx = navItems.findIndex(
    (item) => pathActual === item.path || pathActual.startsWith(`${item.path}/`)
  );

  return (
    <div className="v2-mobile-bottom-wrap">
      <nav className="v2-mobile-pill" aria-label="Principal móvil">
        {navItems.map((item, idx) => {
          const Icon = item.icon;
          const isActive = !isMenuOpen && idx === activeIdx;
          return (
            <a
              key={item.path}
              href={quitarPrefijoV2(item.path)}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
                e.preventDefault();
                const direction =
                  activeIdx !== -1 && idx !== activeIdx
                    ? idx > activeIdx
                      ? 'sibling-forward'
                      : 'sibling-backward'
                    : null;
                navigateV2(item.path, { direction });
              }}
              onMouseEnter={() => prefetchOnIntent?.(item.path)}
              onFocus={() => prefetchOnIntent?.(item.path)}
              className={`v2-mobile-pill-item ${isActive ? 'is-active' : ''}`}
              aria-current={isActive ? 'page' : undefined}
              title={item.nombre}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{item.label}</span>
            </a>
          );
        })}
        <button
          type="button"
          data-abre-menu="mas"
          onClick={onOpenMenu}
          className={`v2-mobile-pill-item ${isMenuOpen ? 'is-active' : ''}`}
          aria-haspopup="dialog"
          aria-expanded={isMenuOpen}
          title="Abrir el menú completo"
        >
          <Menu size={18} aria-hidden="true" />
          <span>Más</span>
        </button>
      </nav>
    </div>
  );
}
