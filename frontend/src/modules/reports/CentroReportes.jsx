import React, { useState, useEffect, useId, useMemo } from 'react';
import {
  FileSpreadsheet, FileText, Download, Shield,
  Clock, CheckCircle2, AlertTriangle, RefreshCw,
  Building2, Layers
} from 'lucide-react';
import { TablaDensa } from '../../components/tablero';
import './CentroReportes.css';
import { sileoToast } from '../../services/sileoToast';
import { useAuth } from '../../context/AuthContext';
import { reportesApi } from '../../api/reportesApi';
import { catalogApi } from '../../api/catalogApi';
import { useParentChildTransitionV2 } from '../../v2/transitions/useParentChildTransitionV2';

const TIPOS_REPORTE = [
  {
    id: 'kpis',
    titulo: 'Cuadro de mando integral',
    subtitulo: 'Indicadores estratégicos de las 4 perspectivas según tu rol',
    icono: Layers,
    color: 'var(--v2-cat-1)',
    badge: 'Estratégico',
  },
  {
    id: 'alertas',
    titulo: 'Alertas tempranas',
    subtitulo: 'Casos estudiantiles con umbrales críticos de notas y asistencia',
    icono: AlertTriangle,
    color: 'var(--v2-cat-2)',
    badge: 'Operativo',
  },
  {
    id: 'cierre',
    titulo: 'Cierre de gestión y rendimiento',
    subtitulo: 'Matrícula consolidada, recaudación y ticket promedio por programa',
    icono: Building2,
    color: 'var(--v2-cat-3)',
    badge: 'Consolidado',
  },
];

const FORMATOS = [
  {
    id: 'xlsx',
    nombre: 'Microsoft Excel (.xlsx)',
    descripcion: 'Libro de cálculo estructurado con estilos y cabeceras oficiales',
    icono: FileSpreadsheet,
    color: 'var(--v2-cat-3)',
  },
  {
    id: 'pdf',
    nombre: 'Documento PDF (.pdf)',
    descripcion: 'Reporte ejecutivo formal para impresión y presentación directiva',
    icono: FileText,
    color: 'var(--v2-cat-4)',
  },
];

// Gestiones desde la primera con datos (2023) hasta la actual
const PRIMERA_GESTION = 2023;
const GESTIONES = ['Todas', ...Array.from(
  { length: new Date().getFullYear() - PRIMERA_GESTION + 1 },
  (_, i) => String(new Date().getFullYear() - i)
)];

const NOMBRE_TIPO = {
  kpis: 'Cuadro de mando integral',
  alertas: 'Alertas tempranas',
  cierre: 'Cierre de gestión y rendimiento',
};
const COLOR_TIPO = { kpis: 'var(--v2-cat-1)', alertas: 'var(--v2-cat-2)', cierre: 'var(--v2-cat-3)' };
const COLOR_FORMATO = { xlsx: 'var(--v2-cat-3)', pdf: 'var(--v2-cat-4)' };

const ROL_LEGIBLE = {
  ADMIN: 'Administrador',
  DIRECTOR_ACADEMICO: 'Director académico',
  ANALISTA_FINANCIERO: 'Analista financiero',
  ANALISTA_MARKETING: 'Analista de marketing',
  AUDITOR_CALIDAD: 'Auditor de calidad',
};

