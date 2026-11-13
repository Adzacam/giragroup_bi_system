"""Ayudante plural(n, singular, plural) usado en mensajes de back (F14-B2)."""

from core.plural import plural


def test_singular_solo_con_uno():
    assert plural(1, "archivo", "archivos") == "archivo"


def test_plural_con_cero_y_mayores():
    assert plural(0, "archivo", "archivos") == "archivos"
    assert plural(2, "archivo", "archivos") == "archivos"
    assert plural(13, "archivo", "archivos") == "archivos"


def test_no_numerico_cuenta_como_cero():
    assert plural(None, "lote", "lotes") == "lotes"
    assert plural("x", "lote", "lotes") == "lotes"
    assert plural("1", "lote", "lotes") == "lote"
