"""
backend/tests_root/sprint1/test_usuarios_semilla_rbac.py
--------------------------------------------------------
Tabla 3.14: Pruebas de verificación del Sprint 1 (Control de Acceso y Semillas de Usuarios)
Verifica que las cuentas institucionales base para los 5 perfiles RBAC
estén debidamente configuradas con credenciales seguras y roles normalizados.
"""

import os

import pytest
from core.security import verify_password, get_password_hash
from seed_users import USERS


class TestUsuariosSemillaRBAC:
    """Verificación de la línea base operativa y usuarios institucionales."""

    def test_catalogo_de_roles_institucionales_completo(self):
        """Verifica la presencia de los 5 roles clave en la semilla del sistema."""
        roles_encontrados = {u["role"] for u in USERS}
        roles_esperados = {
            "ADMIN",
            "AUDITOR_CALIDAD",
            "DIRECTOR_ACADEMICO",
            "ANALISTA_FINANCIERO",
            "ANALISTA_MARKETING"
        }
        assert roles_esperados.issubset(roles_encontrados), (
            f"Faltan roles en las semillas. Encontrados: {roles_encontrados}"
        )

    def test_correos_con_dominio_institucional(self):
        """Valida que todos los usuarios semilla usen dominios autorizados (@giragroup.bo o @gmail.com)."""
        dominios_validos = ("@giragroup.bo", "@gmail.com")
        for u in USERS:
            assert u["email"].endswith(dominios_validos), f"El email {u['email']} debe usar un dominio válido"

    def test_semilla_sin_contrasena_en_el_codigo(self):
        """F14B S3: las cuentas demo no llevan clave en el código; vienen de DEMO_PASSWORD (.env, no versionado)."""
        assert all("password" not in u for u in USERS)

    def test_hashing_de_contrasenas_seguro(self):
        """Comprueba que el algoritmo de hash (bcrypt/argon2) genere firmas seguras."""
        raw_pass = os.getenv("DEMO_PASSWORD", "").strip()
        if not raw_pass:
            pytest.skip("DEMO_PASSWORD no definida (entorno o .env, no versionada): se omite la prueba de hash con la clave demo")
        hashed = get_password_hash(raw_pass)
        assert hashed != raw_pass
        assert verify_password(raw_pass, hashed) is True
        assert verify_password("incorrecta", hashed) is False
