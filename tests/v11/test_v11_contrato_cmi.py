"""V1.1-B1: el contrato del CMI no cambia. Toda clave de la línea base conserva su valor; solo se permiten claves NUEVAS.

Requiere TEST_DATABASE_URL apuntando a la copia sobre la que se generó `linea_base/` (generar_linea_base.py).
"""
import json
from pathlib import Path

import pytest

from tests.v11._cmi_cliente import cliente, copia_disponible

BASE = Path(__file__).resolve().parent / "linea_base"
requiere_copia = pytest.mark.skipif(not copia_disponible() or not BASE.is_dir(),
                                    reason="Requiere TEST_DATABASE_URL (copia) y la línea base B1")


def diferencias(base, actual, ruta="$"):
    """Lista de rutas donde `actual` no conserva lo que tenía `base` (claves nuevas en dicts no cuentan)."""
    if isinstance(base, dict):
        if not isinstance(actual, dict):
            return [f"{ruta}: tipo {type(actual).__name__}"]
        out = []
        for k, v in base.items():
            if k not in actual:
                out.append(f"{ruta}.{k}: falta")
            else:
                out += diferencias(v, actual[k], f"{ruta}.{k}")
        return out
    if isinstance(base, list):
        if not isinstance(actual, list) or len(base) != len(actual):
            return [f"{ruta}: longitud {len(base)} → {len(actual) if isinstance(actual, list) else '-'}"]
        out = []
        for i, (b, a) in enumerate(zip(base, actual)):
            out += diferencias(b, a, f"{ruta}[{i}]")
        return out
    return [] if base == actual else [f"{ruta}: {base!r} → {actual!r}"]


def test_diferencias_detecta_cambios_y_admite_claves_nuevas():
    assert diferencias({"a": 1, "b": [1, 2]}, {"a": 1, "b": [1, 2], "c": 3}) == []
    assert diferencias({"a": 1}, {"a": 2}) == ["$.a: 1 → 2"]
    assert diferencias({"a": [1]}, {"a": [1, 2]})
    assert diferencias({"a": 1}, {}) == ["$.a: falta"]


@requiere_copia
@pytest.mark.parametrize("archivo", sorted(p.name for p in BASE.glob("scorecard_*.json")) if BASE.is_dir() else [])
def test_scorecard_identico(archivo):
    g = archivo.split("_")[1].split(".")[0]
    base = json.loads((BASE / archivo).read_text("utf-8"))
    actual = cliente().get(f"/api/v1/cmi/scorecard?gestion={g}").json()
    assert diferencias(base, actual) == []


@requiere_copia
def test_resumen_identico():
    base = json.loads((BASE / "resumen.json").read_text("utf-8"))
    assert diferencias(base, cliente().get("/api/v1/cmi/resumen").json()) == []


@requiere_copia
def test_historial_23_kpi_identico():
    base = json.loads((BASE / "historial.json").read_text("utf-8"))
    assert len(base) == 23
    c = cliente()
    difs = []
    for cod, h in base.items():
        difs += diferencias(h, c.get(f"/api/v1/cmi/kpis/{cod}/historial").json(), cod)
    assert difs == []
