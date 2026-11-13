// F14B-S2: /admin/usuarios muestra el correo enmascarado con botón Ver auditado (marcado en servidor, sin DOM).
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';

const { auth, cliente } = vi.hoisted(() => ({
  auth: { value: { role: 'ADMIN', isAuthenticated: true } },
  cliente: { get: vi.fn() },
}));

vi.mock('../../../context/AuthContext', () => ({ useAuth: () => auth.value }));
vi.mock('../../../api/client', () => ({ default: cliente }));
vi.mock('../../../api/academicApi', () => ({ academicApi: { revelarEstudianteCampo: vi.fn() } }));

import CampoCensurado from '../../../components/shared/CampoCensurado';
import { revelarCorreoUsuario, usersApi } from '../../../api/usersApi';

const SRC = path.resolve(__dirname, '../../..');
const leer = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf-8');
const html = (nodo) => renderToStaticMarkup(nodo);

beforeEach(() => {
  auth.value = { role: 'ADMIN', isAuthenticated: true };
  cliente.get.mockReset();
});

describe('F14B-S2 correo de la cuenta en el listado', () => {
  it('muestra la máscara con el botón Ver correo y no un correo completo', () => {
    const out = html(<CampoCensurado id={2} campo="correo" origen="usuario" etiqueta="correo" mascara="••••@giragroup.bo" mono />);
    expect(out).toContain('••••@giragroup.bo');
    expect(out).toContain('aria-label="Ver correo con auditoría"');
    expect(out).toContain('aria-pressed="false"');
    expect(out).not.toContain('disabled');
  });

  it('un rol que no es ADMIN ve el botón deshabilitado con la razón', () => {
    auth.value = { role: 'AUDITOR_CALIDAD', isAuthenticated: true };
    const out = html(<CampoCensurado id={2} campo="correo" origen="usuario" etiqueta="correo" mascara="••••@giragroup.bo" />);
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain('Tu rol no puede ver este dato');
  });

  it('el código de estudiante usa el mismo botón con la etiqueta código', () => {
    const out = html(<CampoCensurado id={41} campo="codigo_estudiante" origen="estudiante" mascara="••••190" mono />);
    expect(out).toContain('aria-label="Ver código con auditoría"');
    expect(out).toContain('••••190');
  });
});

describe('F14B-S2 usersApi.revelarCorreoUsuario', () => {
  it('llama al endpoint auditado de revelación por id', async () => {
    cliente.get.mockResolvedValue({ data: { valor: 'x@giragroup.bo' } });
    const res = await revelarCorreoUsuario(7);
    expect(cliente.get).toHaveBeenCalledWith('/api/v1/users/7/revelar-correo');
    expect(res.valor).toBe('x@giragroup.bo');
    expect(usersApi.revelarCorreoUsuario).toBe(revelarCorreoUsuario);
  });
});

describe('F14B-S2 GestionUsuarios: el correo ya no se pinta ni se compara tal cual', () => {
  const fuente = leer('modules/admin/GestionUsuarios.jsx');

  it('usa CampoCensurado del origen usuario con el revelador de la pantalla y Ocultar todo', () => {
    expect(fuente).toContain('useRevealUsuario');
    expect(fuente).toMatch(/<CampoCensurado[\s\S]*origen="usuario"[\s\S]*revelador=\{revelador\}/);
    expect(fuente).toContain('<BotonOcultarTodo />');
  });

  it('no pinta u.email en bruto, no lo compara y no lo pone en la confirmación de borrado', () => {
    expect(fuente).not.toMatch(/>\s*\{u\.email\}\s*</);
    expect(fuente).not.toMatch(/\.email === /);
    expect(fuente).not.toMatch(/userToDelete\.email/);
  });

  it('la cuenta propia se reconoce por id o nombre de usuario', () => {
    expect(fuente).toMatch(/u\.id === currentUser\?\.id/);
    expect(fuente).toMatch(/u\.username === currentUser\.username/);
  });
});
