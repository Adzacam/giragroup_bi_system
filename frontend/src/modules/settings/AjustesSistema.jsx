import React, { useState, useEffect } from 'react';
import {
  Sun, Moon, Trash2, Bell, RefreshCw,
  ShieldCheck, HardDrive, CheckCircle2, Volume2, VolumeX, Loader2
} from 'lucide-react';
import PageHeader from '../../components/shared/PageHeader';
import { useTheme } from '../../context/ThemeContext';
import { useNotifications } from '../../context/NotificationContext';
import { dataopsApi } from '../../api/dataopsApi';
import { sileoToast, confirmar } from '../../services/sileoToast';
import useKineticScroll from '../../hooks/useKineticScroll';
import useSonidoPreferencias from '../../hooks/useSonidoPreferencias';
import { plural } from '../../utils/plural';

export default function AjustesSistema() {
  useKineticScroll();
  const {
    theme,
    toggleTheme,
    setTheme,
    canvasEnabled,
    toggleCanvas,
  } = useTheme();

  const { refreshNotifications } = useNotifications();

  const { silenciado, volumen, alternarSilencio, cambiarVolumen, probar } = useSonidoPreferencias();
  const volumenPct = Math.round(volumen * 100);

  const [cacheStatus, setCacheStatus] = useState('');
  const [storageSize, setStorageSize] = useState('0 KB');
  const [isClearing, setIsClearing] = useState(false);

  // Calculate local storage size
  const calculateStorage = () => {
    let total = 0;
    for (let x in localStorage) {
      if (localStorage.hasOwnProperty(x)) {
        total += (localStorage[x].length + x.length) * 2;
      }
    }
    setStorageSize((total / 1024).toFixed(1) + ' KB');
  };

  useEffect(() => {
    calculateStorage();
  }, []);

  const handleClearQueryCache = async () => {
    try {
      setIsClearing(true);
      // 1. Purgar en el backend todos los lotes de staging y archivos temporales
      const res = await dataopsApi.purgeStagingCache();
      const count = res?.deleted_count ?? 0;

      // 2. Limpiar sessionStorage y claves locales de DataOps y consultas
      sessionStorage.clear();
      const tempKeys = [
        'giragroup_visited',
        'gira_notifications_cache',
        'last_active_batch_id',
        'active_batch_id',
        'gira_last_login_date',
        'gira_query_cache',
      ];
      tempKeys.forEach((k) => localStorage.removeItem(k));
      Object.keys(localStorage).forEach((k) => {
        if (k.startsWith('gira_trusted_device_') || k.startsWith('dataops_')) {
          localStorage.removeItem(k);
        }
      });

      // 3. Refrescar contexto de notificaciones y recalcular almacenamiento
      if (refreshNotifications) {
        await refreshNotifications();
      }
      calculateStorage();

      const successMsg = `Caché local purgado. Se eliminaron del servidor ${count} ${plural(count, 'residuo', 'residuos')} entre archivos y lotes.`;
      setCacheStatus(successMsg);
      sileoToast.success({
        title: 'Caché y Lotes Purgados',
        description: 'Vistas limpiadas y lotes en staging reseteados a estado original.',
      });
      setTimeout(() => setCacheStatus(''), 5000);
    } catch (err) {
      console.warn('Error purgando caché:', err);
      sessionStorage.clear();
      localStorage.removeItem('last_active_batch_id');
      localStorage.removeItem('gira_notifications_cache');
      calculateStorage();
      setCacheStatus('Caché local del navegador purgado.');
      sileoToast.info({
        title: 'Caché Local Purgado',
        description: 'Se liberó el almacenamiento local del cliente.',
      });
      setTimeout(() => setCacheStatus(''), 4000);
    } finally {
      setIsClearing(false);
    }
  };

  const handleClearLoginData = () => {
    // Limpia datos residuales de inicio de sesión, fechas y dispositivos de confianza
    localStorage.removeItem('gira_notifications_cache');
    localStorage.removeItem('gira_last_login_date');
    Object.keys(localStorage).forEach((k) => {
      if (k.startsWith('gira_trusted_device_')) {
        localStorage.removeItem(k);
      }
    });
    if (refreshNotifications) {
      refreshNotifications();
    }
    calculateStorage();
    setCacheStatus('Datos de inicio de sesión, dispositivos recordados y alertas residuales eliminados.');
    sileoToast.info({
      title: 'Datos de Sesión Limpiados',
      description: 'Dispositivos de confianza y credenciales recordadas revocadas.',
    });
    setTimeout(() => setCacheStatus(''), 4000);
  };

  const handleFullReset = async () => {
    if (await confirmar({ title: 'Restablecer preferencias', description: 'Se borrarán las preferencias locales y los lotes en preparación. Tu sesión se cerrará.', confirmText: 'Restablecer' })) {
      try {
        await dataopsApi.purgeStagingCache();
      } catch (e) {}
      localStorage.clear();
      sessionStorage.clear();
      window.location.href = '/login';
    }
  };

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', paddingBottom: '60px' }}>
      <PageHeader
        category="Configuración y preferencias"
        title="Ajustes del"
        italicWord="Sistema"
        subtitle="Tema visual, sonidos, almacenamiento local y versiones de referencia de la plataforma."
      />

      {cacheStatus && (
        <div
          role="status"
          style={{
            padding: '14px 18px',
            marginBottom: '24px',
            backgroundColor: 'color-mix(in srgb, var(--v2-tab-ok) 12%, var(--v2-tab-surface))',
            border: '1px solid color-mix(in srgb, var(--v2-tab-ok) 40%, var(--v2-tab-surface))',
            color: 'var(--v2-tab-text)',
            borderRadius: 'var(--radius-inputs)',
            fontSize: '13.5px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <CheckCircle2 size={16} color="var(--v2-tab-ok)" aria-hidden="true" />
          <span>{cacheStatus}</span>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(350px, 100%), 1fr))',
          gap: '24px',
        }}
      >
        {/* ── 1. Apariencia y Tema Visual ─────────────────────── */}
        <div className="card-mist kinetic-card" style={{ padding: '28px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
            {theme === 'dark' ? <Moon size={20} color="var(--color-sienna-brown)" /> : <Sun size={20} color="var(--color-sienna-brown)" />}
            <h3 className="serif-heading" style={{ fontSize: '20px', margin: 0 }}>
              Apariencia y tema visual
            </h3>
          </div>
          <p style={{ fontSize: '13.5px', color: 'var(--color-slate-gray)', lineHeight: 1.5, marginBottom: '20px' }}>
            Elige el modo claro u oscuro para los paneles y los reportes.
          </p>

          <div style={{ display: 'flex', gap: '12px', marginBottom: '24px' }}>
            <button
              onClick={() => setTheme('light')}
              type="button"
              aria-pressed={theme === 'light'}
              className={theme === 'light' ? 'btn-pill-dark' : 'btn-pill-ghost'}
              style={{ flex: 1, justifyContent: 'center', padding: '10px 16px', fontSize: '13.5px' }}
            >
              <Sun size={15} style={{ marginRight: '6px' }} /> Modo claro
            </button>
            <button
              onClick={() => setTheme('dark')}
              type="button"
              aria-pressed={theme === 'dark'}
              className={theme === 'dark' ? 'btn-pill-dark' : 'btn-pill-ghost'}
              style={{ flex: 1, justifyContent: 'center', padding: '10px 16px', fontSize: '13.5px' }}
            >
              <Moon size={15} style={{ marginRight: '6px' }} /> Modo oscuro
            </button>
          </div>

          <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: '18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <strong style={{ fontSize: '13.5px', display: 'block' }}>Fondo animado</strong>
                <span style={{ fontSize: '12px', color: 'var(--color-slate-gray)' }}>
                  Ondulación que sigue al cursor. Estado actual: {canvasEnabled ? 'activado' : 'desactivado'}.
                </span>
              </div>
              <button
                onClick={toggleCanvas}
                type="button"
                aria-pressed={canvasEnabled}
                className={canvasEnabled ? 'btn-pill-dark' : 'btn-pill-ghost'}
                style={{ padding: '6px 14px', fontSize: '12px', whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                {canvasEnabled ? 'Desactivar fondo' : 'Activar fondo'}
              </button>
            </div>
          </div>
        </div>

        {/* ── 2. Limpieza de Caché y Almacenamiento ────────────── */}
        <div className="card-mist kinetic-card" style={{ padding: '28px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
            <HardDrive size={20} color="var(--color-ink-black)" />
            <h3 className="serif-heading" style={{ fontSize: '20px', margin: 0 }}>
              Almacenamiento y caché local
            </h3>
          </div>
          <p style={{ fontSize: '13.5px', color: 'var(--color-slate-gray)', lineHeight: 1.5, marginBottom: '18px' }}>
            Purga datos locales del cliente si experimentas lentitud o deseas forzar la recarga limpia de catálogos.
          </p>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', backgroundColor: 'var(--v2-tab-canvas)', border: '1px solid var(--v2-tab-border)', borderRadius: '12px', marginBottom: '20px' }}>
            <span style={{ fontSize: '13px', color: 'var(--v2-tab-text-muted)' }}>Espacio usado en el almacenamiento local:</span>
            <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '13px' }}>{storageSize}</strong>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <button
              onClick={handleClearQueryCache}
              type="button"
              disabled={isClearing}
              className="btn-pill-ghost"
              style={{ justifyContent: 'center', padding: '10px 16px', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px', cursor: isClearing ? 'not-allowed' : 'pointer' }}
            >
              {isClearing ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Limpiando caché y lotes…
                </>
              ) : (
                <>
                  <RefreshCw size={14} /> Limpiar caché de consultas y vistas
                </>
              )}
            </button>
            <button
              onClick={handleClearLoginData}
              type="button"
              className="btn-pill-ghost"
              style={{ justifyContent: 'center', padding: '10px 16px', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px' }}
            >
              <ShieldCheck size={14} /> Olvidar dispositivos y datos de inicio de sesión
            </button>
          </div>
        </div>

        {/* ── 3. Políticas de Alertas y Notificaciones ────────── */}
        <div className="card-mist kinetic-card" style={{ padding: '28px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
            <Bell size={20} color="var(--color-ink-black)" />
            <h3 className="serif-heading" style={{ fontSize: '20px', margin: 0 }}>
              Sonidos y avisos
            </h3>
          </div>
          <p style={{ fontSize: '13.5px', color: 'var(--color-slate-gray)', lineHeight: 1.5, marginBottom: '20px' }}>
            Controla los sonidos de la interfaz y su volumen.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                <div>
                  <strong style={{ fontSize: '13.5px', display: 'block' }}>Sonidos de la interfaz</strong>
                  <span style={{ fontSize: '12px', color: 'var(--color-slate-gray)' }}>Inicio y cierre de sesión, tareas en segundo plano y avisos nuevos</span>
                </div>
                <button
                  onClick={alternarSilencio}
                  type="button"
                  aria-pressed={!silenciado}
                  aria-label={silenciado ? 'Activar sonidos' : 'Silenciar sonidos'}
                  className={silenciado ? 'btn-pill-ghost' : 'btn-pill-dark'}
                  style={{ padding: '6px 12px', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  {silenciado ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  {silenciado ? 'Silenciado' : 'Activo'}
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '12px' }}>
                <label htmlFor="ajuste-volumen-sonido" style={{ fontSize: '13px', fontWeight: 500 }}>
                  Volumen
                </label>
                <input
                  id="ajuste-volumen-sonido"
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={volumenPct}
                  disabled={silenciado}
                  onChange={(e) => cambiarVolumen(e.target.value)}
                  aria-label="Volumen de los sonidos"
                  aria-valuetext={`${volumenPct} %`}
                  style={{ flex: 1, accentColor: 'var(--color-gira-gold)' }}
                />
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', minWidth: '44px', textAlign: 'right' }}>
                  {volumenPct} %
                </span>
                <button
                  type="button"
                  onClick={probar}
                  disabled={silenciado}
                  className="btn-pill-ghost"
                  style={{ padding: '6px 12px', fontSize: '12px' }}
                >
                  Probar
                </button>
              </div>
            </div>

          </div>
        </div>

      </div>

      {/* ── Zona de riesgo ── */}
      <section
        aria-labelledby="ajustes-zona-riesgo"
        style={{
          marginTop: '36px',
          padding: '24px 28px',
          border: '1px solid var(--v2-tab-bad)',
          borderRadius: 'var(--radius-cards)',
          backgroundColor: 'var(--v2-tab-surface)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px',
        }}
      >
        <div style={{ flex: '1 1 320px' }}>
          <h3 id="ajustes-zona-riesgo" className="serif-heading" style={{ fontSize: '18px', margin: '0 0 6px 0', color: 'var(--v2-tab-text)' }}>
            Zona de riesgo
          </h3>
          <p style={{ fontSize: '13px', color: 'var(--v2-tab-text-muted)', margin: 0, lineHeight: 1.5 }}>
            Borra todas las preferencias guardadas en este navegador (tema, sonidos y dispositivos recordados), elimina los lotes en preparación del servidor y cierra tu sesión. No se puede deshacer.
          </p>
        </div>
        <button
          onClick={handleFullReset}
          type="button"
          style={{
            background: 'transparent',
            border: '1px solid var(--v2-tab-bad)',
            color: 'var(--v2-tab-bad)',
            borderRadius: 'var(--radius-buttons)',
            padding: '10px 16px',
            fontSize: '13px',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <Trash2 size={14} aria-hidden="true" /> Restablecer todo y cerrar sesión
        </button>
      </section>

      {/* ── 5. Diagnóstico y Versión de Plataforma ────────────── */}
      <div style={{ marginTop: '36px' }}>
        <h3 className="serif-heading" style={{ fontSize: '22px', marginBottom: '16px' }}>
          Versiones de referencia de la plataforma
        </h3>
        <p style={{ fontSize: '13px', color: 'var(--v2-tab-text-muted)', margin: '-6px 0 16px 0' }}>
          Datos de diseño del proyecto, escritos en el código: no son lecturas en vivo del servidor.
        </p>
        <div
          className="floating-artifact kinetic-card"
          style={{
            padding: '28px',
            backgroundColor: 'var(--color-paper-white)',
            borderRadius: 'var(--radius-cards)',
            border: '1px solid var(--color-border)',
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '24px',
            }}
          >
            <div>
              <span style={{ fontSize: '11px', color: 'var(--v2-tab-text-muted)', fontWeight: 600 }}>
                Interfaz
              </span>
              <div style={{ fontSize: '15px', fontWeight: 600, marginTop: '4px' }}>
                React 18.3 + Vite 6
              </div>
              <div style={{ fontSize: '12px', color: 'var(--color-slate-gray)', marginTop: '2px' }}>
                Sistema de diseño Steep
              </div>
            </div>

            <div>
              <span style={{ fontSize: '11px', color: 'var(--v2-tab-text-muted)', fontWeight: 600 }}>
                Lectura automática (NLP)
              </span>
              <div style={{ fontSize: '15px', fontWeight: 600, marginTop: '4px' }}>
                BETO (BERT en español)
              </div>
              <div style={{ fontSize: '12px', color: 'var(--v2-tab-text-muted)', marginTop: '2px' }}>
                Etiquetado IOB2, ventana de 128 tokens
              </div>
            </div>

            <div>
              <span style={{ fontSize: '11px', color: 'var(--v2-tab-text-muted)', fontWeight: 600 }}>
                Almacén de datos
              </span>
              <div style={{ fontSize: '15px', fontWeight: 600, marginTop: '4px' }}>
                PostgreSQL 16 (Constelación)
              </div>
              <div style={{ fontSize: '12px', color: 'var(--color-slate-gray)', marginTop: '2px' }}>
                Mínimo privilegio por rol
              </div>
            </div>

            <div>
              <span style={{ fontSize: '11px', color: 'var(--v2-tab-text-muted)', fontWeight: 600 }}>
                Servidor de la API
              </span>
              <div style={{ fontSize: '15px', fontWeight: 600, marginTop: '4px' }}>
                FastAPI 0.136.0
              </div>
              <div style={{ fontSize: '12px', color: 'var(--v2-tab-text-muted)', marginTop: '2px' }}>
                Acceso con JWT y verificación en dos pasos
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
