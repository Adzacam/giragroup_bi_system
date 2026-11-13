"""Forma gramatical según cantidad (español).

plural(1, "archivo", "archivos") -> "archivo"
plural(0, "archivo", "archivos") -> "archivos"
Un valor no numérico cuenta como 0.
"""


def plural(n, singular: str, plural_form: str) -> str:
    try:
        cantidad = int(n)
    except (TypeError, ValueError):
        cantidad = 0
    return singular if cantidad == 1 else plural_form
