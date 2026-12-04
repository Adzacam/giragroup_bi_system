"""V1.1-B2 (desglose de KPI) y B3 (metadatos y glosario), sobre la copia (TEST_DATABASE_URL)."""
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from tests.v11._cmi_cliente import cliente, copia_disponible, sesion_copia

requiere_copia = pytest.mark.skipif(not copia_disponible(), reason="Requiere TEST_DATABASE_URL (copia)")
# En el contenedor docs/ no está montado: la evidencia sale a tests/v11/salidas y se copia a docs/v1.1/evidencias/B
EVID = Path(__file__).resolve().parent / "salidas"
BASE = Path(__file__).resolve().parent / "linea_base"
CAMPOS_B3 = ("orden", "corte_mes_cerrado", "dimensiones_desglose", "formula", "fuente")


def _usuario(rol):
    return SimpleNamespace(id=9, username=rol.lower(), role=rol, is_active=True)


# ── B2 ──

def test_registro_sin_columnas_libres():
    """Las dimensiones válidas son subconjunto de las candidatas y de los nombres conocidos (lista cerrada)."""
    from services import cmi_desglose as d
    for cod, dims in d.DIMENSIONES_VALIDAS.items():
        assert set(dims) <= set(d.REGISTRO[cod].candidatas), cod
        assert set(dims) <= set(d.NOMBRES_DIMENSION), cod
    assert not set(d.SIN_DESGLOSE) & set(d.DIMENSIONES_VALIDAS)


def test_kpis_construir_tienen_al_menos_3_dimensiones():
    """B2.2: los KPI con veredicto «Construir» en B0 ofrecen ≥ 3 dimensiones; ningún KPI ofrece 0 sin motivo."""
    from services import cmi_desglose as d
    perfil = json.loads((BASE / "B0_perfil.json").read_text("utf-8"))["desglose"]
    for cod, v in perfil.items():
        if v["veredicto"] == "Construir":
            assert len(d.dimensiones(cod)) >= 3, cod
        if not d.dimensiones(cod):
            assert cod in d.SIN_DESGLOSE, cod


@requiere_copia
def test_b2_reconcilia_en_todas_las_dimensiones_y_gestiones():
    """B2.1: aditivos Σ filas = total (dif 0); tasas Σnum/Σden = total ± 0,05. Guarda la evidencia."""
    from services import cmi_desglose as d, cmi_valores
    db = sesion_copia()
    salida, fallos = {}, []
    for cod in sorted(d.DIMENSIONES_VALIDAS):
        for dim in d.dimensiones(cod):
            for g in cmi_valores.gestiones(db):
                r = d.calcular(db, cod, g, dim)
                if r["total"] is None:
                    continue
                salida.setdefault(cod, []).append({k: r[k] for k in (
                    "gestion", "dimension", "aditivo", "total", "total_recalculado", "reconcilia", "cobertura_pct")}
                    | {"filas": len(r["filas"])})
                if not r["reconcilia"]:
                    fallos.append((cod, dim, g, r["total"], r["total_recalculado"]))
                if r["aditivo"]:
                    s = sum(f["valor"] for f in r["filas"])
                    s = max(s, 0.0) if d.REGISTRO[cod].acotar_cero else s
                    assert abs(s - r["total"]) < 0.01, (cod, dim, g)
                else:
                    pond = sum(f["numerador"] or 0 for f in r["filas"])
                    base = sum(f["denominador"] or 0 for f in r["filas"])
                    reg = d.REGISTRO[cod]
                    assert abs(reg.factor * pond / base + reg.desplazamiento - r["total"]) <= 0.05, (cod, dim, g)
    EVID.mkdir(parents=True, exist_ok=True)
    (EVID / "B2_reconciliacion.json").write_text(json.dumps(salida, ensure_ascii=False, indent=1), "utf-8")
    assert fallos == []


