import React, { useState, useEffect, useRef } from 'react';
import Paginacion from '../../components/shared/Paginacion';
import Button from '../../components/shared/Button';
import usePaginacion from '../../hooks/usePaginacion';
import { Plus, Trash2, Shield, X, User } from 'lucide-react';
import './GestionUsuarios.css';
import PageHeader from '../../components/shared/PageHeader';
import ResponsiveTable from '../../components/shared/ResponsiveTable';
import { usersApi } from '../../api/usersApi';
import { useAuth } from '../../context/AuthContext';
import useKineticScroll from '../../hooks/useKineticScroll';
import ProfileModal from '../../components/profile/ProfileModal';
import { sileoToast, confirmar } from '../../services/sileoToast';
import useRevealUsuario from '../../hooks/useRevealUsuario';
import CampoCensurado, { BotonOcultarTodo } from '../../components/shared/CampoCensurado';

export default function GestionUsuarios() {
  useKineticScroll();
  const { user: currentUser } = useAuth();
  // F14B-S2: el listado trae el correo enmascarado; el completo se revela por el endpoint auditado (solo ADMIN).
  const revelador = useRevealUsuario();

  const [users, setUsers] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const createInputRef = useRef(null);
  const prevFocusRef = useRef(null);

  useEffect(() => {
    if (!isModalOpen) return undefined;
    prevFocusRef.current = document.activeElement;
    const timer = setTimeout(() => createInputRef.current?.focus(), 0);
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setIsModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      if (prevFocusRef.current && typeof prevFocusRef.current.focus === 'function') {
        prevFocusRef.current.focus();
      }
    };
  }, [isModalOpen]);

  // Form State
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    phone: '',
    password: '',
    role: 'AUDITOR_CALIDAD',
  });

  const loadUsers = async () => {
    setIsLoading(true);
    try {
      const data = await usersApi.getUsers();
      if (Array.isArray(data) && data.length > 0) {
        setUsers(data);
      }
    } catch (err) {
      console.warn('Backend users unavailable, keeping local seeded data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const [creating, setCreating] = useState(false);

  const handleCreateUser = async (e) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);

    try {
      const created = await usersApi.createUser(formData);
      sileoToast.success({ title: 'Usuario creado', description: `La cuenta ${created.username || formData.username} ya puede iniciar sesión.` });
      setIsModalOpen(false);
      setFormData({ username: '', email: '', phone: '', password: '', role: 'AUDITOR_CALIDAD' });
      loadUsers();
    } catch (err) {
      sileoToast.error({ title: 'No se pudo crear el usuario', description: err.response?.data?.detail || 'Revisa los datos e intenta de nuevo.' });
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteUser = async (userToDelete) => {
    // Anti-orphan client-side checks
    if (esPropia(userToDelete)) {
      sileoToast.error({
        title: 'Acción no permitida',
        description: 'No puedes eliminar tu propia cuenta.'
      });
      return;
    }

    const adminCount = users.filter((u) => u.role === 'ADMIN').length;
    if (userToDelete.role === 'ADMIN' && adminCount <= 1) {
      sileoToast.error({
        title: 'Acción no permitida',
        description: 'No se puede eliminar el único administrador activo del sistema.'
      });
      return;
    }

    if (!(await confirmar({ title: 'Eliminar usuario', description: `Se revocará el acceso de ${userToDelete.username}.`, confirmText: 'Eliminar' }))) {
      return;
    }

    try {
      await usersApi.deleteUser(userToDelete.id);
      sileoToast.success({ title: 'Usuario eliminado', description: `Se revocó el acceso de ${userToDelete.username}.` });
      loadUsers();
    } catch (err) {
      sileoToast.error({ title: 'No se pudo eliminar el usuario', description: err.response?.data?.detail || 'Intenta de nuevo.' });
    }
  };

  // El listado ya no trae el correo completo: la cuenta propia se reconoce por id o nombre de usuario.
  const esPropia = (u) => u.id === currentUser?.id || (Boolean(currentUser?.username) && u.username === currentUser.username);

  const getRoleBadge = (role) => {
    switch (role) {
      case 'ADMIN':
        return { acento: 'var(--v2-tab-bad)', label: 'Administrador' };
      case 'AUDITOR_CALIDAD':
        return { acento: 'var(--v2-cat-4)', label: 'Auditor de calidad' };
      case 'DIRECTOR_ACADEMICO':
        return { acento: 'var(--v2-cat-6)', label: 'Director académico' };
      case 'ANALISTA_FINANCIERO':
        return { acento: 'var(--v2-cat-3)', label: 'Analista financiero' };
      case 'ANALISTA_MARKETING':
        return { acento: 'var(--v2-cat-2)', label: 'Analista de marketing' };
      default:
        return { acento: 'var(--v2-cat-6)', label: role };
    }
  };

  const pag = usePaginacion(users);

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', paddingBottom: '60px' }}>
      <PageHeader
        category="Gobernanza y seguridad"
        title="Gestión de usuarios y control"
        italicWord="de accesos"
        subtitle="Administración de las cuentas institucionales. Cada rol accede solo a lo que necesita y el sistema siempre conserva un administrador."
        action={
          <button
            onClick={() => setIsModalOpen(true)}
            className="btn-pill-dark"
            type="button"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
          >
            <Plus size={16} aria-hidden="true" /> Crear usuario
          </button>
        }
      />

      {/* ── Tabla Principal RBAC ────────────────────────────── */}
      <ResponsiveTable className="usu-tabla">
        <table className="steep-table">
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">Nombre de usuario</th>
              <th scope="col">Correo institucional</th>
              <th scope="col">Rol del sistema</th>
              <th scope="col">Estado</th>
              <th scope="col" style={{ textAlign: 'right' }}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {pag.visibles.map((u) => {
              const badge = getRoleBadge(u.role);
              const isSelf = esPropia(u);
              return (
                <tr key={u.id}>
                  <td data-label="ID" style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', color: 'var(--color-slate-gray)' }}>
                    #{u.id}
                  </td>
                  <td data-label="Usuario">
                    <strong>{u.username}</strong>
                    {isSelf && (
                      <span
                        style={{
                          marginLeft: '8px',
                          fontSize: '11.5px',
                          padding: '1px 6px',
                          backgroundColor: 'var(--color-mist-gray)',
                          borderRadius: '4px',
                          color: 'var(--color-slate-gray)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        (tu sesión)
                      </span>
                    )}
                  </td>
                  <td data-label="Correo" style={{ fontSize: '13px' }}>
                    <CampoCensurado
                      id={u.id}
                      campo="correo"
                      origen="usuario"
                      etiqueta="correo"
                      mascara={u.email}
                      revelador={revelador}
                      hayDato={Boolean(u.email)}
                      mono
                    />
                  </td>
                  <td data-label="Rol">
                    <span
                      style={{
                        display: 'inline-block',
                        padding: '3px 10px',
                        borderRadius: '9999px',
                        fontSize: '12px',
                        fontWeight: 600,
                        backgroundColor: `color-mix(in srgb, ${badge.acento} 14%, var(--v2-tab-surface))`,
                        border: `1px solid color-mix(in srgb, ${badge.acento} 40%, var(--v2-tab-surface))`,
                        color: 'var(--v2-tab-text)',
                      }}
                    >
                      {badge.label}
                    </span>
                  </td>
                  <td data-label="Estado">
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '12.5px',
                        color: 'var(--v2-tab-text)',
                      }}
                    >
                      <span
                        style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: '50%',
                          backgroundColor: u.is_active !== false ? 'var(--v2-tab-ok)' : 'var(--v2-tab-text-muted)',
                        }}
                        aria-hidden="true"
                      />
                      {u.is_active !== false ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td data-label="Acciones" className="usu-acciones">
                    <div className="usu-acciones__fila">
                      {isSelf && (
                        <button
                          onClick={() => setIsProfileModalOpen(true)}
                          className="btn-pill-ghost usu-boton"
                          title="Cambiar mi contraseña y ver mi perfil"
                          type="button"
                        >
                          <User size={14} style={{ color: 'var(--v2-tab-text)' }} aria-hidden="true" />
                          <span>Mi perfil</span>
                        </button>
                      )}

                      <button
                        onClick={() => handleDeleteUser(u)}
                        className="btn-pill-ghost usu-boton usu-boton--peligro"
                        aria-label={isSelf ? `No puedes eliminar tu propia cuenta (${u.username})` : `Eliminar usuario ${u.username}`}
                        aria-disabled={isSelf || undefined}
                        title={isSelf ? 'No puedes eliminar tu propia cuenta' : 'Revocar el acceso de este usuario'}
                        type="button"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        <span className="usu-boton__texto">Eliminar</span>
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Paginacion {...pag} onChange={pag.setPagina} />
      </ResponsiveTable>

      <div style={{ marginTop: '12px', display: 'flex', justifyContent: 'flex-end' }}>
        <BotonOcultarTodo />
      </div>

      <div
        style={{
          marginTop: '20px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          fontSize: '12.5px',
          color: 'var(--color-slate-gray)',
        }}
      >
        <Shield size={14} color="var(--color-sienna-brown)" />
        <span>El sistema no permite eliminar al último administrador.</span>
      </div>

      {/* ── Modal de Creación de Usuario ────────────────────── */}
      {isModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'var(--v2-tab-overlay)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '20px',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="crear-usuario-titulo"
            className="floating-artifact"
            style={{
              width: '100%',
              maxWidth: '480px',
              padding: '32px',
              borderRadius: 'var(--radius-cards)',
              backgroundColor: 'var(--color-paper-white)',
              boxShadow: 'var(--shadow-modal)',
              animation: 'modalPop 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h3 id="crear-usuario-titulo" className="serif-heading" style={{ fontSize: '22px', margin: 0 }}>
                Crear usuario
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                type="button"
                aria-label="Cerrar diálogo"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-slate-gray)' }}
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label htmlFor="usu-f-username" style={{ display: 'block', fontSize: '13px', fontWeight: 500, marginBottom: '6px' }}>
                  Nombre de usuario
                </label>
                <input
                  id="usu-f-username"
                  ref={createInputRef}
                  type="text"
                  required
                  value={formData.username}
                  onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                  placeholder="ej. auditor_secundario"
                  className="form-input"
                />
              </div>

              <div>
                <label htmlFor="usu-f-email" style={{ display: 'block', fontSize: '13px', fontWeight: 500, marginBottom: '6px' }}>
                  Correo institucional
                </label>
                <input
                  id="usu-f-email"
                  type="email"
                  required
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  placeholder="usuario@giragroup.bo"
                  className="form-input"
                />
              </div>

              <div>
                <label htmlFor="usu-f-phone" style={{ display: 'block', fontSize: '13px', fontWeight: 500, marginBottom: '6px' }}>
                  Teléfono (opcional, para verificación por SMS)
                </label>
                <input
                  id="usu-f-phone"
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  placeholder="+591 70000000"
                  className="form-input"
                />
              </div>

              <div>
                <label htmlFor="usu-f-password" style={{ display: 'block', fontSize: '13px', fontWeight: 500, marginBottom: '6px' }}>
                  Contraseña inicial
                </label>
                <input
                  id="usu-f-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder="Mínimo 8 caracteres"
                  className="form-input"
                />
              </div>

              <div>
                <label htmlFor="usu-f-role" style={{ display: 'block', fontSize: '13px', fontWeight: 500, marginBottom: '6px' }}>
                  Rol del usuario
                </label>
                <select
                  id="usu-f-role"
                  value={formData.role}
                  onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                  className="form-input"
                  style={{ cursor: 'pointer' }}
                >
                  <option value="AUDITOR_CALIDAD">Auditor de calidad (procesamiento de datos)</option>
                  <option value="DIRECTOR_ACADEMICO">Director académico (retención y plan curricular)</option>
                  <option value="ANALISTA_FINANCIERO">Analista financiero (cobranzas y flujo)</option>
                  <option value="ANALISTA_MARKETING">Analista de marketing (comercial y demanda)</option>
                  <option value="ADMIN">Administrador (acceso total)</option>
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '12px' }}>
                <Button variant="ghost" onClick={() => setIsModalOpen(false)} disabled={creating}>
                  Cancelar
                </Button>
                <Button type="submit" isLoading={creating} loadingText="Guardando…">
                  Guardar usuario
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Profile & Password Management Modal */}
      <ProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
      />
    </div>
  );
}