export default function CentroReportes() {
  const { user, role } = useAuth();
  const { triggerParentChild } = useParentChildTransitionV2();
  const [tipoSeleccionado, setTipoSeleccionado] = useState('kpis');
  const [formatoSeleccionado, setFormatoSeleccionado] = useState('xlsx');
  const [gestion, setGestion] = useState('Todas');
  const [programa, setPrograma] = useState('Todos');
  const [loadingExport, setLoadingExport] = useState(false);
  const [loadingHistorial, setLoadingHistorial] = useState(false);
  const [historial, setHistorial] = useState([]);
  const uid = useId();
  const [programas, setProgramas] = useState(['Todos']);

  // Programas del Catálogo Maestro institucional (sin lista local de relleno)
  useEffect(() => {
    catalogApi.getInstitutionalSummary().then((res) => {
      const nombres = (res?.programas || []).map((p) => p.nombre).filter(Boolean);
      setProgramas(['Todos', ...Array.from(new Set(nombres))]);
    });
  }, []);

  // Cargar historial de auditoría
  const cargarHistorial = async () => {
    try {
      setLoadingHistorial(true);
      const data = await reportesApi.getHistorial(15);
      if (data && Array.isArray(data.historial)) {
        setHistorial(data.historial);
      }
    } catch (err) {
      console.warn('No se pudo cargar el historial de exportaciones:', err.message);
    } finally {
      setLoadingHistorial(false);
    }
  };

  useEffect(() => {
    cargarHistorial();
  }, []);

  // Manejo de exportación
  const handleDescargar = async () => {
    try {
      setLoadingExport(true);
      sileoToast.info({
        title: 'Generando reporte',
        description: `Preparando «${NOMBRE_TIPO[tipoSeleccionado] || tipoSeleccionado}» en formato ${formatoSeleccionado}…`,
      });

      const res = await reportesApi.exportarReporte({
        tipo: tipoSeleccionado,
        formato: formatoSeleccionado,
        gestion: gestion === 'Todas' ? '' : gestion,
        programa: programa === 'Todos' ? '' : programa,
      });

      sileoToast.success({
        title: 'Descarga completada',
        description: `Se descargó exitosamente: ${res.filename}`,
      });

      // Refrescar historial tras exportación exitosa
      cargarHistorial();
    } catch (err) {
      console.error('Error al exportar reporte:', err);
      sileoToast.error({
        title: 'No se pudo exportar',
        description: err.response?.data?.detail || 'No se pudo generar el reporte solicitado.',
      });
    } finally {
      setLoadingExport(false);
    }
  };

  // Descripción de política PoLP por rol
  const getDescripcionPoLP = () => {
    switch (role) {
      case 'DIRECTOR_ACADEMICO':
        return {
          titulo: 'Alcance académico y pedagógico',
          descripcion: 'Tiene acceso a notas, promedios, alertas de riesgo y matrícula. Por seguridad, los montos financieros se exportan ocultos como [RESTRINGIDO].',
          badgeColor: 'var(--v2-cat-6)',
        };
      case 'ANALISTA_FINANCIERO':
        return {
          titulo: 'Alcance financiero y de cartera',
          descripcion: 'Tiene acceso irrestricto a cobranzas, recaudaciones, mora de cartera y tickets promedio en bolivianos (Bs). Los datos no financieros se limitan a agregaciones de soporte.',
          badgeColor: 'var(--v2-cat-3)',
        };
      case 'AUDITOR_CALIDAD':
        return {
          titulo: 'Alcance de calidad de datos y auditoría',
          descripcion: 'Tiene acceso a las métricas del procesamiento de datos, la confianza de la lectura automática, los registros enviados a revisión humana y la auditoría.',
          badgeColor: 'var(--v2-cat-4)',
        };
      case 'ANALISTA_MARKETING':
        return {
          titulo: 'Alcance de demanda y mercado',
          descripcion: 'Tiene acceso a tasas de conversión, cohortes de captación, retención neta y demanda curricular por programa.',
          badgeColor: 'var(--v2-cat-5)',
        };
      case 'ADMIN':
      default:
        return {
          titulo: 'Alcance administrativo global',
          descripcion: 'Tiene acceso irrestricto a todas las perspectivas del CMI, alertas institucionales y cifras financieras completas sin censura.',
          badgeColor: 'var(--v2-cat-2)',
        };
    }
  };

  const polpInfo = getDescripcionPoLP();

  const columnasHistorial = useMemo(() => [
    { id: 'fecha', titulo: 'Fecha y hora', valor: (f) => (f.fecha ? new Date(f.fecha).toLocaleString() : 'Sin fecha') },
    { id: 'tipo', titulo: 'Reporte', valor: (f) => NOMBRE_TIPO[f.tipo] || f.tipo },
    {
      id: 'formato', titulo: 'Formato', valor: (f) => f.formato,
      render: (f) => (
        <span className="rep-pildora" style={{ '--rep-acento': COLOR_FORMATO[f.formato] || 'var(--v2-cat-6)' }}>
          {f.formato}
        </span>
      ),
    },
  ], []);

  return (
    <div className="fade-in" style={{ padding: '24px', maxWidth: '1400px', margin: '0 auto' }}>
      {/* ─── Encabezado Institucional ─── */}
      <div style={{ marginBottom: '28px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span className="rep-pildora" style={{ '--rep-acento': 'var(--v2-cat-2)' }}>
                Gobernanza y exportación
              </span>
              <span className="rep-pildora" style={{ '--rep-acento': 'var(--v2-cat-6)' }}>
                Rol: {ROL_LEGIBLE[role] || 'Invitado'}
              </span>
            </div>
            <h1 style={{ fontSize: '24px', fontWeight: 700, color: 'var(--v2-tab-text)', margin: '8px 0 4px 0' }}>
              Centro de reportes y exportación institucional
            </h1>
            <p style={{ fontSize: '14px', color: 'var(--v2-tab-text-muted)', margin: 0 }}>
              Generación y descarga de informes ejecutivos oficiales en XLSX y PDF con trazabilidad y auditoría.
            </p>
          </div>

          <button
            type="button"
            onClick={cargarHistorial}
            disabled={loadingHistorial}
            aria-busy={loadingHistorial}
            className={`btn btn-secondary ${loadingHistorial ? 'is-loading' : ''}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '9px 18px',
              fontSize: '13px',
              cursor: loadingHistorial ? 'wait' : 'pointer',
            }}
          >
            <RefreshCw size={15} className={loadingHistorial ? 'animate-spin' : ''} />
            <span>{loadingHistorial ? 'Actualizando historial…' : 'Actualizar historial'}</span>
          </button>
        </div>
      </div>

      {/* ─── Card Informativa de Política PoLP ─── */}
      <div
        style={{
          backgroundColor: 'var(--color-card-bg)',
          border: '1px solid var(--color-border)',
          borderRadius: '12px',
          padding: '18px 20px',
          marginBottom: '28px',
          display: 'flex',
          alignItems: 'flex-start',
          gap: '14px',
          boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
        }}
      >
        <div
          style={{
            padding: '10px',
            borderRadius: '10px',
            backgroundColor: `color-mix(in srgb, ${polpInfo.badgeColor} 14%, var(--v2-tab-surface))`,
            color: polpInfo.badgeColor,
            flexShrink: 0,
          }}
        >
          <Shield size={22} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
            <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--v2-tab-text)' }}>
              {polpInfo.titulo}
            </span>
            <span
              className="rep-pildora"
              style={{ '--rep-acento': polpInfo.badgeColor, fontSize: '11.5px', padding: '2px 8px' }}
            >
              Acceso por rol
            </span>
          </div>
          <p style={{ fontSize: '13px', color: 'var(--v2-tab-text-muted)', margin: 0, lineHeight: 1.5 }}>
            {polpInfo.descripcion} Cada exportación queda registrada en la bitácora de auditoría.
          </p>
        </div>
      </div>

      {/* ─── Panel Principal de Configuración de Reporte ─── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '24px',
          marginBottom: '32px',
        }}
      >
        {/* Selector de Tipo de Reporte */}
        <div
          style={{
            backgroundColor: 'var(--color-card-bg)',
            border: '1px solid var(--color-border)',
            borderRadius: '12px',
            padding: '20px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
          }}
        >
          <fieldset className="rep-opciones">
            <legend style={{ fontSize: '15px', fontWeight: 700, color: 'var(--v2-tab-text)' }}>1. Tipo de reporte</legend>
            {TIPOS_REPORTE.map((tipo) => {
              const Icon = tipo.icono;
              return (
                <label key={tipo.id} className="rep-opcion" style={{ '--rep-acento': tipo.color }}>
                  <input
                    type="radio"
                    name={`${uid}-tipo`}
                    value={tipo.id}
                    checked={tipoSeleccionado === tipo.id}
                    onChange={(e) => triggerParentChild(e.currentTarget.closest('label'), () => setTipoSeleccionado(tipo.id))}
                  />
                  <span className="rep-opcion__marca"><Icon size={20} aria-hidden="true" /></span>
                  <span style={{ flex: 1 }}>
                    <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span className="rep-opcion__titulo">{tipo.titulo}</span>
                      <span className="rep-opcion__sello">{tipo.badge}</span>
                    </span>
                    <span className="rep-opcion__sub" style={{ display: 'block' }}>{tipo.subtitulo}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        </div>

        {/* Selector de Formato & Filtros */}
        <div
          className="v2-parent-child-panel"
          style={{
            backgroundColor: 'var(--color-card-bg)',
            border: '1px solid var(--color-border)',
            borderRadius: '12px',
            padding: '20px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <fieldset className="rep-opciones rep-opciones--dos" style={{ marginBottom: 20 }}>
              <legend style={{ fontSize: '15px', fontWeight: 700, color: 'var(--v2-tab-text)', gridColumn: '1 / -1' }}>2. Formato de salida</legend>
              {FORMATOS.map((fmt) => {
                const Icon = fmt.icono;
                return (
                  <label key={fmt.id} className="rep-opcion rep-opcion--centrada" style={{ '--rep-acento': fmt.color }}>
                    <input
                      type="radio"
                      name={`${uid}-formato`}
                      value={fmt.id}
                      checked={formatoSeleccionado === fmt.id}
                      onChange={() => setFormatoSeleccionado(fmt.id)}
                    />
                    <Icon size={24} style={{ color: fmt.color }} aria-hidden="true" />
                    <span className="rep-opcion__titulo">{fmt.nombre}</span>
                  </label>
                );
              })}
            </fieldset>

            <h2 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--v2-tab-text)', marginBottom: '14px' }}>
              3. Filtros opcionales
            </h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', marginBottom: '20px' }}>
              <div className="rep-campo">
                <label htmlFor={`${uid}-gestion`}>Gestión o periodo</label>
                <select id={`${uid}-gestion`} value={gestion} onChange={(e) => setGestion(e.target.value)}>
                  {GESTIONES.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>

              <div className="rep-campo">
                <label htmlFor={`${uid}-programa`}>Programa académico</label>
                <input
                  id={`${uid}-programa`}
                  type="text"
                  list={`${uid}-programas`}
                  value={programa === 'Todos' ? '' : programa}
                  onChange={(e) => setPrograma(e.target.value.trim() === '' ? 'Todos' : e.target.value)}
                  placeholder="Todos · escribe para buscar"
                />
                <datalist id={`${uid}-programas`}>
                  {programas.filter((p) => p !== 'Todos').map((p, i) => (
                    <option key={`${p}-${i}`} value={p} />
                  ))}
                </datalist>
              </div>
            </div>
          </div>

          {/* Botón Primario de Descarga */}
          <p className="rep-alcance" aria-live="polite">
            Se descargará: <strong>{NOMBRE_TIPO[tipoSeleccionado]}</strong> · {formatoSeleccionado} · {gestion === 'Todas' ? 'todas las gestiones' : `gestión ${gestion}`} · {programa === 'Todos' ? 'todos los programas' : programa}
          </p>
          <button type="button" className="rep-descargar" onClick={handleDescargar} disabled={loadingExport} aria-busy={loadingExport}>
            <Download size={18} className={loadingExport ? 'animate-bounce' : ''} aria-hidden="true" />
            {loadingExport ? 'Generando reporte…' : `Descargar reporte (${formatoSeleccionado})`}
          </button>
        </div>
      </div>

      {/* ─── Tabla de Historial y Auditoría de Exportaciones (HU-12) ─── */}
      <div
        className="rep-bitacora"
        style={{
          backgroundColor: 'var(--color-card-bg)',
          border: '1px solid var(--color-border)',
          borderRadius: '12px',
          padding: '20px',
          boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <div>
            <h2 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--v2-tab-text)', margin: 0 }}>
              Bitácora de exportaciones recientes
            </h2>
            <p style={{ fontSize: '12.5px', color: 'var(--v2-tab-text-muted)', margin: '4px 0 0 0' }}>
              Cada exportación: quién la generó, cuándo y con qué alcance. Abre la fila para ver usuario, rol, filas y latencia.
            </p>
          </div>
          <span
            style={{
              fontSize: '12px',
              fontFamily: 'var(--font-mono)',
              fontWeight: 600,
              color: 'var(--v2-tab-text-muted)',
            }}
          >
            {historial.length} {historial.length === 1 ? 'evento registrado' : 'eventos registrados'}
          </span>
        </div>

        {historial.length === 0 ? (
          <div
            style={{
              textAlign: 'center',
              padding: '40px 20px',
              color: 'var(--v2-tab-text-muted)',
              fontSize: '13px',
            }}
          >
            <Clock size={32} style={{ margin: '0 auto 10px auto', opacity: 0.5 }} />
            <div>No hay exportaciones registradas recientemente para tu cuenta.</div>
            <div style={{ fontSize: '12px', marginTop: '4px' }}>
              Genera una nueva descarga arriba para registrar el primer evento de auditoría.
            </div>
          </div>
        ) : (
          <TablaDensa
            nombre="bitácora de exportaciones"
            columnas={columnasHistorial}
            filas={historial}
            idFila={(f, i) => f.id ?? i}
            tamPagina={10}
            nombreArchivo="bitacora-exportaciones"
            expandible={(f) => (
              <dl className="rep-detalle">
                <div><dt>Usuario</dt><dd>{f.usuario}</dd></div>
                <div><dt>Rol</dt><dd>{ROL_LEGIBLE[f.rol] || f.rol}</dd></div>
                <div><dt>Filas exportadas</dt><dd>{f.filas}</dd></div>
                <div><dt>Latencia</dt><dd>{f.tiempo_ms} ms</dd></div>
                <div><dt>Estado</dt><dd style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><CheckCircle2 size={13} color="var(--v2-tab-ok)" aria-hidden="true" /> Exitoso</dd></div>
              </dl>
            )}
          />
        )}
      </div>
    </div>
  );
}
