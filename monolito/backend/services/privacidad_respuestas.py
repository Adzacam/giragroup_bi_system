"""Máscaras de datos personales en respuestas de la API (F14B-S2).

El dato guardado no cambia: solo lo que sale por la API. La revelación completa pasa siempre por un
endpoint auditado (riesgos estudiante revelar, users revelar-correo).

- Código de estudiante: en 14.442 de 15.332 estudiantes repite la CI. Se enmascara con la misma máscara
  que la CI (enmascarar_ci) cuando coincide con la CI o tiene la forma de una CI (6 a 10 dígitos, con
  extensión opcional de departamento). Un código institucional como EST-101 no es personal y se deja.
- Correo de cuenta: ••••@dominio.
"""
import re
from typing import Any, Optional

from services.dataops_privacy import enmascarar_ci

_FORMA_CI = re.compile(r"\d{6,10}[A-Z]{0,3}")
_SIN_DATO = {"S/C", "NO PROVISTO"}


def _compacto(valor: Any) -> str:
    return re.sub(r"\s+", "", str(valor or "")).upper()


def codigo_es_ci(codigo: Any, ci: Any = None, ci_numero: Any = None) -> bool:
    """El código coincide con la CI guardada o tiene la forma de una CI."""
    c = _compacto(codigo)
    if not c or c in _SIN_DATO:
        return False
    if "•" in c:
        return False  # ya enmascarado
    for otro in (ci, ci_numero):
        if otro and _compacto(otro) == c:
            return True
    return bool(_FORMA_CI.fullmatch(c))


def enmascarar_codigo_estudiante(codigo: Any, ci: Any = None, ci_numero: Any = None) -> Any:
    """Máscara de CI para el código cuando es la CI; en otro caso lo devuelve igual (None y vacío incluidos)."""
    if codigo is None or not str(codigo).strip():
        return codigo
    if codigo_es_ci(codigo, ci, ci_numero):
        return enmascarar_ci(str(codigo).strip())
    return codigo


def enmascarar_correo(correo: Optional[str]) -> str:
    """••••@dominio. Sin arroba devuelve la máscara completa."""
    if not correo or not str(correo).strip():
        return ""
    texto = str(correo).strip()
    if "@" not in texto:
        return "••••"
    return f"••••@{texto.rsplit('@', 1)[1]}"


def enmascarar_codigos_en(valor: Any) -> Any:
    """Recorre dicts y listas y enmascara toda clave codigo_estudiante (respuestas armadas a mano)."""
    if isinstance(valor, dict):
        return {
            k: (enmascarar_codigo_estudiante(v) if k == "codigo_estudiante" and not isinstance(v, (dict, list))
                else enmascarar_codigos_en(v))
            for k, v in valor.items()
        }
    if isinstance(valor, list):
        return [enmascarar_codigos_en(v) for v in valor]
    return valor
