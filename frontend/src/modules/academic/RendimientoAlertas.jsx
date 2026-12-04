import React from 'react';
import { EstadoVacio, Esqueleto } from '../../components/tablero';
import useRevealEstudiante from '../../hooks/useRevealEstudiante';
import { BotonOcultarTodo } from '../../components/shared/CampoCensurado';
import EncabezadoAcademico from './area/EncabezadoAcademico';
import useAlertas from './alertas/useAlertas';
import FiltrosAlertas from './alertas/FiltrosAlertas';
import TarjetasReglas from './alertas/TarjetasReglas';
import ResumenReglas from './alertas/ResumenReglas';
import MatrizInterseccion from './alertas/MatrizInterseccion';
import TopProgramas from './alertas/TopProgramas';
import TablaAlertas from './alertas/TablaAlertas';
import FichaEstudiante from './alertas/FichaEstudiante';
import { MenuExportar } from './alertas/ExportarAlertas';
import { TERMINOS_ALERTAS } from './alertas/glosarioAlertas';
import '../finance/area/area.css';
import './alertas/alertas.css';

const GLOSARIO = { titulo: 'Alertas tempranas', terminos: TERMINOS_ALERTAS };

/**
 * Alertas tempranas por reglas fijas IF/THEN (V1.1-E4). Composición de alertas/: la vista no depende de props
 * (la ruta /alertas-tempranas la monta sin ellas); `activa` solo la usa el contenedor del área para ocultarla.
 */
export default function RendimientoAlertas(props = {}) {
  // Revelación auditada de CI y nombre (F14-R1): roles ADMIN, ANALISTA_FINANCIERO y DIRECTOR_ACADEMICO.
  const revelador = useRevealEstudiante();
  const alertas = useAlertas({ activa: props.activa });
  const { datos, isLoading, isError, tieneRespuesta } = alertas;

  return (
    <div className="fa-vista al-vista" hidden={props.activa === false}>
      <EncabezadoAcademico
        pregunta="¿Qué estudiantes necesitan intervención ahora?"
        contexto="Alertas por reglas fijas sobre el rendimiento académico y la situación financiera consolidados, sin estimaciones estadísticas por estudiante."
        glosario={GLOSARIO}
        noAplicables={datos.filtros_no_aplicables}
        acciones={(
          <>
            <BotonOcultarTodo />
            <button type="button" className="tb-btn" onClick={() => alertas.recargar()} disabled={isLoading}>Evaluar reglas IF/THEN</button>
            <MenuExportar filtros={alertas.filtros} />
          </>
        )}
      />

      <FiltrosAlertas alertas={alertas} />

      {isError && !tieneRespuesta ? (
        <EstadoVacio titulo="No se pudieron cargar las alertas" motivo="El servicio de alertas tempranas no respondió." accion="Vuelva a intentarlo en unos minutos." />
      ) : isLoading && !tieneRespuesta ? (
        <Esqueleto nombre="alertas tempranas" forma="bloque" />
      ) : (
        <>
          <TarjetasReglas tarjetas={datos.tarjetas} reglaFiltro={alertas.filtros.reglaFiltro} onAlternar={alertas.alternarRegla} />
          <ResumenReglas datos={datos} />
          <div className="fa-rejilla">
            <MatrizInterseccion matriz={datos.matriz_interseccion} reglaFiltro={alertas.filtros.reglaFiltro} onAlternar={alertas.alternarRegla} />
            <TopProgramas programas={datos.top_programas} programaActivo={alertas.filtros.programa} onAlternar={alertas.alternarPrograma} />
          </div>
          <TablaAlertas alertas={alertas} revelador={revelador} />
        </>
      )}

      <FichaEstudiante
        abierto={alertas.fichaAbierta}
        onCerrar={() => alertas.setFichaAbierta(false)}
        selectedStudentId={alertas.selectedStudentId}
        ficha={alertas.fichaData}
        cargando={alertas.fichaCargando}
        revelador={revelador}
      />
    </div>
  );
}
