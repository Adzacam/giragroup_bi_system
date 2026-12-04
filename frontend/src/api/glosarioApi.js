import client from './client';

// V1.1-B3: glosario servido por el backend (sin `seccion` devuelve {secciones:[...]})
const glosarioApi = {
  obtener: (seccion) =>
    client.get('/api/v1/glosario', { params: seccion ? { seccion } : {} }).then((r) => r.data),
};

export default glosarioApi;
