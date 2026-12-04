import { useEffect, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { FILAS_POR_PAGINA } from '../../../hooks/usePaginacion';
import { academicApi } from '../../../api/academicApi';
import { ALERTAS_VACIAS, TODOS, armarParams } from './reglas';

/**
 * Consultas y estado de la vista de alertas tempranas. La consulta usa los mismos parámetros que la vista original
 * (`getAlertasTempranas` con regla_filtro y paginación del servidor) y la ficha cruzada se pide aparte.
 */
export default function useAlertas({ activa = true } = {}) {
  const [periodo, setPeriodo] = useState(TODOS);
  const [programa, setPrograma] = useState(TODOS);
  const [modulo, setModulo] = useState(TODOS);
  const [docente, setDocente] = useState(TODOS);
  const [reglaFiltro, setReglaFiltro] = useState(TODOS);
  const [busqueda, setBusqueda] = useState('');
  const [busquedaFinal, setBusquedaFinal] = useState('');
  const [pagina, setPagina] = useState(1);
  const [selectedStudentId, setSelectedStudentId] = useState(null);
  const [fichaAbierta, setFichaAbierta] = useState(false);

  // Debounce de la búsqueda nominal (350 ms).
  useEffect(() => {
    const t = setTimeout(() => setBusquedaFinal(busqueda.trim()), 350);
    return () => clearTimeout(t);
  }, [busqueda]);

  useEffect(() => { setPagina(1); }, [periodo, programa, modulo, docente, reglaFiltro, busquedaFinal]);

  const filtros = { periodo, programa, modulo, docente, reglaFiltro, busqueda: busquedaFinal };

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['alertasTempranas', periodo, programa, modulo, docente, reglaFiltro, busquedaFinal, pagina],
    queryFn: async () => {
      const res = await academicApi.getAlertasTempranas(
        armarParams(filtros, { limit: FILAS_POR_PAGINA, offset: (pagina - 1) * FILAS_POR_PAGINA }),
      );
      if (res && res.status === 'success') return res;
      throw new Error('Respuesta no válida del motor de alertas');
    },
    enabled: activa !== false,
    staleTime: 60_000,
    gcTime: 300_000,
    placeholderData: keepPreviousData,
  });
  const datos = data || ALERTAS_VACIAS;
  const estudiantes = datos.estudiantes || [];

  // Primer alumno seleccionado por defecto, sin volver a pedir la tabla.
  useEffect(() => {
    if (!selectedStudentId && estudiantes.length > 0) setSelectedStudentId(estudiantes[0].id_estudiante);
  }, [estudiantes, selectedStudentId]);

  const { data: fichaData = null, isLoading: fichaCargando } = useQuery({
    queryKey: ['fichaCruzadaEstudiante', selectedStudentId],
    queryFn: () => academicApi.getFichaCruzadaEstudiante(selectedStudentId),
    enabled: Boolean(selectedStudentId && fichaAbierta),
    staleTime: 120_000,
  });

  const total = datos.total_estudiantes_filtrados || 0;
  const hayFiltros = periodo !== TODOS || programa !== TODOS || modulo !== TODOS || docente !== TODOS
    || reglaFiltro !== TODOS || busqueda.trim() !== '';

  return {
    datos, estudiantes, isLoading, isError, recargar: refetch, tieneRespuesta: Boolean(data),
    filtros, busquedaEscrita: busqueda, hayFiltros,
    setPeriodo, setPrograma, setModulo, setDocente, setBusqueda, setPagina,
    pagina, total, totalPaginas: Math.max(1, Math.ceil(total / FILAS_POR_PAGINA)),
    alternarRegla: (codigo) => setReglaFiltro((prev) => (prev === codigo ? TODOS : codigo)),
    alternarPrograma: (nombre) => setPrograma((prev) => (prev === nombre ? TODOS : nombre)),
    restablecer: () => {
      setPeriodo(TODOS); setPrograma(TODOS); setModulo(TODOS); setDocente(TODOS); setReglaFiltro(TODOS); setBusqueda('');
    },
    selectedStudentId, setSelectedStudentId, fichaAbierta, setFichaAbierta, fichaData, fichaCargando,
    abrirFicha: (id) => {
      const objetivo = id || selectedStudentId || estudiantes[0]?.id_estudiante;
      if (!objetivo) return;
      setSelectedStudentId(objetivo);
      setFichaAbierta(true);
    },
  };
}
