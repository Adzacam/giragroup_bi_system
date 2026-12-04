"""V1.1-B6: facetas de filtros. Cada valor devuelto debe devolver >= 1 fila al usarse como filtro (sobre la COPIA)."""
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from services.cmi_desglose import _ESC, _tipo
from services.areas_academica_service import _PROG
from tests.v11._cmi_cliente import cliente, copia_disponible, sesion_copia

requiere_copia = pytest.mark.skipif(not copia_disponible(), reason="Requiere TEST_DATABASE_URL (copia)")
BASE = "/api/v1/areas/facetas"
EVID = Path(__file__).resolve().parent / "salidas"
FACETAS = ("gestion", "mes", "escuela", "tipo", "programa")
AREA = {"financiera": "/api/v1/areas/financiera/cobranza", "academica": "/api/v1/areas/academica/inscritos"}
ROLES_OK = {"financiera": "ANALISTA_FINANCIERO", "academica": "ANALISTA_MARKETING"}
MUESTRA_PROGRAMA = 10


def usuario(rol):
    return SimpleNamespace(id=1, username="x", role=rol, is_active=True)


def facetas(ambito, rol="ADMIN"):
    return cliente(usuario(rol)).get(BASE, params={"ambito": ambito})


def contar_filas(ambito, faceta, valor):
    """Filas independientes del servicio: mismas tablas, filtro del valor tal cual lo recibe el endpoint del área."""
    if ambito == "financiera":
        join = ("FROM public.fact_situacion_financiera sf JOIN public.dim_tiempo dt ON dt.id_tiempo = sf.id_tiempo "
                "LEFT JOIN public.dim_modulo m ON m.id_modulo = sf.id_modulo "
                f"LEFT JOIN {_ESC} e ON e.id_modulo = sf.id_modulo ")
        expr = {"gestion": "dt.gestion", "mes": "dt.mes", "escuela": "e.escuela",
                "tipo": _tipo("COALESCE(e.tipo_programa, m.programa)"), "programa": "NULLIF(btrim(m.programa), '')"}[faceta]
        sql = f"SELECT count(*) {join} WHERE {expr} = :v"
    else:
        join = ("FROM public.fact_rendimiento_academico ra JOIN public.dim_tiempo dt ON dt.id_tiempo = ra.id_tiempo "
                "LEFT JOIN public.dim_estudiante de ON de.id_estudiante = ra.id_estudiante "
                f"LEFT JOIN {_ESC} e ON e.id_modulo = ra.id_modulo ")
        expr = {"gestion": "dt.gestion", "mes": "dt.mes", "escuela": "e.escuela",
                "tipo": _tipo("e.tipo_programa"), "programa": _PROG}[faceta]
        sql = f"SELECT count(*) {join} WHERE upper({expr}) = upper(:v)"
    db = sesion_copia()
    try:
        return int(db.execute(text(sql), {"v": valor}).scalar())
    finally:
        db.close()


@requiere_copia
def test_salida_facetas_y_forma():
    """Guarda B6_facetas.json (ambos ámbitos) y verifica la forma de la respuesta."""
    salida = {}
    for ambito in ("financiera", "academica"):
        r = facetas(ambito)
        assert r.status_code == 200, r.text
        j = r.json()
        assert j["ambito"] == ambito
        assert set(j["facetas"]) == {*FACETAS, "modalidad"}
        assert j["facetas"]["modalidad"] == []
        assert "modalidad" in j["no_aplicables"]
        for f in FACETAS:
            assert all(set(x) == {"valor", "n"} and x["n"] >= 1 for x in j["facetas"][f]), f
        assert len(j["facetas"]["programa"]) <= 200
        salida[ambito] = j
    EVID.mkdir(parents=True, exist_ok=True)
    (EVID / "B6_facetas.json").write_text(json.dumps(salida, ensure_ascii=False, indent=2, default=str), encoding="utf-8")


@requiere_copia
@pytest.mark.parametrize("ambito", ["financiera", "academica"])
@pytest.mark.parametrize("faceta", FACETAS)
def test_b6_1_cada_valor_devuelve_filas(ambito, faceta):
    """B6.1: cada valor de la faceta, usado como filtro en el endpoint del área, devuelve >= 1 fila."""
    valores = [x["valor"] for x in facetas(ambito).json()["facetas"][faceta]]
    if faceta == "programa":
        valores = valores[:MUESTRA_PROGRAMA]
    assert valores, f"sin valores para {ambito}/{faceta}"
    malos = []
    for v in valores:
        r = cliente(usuario(ROLES_OK[ambito])).get(AREA[ambito], params={faceta: v})
        if r.status_code != 200:
            malos.append((v, r.status_code))
            continue
        j = r.json()
        if j.get("filtros_aplicados", {}).get(faceta) != v:
            malos.append((v, "filtro no aplicado"))
        if ambito == "academica":
            n_filas = j["total"]["registros"]
        else:
            n_filas = contar_filas(ambito, faceta, v)
        if n_filas < 1:
            malos.append((v, n_filas))
    assert not malos, f"{ambito}/{faceta} sin filas: {malos}"


@requiere_copia
def test_422_con_ambito_invalido():
    r = cliente(usuario("ADMIN")).get(BASE, params={"ambito": "otro"})
    assert r.status_code == 422


@requiere_copia
@pytest.mark.parametrize("ambito, rol", [("financiera", "ANALISTA_MARKETING"), ("academica", "ANALISTA_FINANCIERO")])
def test_403_con_rol_equivocado(ambito, rol):
    assert facetas(ambito, rol).status_code == 403
