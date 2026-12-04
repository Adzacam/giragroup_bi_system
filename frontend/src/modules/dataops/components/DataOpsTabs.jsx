import React from 'react';
import Button from '../../../components/shared/Button';

/**
 * Componente de navegación por pestañas de alta fidelidad para el módulo DataOps.
 * Compatible con modo claro y oscuro, con soporte para badges y animaciones sutiles.
 * 
 * @param {Array<{ id: string, label: string, icon: React.ComponentType, count?: number, badgeColor?: string }>} tabs
 * @param {string} activeTab
 * @param {Function} onChangeTab
 */
export default function DataOpsTabs({ tabs = [], activeTab, onChangeTab, disabled = false }) {
  return (
    <div
      role="group"
      aria-label="Secciones"
      className="v2-pill-segment"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '8px',
        padding: '6px',
        borderRadius: '9999px',
        backgroundColor: 'var(--color-mist-gray)',
        border: '1px solid var(--color-border)',
        marginBottom: '24px',
        width: 'fit-content',
        maxWidth: '100%',
        transition: 'all 0.2s ease',
      }}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeTab;
        const IconComponent = tab.icon;

        return (
          <Button variant="ghost" disabled={disabled}
            key={tab.id}
            aria-pressed={isActive}
            className={`v2-pill-segment-btn ${isActive ? 'is-active' : ''}`}
            onClick={(e) => onChangeTab(tab.id, e.currentTarget)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '9px 18px',
              borderRadius: '9999px',
              fontSize: '13px',
              fontWeight: isActive ? 600 : 500,
              fontFamily: 'var(--font-sohne, inherit)',
              cursor: 'pointer',
              border: 'none',
              transition: 'all 0.18s cubic-bezier(0.16, 1, 0.3, 1)',
              backgroundColor: isActive
                ? 'var(--color-paper-white)'
                : 'transparent',
              color: isActive
                ? 'var(--color-ink-black)'
                : 'var(--color-slate-gray)',
              boxShadow: isActive
                ? '0 2px 8px rgba(0, 0, 0, 0.08)'
                : 'none',
            }}
          >
            {IconComponent && (
              <IconComponent
                size={16}
                style={{
                  color: isActive
                    ? 'var(--color-gira-gold)'
                    : 'inherit',
                  transition: 'color 0.18s ease',
                }}
              />
            )}
            <span>{tab.label}</span>

            {typeof tab.count === 'number' && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: '20px',
                  height: '20px',
                  padding: '0 6px',
                  borderRadius: '9999px',
                  fontSize: '12px',
                  fontWeight: 600,
                  fontFamily: 'var(--font-mono, monospace)',
                  backgroundColor:
                    tab.badgeColor ||
                    (isActive
                      ? 'var(--color-ink-black)'
                      : 'var(--color-paper-white)'),
                  color: tab.badgeColor
                    ? 'var(--color-pure-white)'
                    : isActive
                      ? 'var(--color-paper-white)'
                      : 'var(--color-ink-black)',
                  border:
                    tab.badgeColor || isActive
                      ? '1px solid transparent'
                      : '1px solid var(--color-border)',
                }}
              >
                {tab.count}
              </span>
            )}
          </Button>
        );
      })}
    </div>
  );
}
