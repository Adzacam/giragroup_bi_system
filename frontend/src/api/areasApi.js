import client from './client';

// V1.1-D: endpoints de áreas (B4 financiera, B6 facetas). Los parámetros vacíos no se envían.
const limpiar = (p = {}) =>
  Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== ''));

const get = (ruta, params) => client.get(ruta, { params: limpiar(params) }).then((r) => r.data);

const areasApi = {
  financiera: {
    resumen: (p) => get('/api/v1/areas/financiera/resumen', p),
    cobranza: (p) => get('/api/v1/areas/financiera/cobranza', p),
    cartera: (p) => get('/api/v1/areas/financiera/cartera', p),
    rentabilidad: (p) => get('/api/v1/areas/financiera/rentabilidad', p),
    techos: (p) => get('/api/v1/areas/financiera/techos', p),
  },
  // V1.1-E: área académica (B5). Agregados sin PII; nombres de docente solo para DIRECTOR_ACADEMICO y ADMIN.
  academica: {
    inscritos: (p) => get('/api/v1/areas/academica/inscritos', p),
    perfil: (p) => get('/api/v1/areas/academica/perfil', p),
    docentes: (p) => get('/api/v1/areas/academica/docentes', p),
    comentarios: (p) => get('/api/v1/areas/academica/docentes/comentarios', p),
    programas: (p) => get('/api/v1/areas/academica/programas', p),
  },
  facetas: (ambito) => get('/api/v1/areas/facetas', { ambito }),
};

export { limpiar };
export default areasApi;
