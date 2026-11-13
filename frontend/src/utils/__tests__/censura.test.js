// F14-R1: reglas puras de censura y permisos.
import { describe, it, expect } from 'vitest';
import {
  ROLES_REVELAR, puedeRevelar, rolDeSesion, revelarCiEnTexto, tieneMascaraCi, lineaTieneCorreo, RAZON_SIN_PERMISO,
} from '../censura';

describe('permiso de revelar por rol, igual que los endpoints auditados', () => {
  it('registro: ADMIN y AUDITOR_CALIDAD', () => {
    expect(ROLES_REVELAR.registro).toEqual(['ADMIN', 'AUDITOR_CALIDAD']);
    expect(puedeRevelar('registro', 'ADMIN')).toBe(true);
    expect(puedeRevelar('registro', 'AUDITOR_CALIDAD')).toBe(true);
    expect(puedeRevelar('registro', 'ANALISTA_FINANCIERO')).toBe(false);
    expect(puedeRevelar('registro', 'DIRECTOR_ACADEMICO')).toBe(false);
    expect(puedeRevelar('registro', 'ANALISTA_MARKETING')).toBe(false);
  });
  it('estudiante: ADMIN, ANALISTA_FINANCIERO y DIRECTOR_ACADEMICO', () => {
    expect(ROLES_REVELAR.estudiante).toEqual(['ADMIN', 'ANALISTA_FINANCIERO', 'DIRECTOR_ACADEMICO']);
    expect(puedeRevelar('estudiante', 'DIRECTOR_ACADEMICO')).toBe(true);
    expect(puedeRevelar('estudiante', 'ANALISTA_FINANCIERO')).toBe(true);
    expect(puedeRevelar('estudiante', 'AUDITOR_CALIDAD')).toBe(false);
  });
  it('sin rol conocido no se bloquea en el cliente: el servidor decide', () => {
    expect(puedeRevelar('registro', null)).toBe(true);
  });
  it('la razón es la acordada y no lleva paréntesis ni corchetes', () => {
    expect(RAZON_SIN_PERMISO).toBe('Tu rol no puede ver este dato');
    expect(RAZON_SIN_PERMISO).not.toMatch(/[()[\]]/);
  });
  it('rolDeSesion lee role, user.role o user.rol', () => {
    expect(rolDeSesion({ role: 'ADMIN' })).toBe('ADMIN');
    expect(rolDeSesion({ user: { role: 'AUDITOR_CALIDAD' } })).toBe('AUDITOR_CALIDAD');
    expect(rolDeSesion({ user: { rol: 'ADMIN' } })).toBe('ADMIN');
    expect(rolDeSesion(null)).toBeNull();
  });
});

describe('revelarCiEnTexto', () => {
  it('pone la cédula solo donde la máscara termina igual', () => {
    const motivo = 'La CI ••••269 coincide con una persona del catálogo, pero el nombre es ••••.';
    expect(revelarCiEnTexto(motivo, '7654269')).toBe('La CI 7654269 coincide con una persona del catálogo, pero el nombre es ••••.');
  });
  it('no toca máscaras de otra cédula ni nombres enmascarados', () => {
    expect(revelarCiEnTexto('CI ••••412 y nombre ••••', '7654269')).toBe('CI ••••412 y nombre ••••');
  });
  it('sin cédula revelada devuelve el texto igual', () => {
    expect(revelarCiEnTexto('CI ••••269', null)).toBe('CI ••••269');
    expect(revelarCiEnTexto(null, '123')).toBe('');
  });
  it('detecta una máscara de cédula revelable', () => {
    expect(tieneMascaraCi('La CI ••••269 coincide')).toBe(true);
    expect(tieneMascaraCi('nombre ••••')).toBe(false);
  });
});

describe('lineaTieneCorreo', () => {
  it('reconoce arroba, E-MAIL y CORREO ELECTRONICO aunque el valor esté censurado', () => {
    expect(lineaTieneCorreo('E-MAIL: ••••')).toBe(true);
    expect(lineaTieneCorreo('CORREO ELECTRONICO: ••••')).toBe(true);
    expect(lineaTieneCorreo('••••@••••')).toBe(true);
    expect(lineaTieneCorreo('CELULAR: ••••735')).toBe(false);
    expect(lineaTieneCorreo('')).toBe(false);
  });
});
