"""Reducción de casos HITL: variante de nombre con CI exacta, líneas sin hecho posible y agrupación de la bandeja."""
from routers.pipeline import _motivo_no_aplicable
from services.bandeja_grupos import clave_grupo, valor_normalizado
from services.dw_loader import _es_variante_de_nombre


def test_variante_de_nombre_con_apellido_comun_y_placeholder():
    assert _es_variante_de_nombre("MARIA JOSE LOPEZ", "Rivas Alberto Luna Choque")
    assert _es_variante_de_nombre("Estudiante CI 4958857", "BARRIENTOS RODRIGO PATRICIA ELENA")
    assert not _es_variante_de_nombre("JUAN PEREZ SOTO", "CARLOS ROJAS VARGAS")


def test_lineas_sin_hecho_posible():
    assert _motivo_no_aplicable(["N°: 1498"]) == "SOLO_NUMERACION"
    assert _motivo_no_aplicable(["Ninguno", "Ninguno"]) == "TEXTO_LIBRE_SIN_ENCABEZADO"
    assert _motivo_no_aplicable(["N°: 3", "NOMBRES: Ana"]) is None


def test_grupos_por_motivo_y_valor_normalizado():
    assert clave_grupo("CI_NOMBRE_DISCORDANTE", "CI: 123 | Nombre: A (Discordante con: B)") == clave_grupo("CI_NOMBRE_DISCORDANTE", "CI: 123 | Nombre: C (Discordante con: D)")
    assert valor_normalizado("BAJA_CONFIANZA_IA", "A: 5 | FECHA INICIO: 2026-01-02 | ESTADO: x") == valor_normalizado("BAJA_CONFIANZA_IA", "A: 9 | FECHA INICIO: 2026-03-04 | ESTADO: y")
    assert clave_grupo("HOMONIMIA", "Ing. Ana Rojas") == clave_grupo("HOMONIMIA", "ANA ROJAS")


def test_marcador_de_ci_en_cualquier_lado_es_variante_y_encabezados_genericos_no_son_registros():
    assert _es_variante_de_nombre("ALVARO ROCHA CHOQUE EL ANDREA", "Estudiante CI 3673499")
    assert _motivo_no_aplicable(["(1 = Nada satisfecho/a): 5", "col_1: 3", "col_2: 4"]) == "ENCABEZADO_GENERICO"
    assert _motivo_no_aplicable(["True: False", "True: False"]) == "ENCABEZADO_GENERICO"


def test_un_comentario_libre_no_se_toma_como_nombre_de_docente():
    """Defecto hallado en el E2E de la UI: un comentario de más de 200 caracteres en la columna de docente abortaba toda la consolidación."""
    from unittest.mock import MagicMock
    from services.dw_loader import DWLoaderService
    db = MagicMock()
    comentario = "No hubo presentación por ende nada de networking " * 6
    assert len(comentario) > 200
    assert DWLoaderService(db).resolver_o_crear_docente(comentario) is None
    db.add.assert_not_called()
