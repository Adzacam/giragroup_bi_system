import client from './client';

export const getUsers = async () => {
  const response = await client.get('/api/v1/users');
  return response.data;
};

export const createUser = async (data) => {
  const response = await client.post('/api/v1/users', data);
  return response.data;
};

export const updateUser = async (id, data) => {
  const response = await client.put(`/api/v1/users/${encodeURIComponent(id)}`, data);
  return response.data;
};

export const deleteUser = async (id) => {
  const response = await client.delete(`/api/v1/users/${encodeURIComponent(id)}`);
  return response.data;
};

/** Correo completo de una cuenta (ADMIN). El servidor deja una fila en la bitácora por cada revelación (F14B-S2). */
export const revelarCorreoUsuario = async (id) => {
  const response = await client.get(`/api/v1/users/${encodeURIComponent(id)}/revelar-correo`);
  return response.data;
};

export const usersApi = {
  getUsers,
  createUser,
  updateUser,
  deleteUser,
  revelarCorreoUsuario,
};

export default usersApi;