@requiere_copia
def test_endpoint_desglose_contrato_y_errores():
    c = cliente()
    r = c.get("/api/v1/cmi/kpis/KPI-08/desglose?dim=mes&gestion=2025")
    assert r.status_code == 200
    j = r.json()
    assert j["reconcilia"] is True and j["dimension"] == "mes"
    assert {"etiqueta", "valor", "n", "aporte_pct", "numerador", "denominador"} <= set(j["filas"][0])
    assert j["filas"][0]["etiqueta"] == "Enero"
    assert c.get("/api/v1/cmi/kpis/KPI-08/desglose?dim=nombre_completo").status_code == 422
    assert c.get("/api/v1/cmi/kpis/KPI-99/desglose").status_code == 404
    vacio = c.get("/api/v1/cmi/kpis/KPI-18/desglose").json()
    assert vacio["filas"] == [] and vacio["motivo"]


@requiere_copia
def test_desglose_respeta_visibilidad_por_rol():
    c = cliente(_usuario("ANALISTA_MARKETING"))
    assert c.get("/api/v1/cmi/kpis/KPI-15/desglose").status_code == 404   # FINANCIERA no visible
    assert c.get("/api/v1/cmi/kpis/KPI-06/desglose").status_code == 200   # CLIENTES visible


@requiere_copia
def test_desglose_sin_pii():
    c = cliente()
    prohibidas = {"nombre", "nombre_completo", "ci", "correo", "celular", "codigo_estudiante", "id_estudiante"}
    for cod, dim in (("KPI-05", "programa_origen"), ("KPI-17", "programa"), ("KPI-19", "pregunta")):
        j = c.get(f"/api/v1/cmi/kpis/{cod}/desglose?dim={dim}").json()
        claves = set(j) | {k for f in j["filas"] for k in f}
        assert not claves & prohibidas


# ── B3 ──

@requiere_copia
def test_b3_campos_agregados_en_scorecard_e_historial():
    c = cliente()
    sc = c.get("/api/v1/cmi/scorecard").json()
    kpis = [k for p in sc["perspectivas"] for k in p["kpis"]]
    assert len(kpis) == 23
    for k in kpis:
        assert all(campo in k for campo in CAMPOS_B3), k["codigo"]
    assert {k["codigo"] for k in kpis if k["corte_mes_cerrado"]} == {"KPI-02", "KPI-03", "KPI-12"}
    h = c.get("/api/v1/cmi/kpis/KPI-07/historial").json()
    assert all(campo in h for campo in CAMPOS_B3)
    assert h["dimensiones_desglose"] == ["mes", "modulo", "programa_origen"]


@requiere_copia
def test_b3_23_kpi_con_descripcion_y_formula():
    """B3.2: 23/23 KPI con descripción (bi.ref_kpi) y fórmula no vacías; también fuente y «cómo leerlo» (C3.2)."""
    j = cliente().get("/api/v1/glosario?seccion=kpis").json()
    assert len(j["kpis"]) == 23
    for k in j["kpis"]:
        for campo in ("definicion", "formula", "fuente", "como_leerlo"):
            assert (k[campo] or "").strip(), (k["codigo"], campo)
    EVID.mkdir(parents=True, exist_ok=True)
    (EVID / "B3_glosario.json").write_text(json.dumps(j, ensure_ascii=False, indent=1), "utf-8")


@requiere_copia
def test_glosario_secciones_y_perspectivas():
    c = cliente()
    secciones = c.get("/api/v1/glosario").json()["secciones"]
    assert len(secciones) >= 10
    for s in secciones:
        r = c.get(f"/api/v1/glosario?seccion={s}")
        assert r.status_code == 200, s
        assert r.json()["terminos"] or r.json()["kpis"], s
    f = c.get("/api/v1/glosario?seccion=APRENDIZAJE").json()
    assert f["objetivo"] and f["pregunta"] and len(f["kpis"]) == 5
    assert c.get("/api/v1/glosario?seccion=no_existe").status_code == 404


@requiere_copia
def test_glosario_filtra_por_rol():
    c = cliente(_usuario("ANALISTA_FINANCIERO"))
    assert {k["perspectiva"] for k in c.get("/api/v1/glosario?seccion=kpis").json()["kpis"]} == {"FINANCIERA"}
    assert c.get("/api/v1/glosario?seccion=CLIENTES").status_code == 403
