"""V1.1-B4: área Financiera. Cada cifra se recalcula con SQL escrito aquí (independiente del servicio) sobre la COPIA."""
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from tests.v11._cmi_cliente import cliente, copia_disponible, sesion_copia

requiere_copia = pytest.mark.skipif(not copia_disponible(), reason="Requiere TEST_DATABASE_URL (copia)")
BASE = "/api/v1/areas/financiera"
PII = {"nombre", "nombres", "ci", "correo", "email", "celular", "telefono", "codigo_estudiante", "id_estudiante",
       "apellido", "apellidos", "documento"}


def usuario(rol):
    return SimpleNamespace(id=1, username="x", role=rol, is_active=True)


def get(ruta, rol="ADMIN", **params):
    r = cliente(usuario(rol)).get(f"{BASE}/{ruta}", params=params)
    return r


def sql(consulta, **p):
    db = sesion_copia()
    try:
        return db.execute(text(consulta), p).all()
    finally:
        db.close()


def claves(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield k
            yield from claves(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from claves(v)


@requiere_copia
@pytest.mark.parametrize("gestion", [2023, 2024, 2025, 2026])
def test_resumen_igual_a_kpi_del_scorecard(gestion):
    """B4.2: % avance = KPI-13, % a la fecha = KPI-03, Δ interanual = KPI-12 (4 decimales)."""
    j = get("resumen", gestion=gestion).json()
    kpi = {c: v for c, v in sql("SELECT codigo, valor FROM bi.vw_cmi_valores WHERE gestion = :g", g=gestion)}

    def r4(x):
        return None if x is None else round(float(x), 4)
    assert j["gestion"] == gestion
    assert j["pct_avance_anual"] == r4(kpi.get("KPI-13"))
    assert j["pct_a_la_fecha"] == r4(kpi.get("KPI-03"))
    assert j["delta_interanual_pct"] == r4(kpi.get("KPI-12"))
    assert len(j["meses"]) == 12


@requiere_copia
def test_resumen_cifras_con_sql_independiente_y_filtros_no_aplicables():
    j = get("resumen", gestion=2025, escuela="X", tipo="Curso", programa="P", mes=3).json()
    ej, = sql("""SELECT SUM(fr.monto_ejecutado) FROM fact_rentabilidad fr JOIN dim_tiempo t USING (id_tiempo)
                 JOIN dim_categoria_financiera c USING (id_categoria) WHERE c.tipo = 'INGRESO' AND t.gestion = 2025""")[0]
    ej_mar, = sql("""SELECT SUM(fr.monto_ejecutado) FROM fact_rentabilidad fr JOIN dim_tiempo t USING (id_tiempo)
                     JOIN dim_categoria_financiera c USING (id_categoria)
                     WHERE c.tipo = 'INGRESO' AND t.gestion = 2025 AND t.mes = 3""")[0]
    ej_ant, = sql("""SELECT SUM(fr.monto_ejecutado) FROM fact_rentabilidad fr JOIN dim_tiempo t USING (id_tiempo)
                     JOIN dim_categoria_financiera c USING (id_categoria) WHERE c.tipo = 'INGRESO' AND t.gestion = 2024""")[0]
    assert j["ejecutado"] == float(ej)
    assert j["meses"][2]["ejecutado"] == float(ej_mar)
    assert j["mes_seleccionado"]["mes"] == 3
    assert j["ejecutado_anio_anterior"] == float(ej_ant)
    assert set(j["filtros_no_aplicables"]) == {"escuela", "tipo", "programa"}
    assert all(j["filtros_no_aplicables"].values())
    assert j["filtros_aplicados"] == {"gestion": 2025, "mes": 3}


@requiere_copia
def test_cobranza_recalculada_y_facturado_sin_fuente():
    j = get("cobranza", gestion=2025).json()
    cob, = sql("""SELECT SUM(sf.monto_pagado) FROM fact_situacion_financiera sf JOIN dim_tiempo t USING (id_tiempo)
                  WHERE sf.concepto = 'PAGO_MES' AND t.gestion = 2025""")[0]
    deu, = sql("""SELECT SUM(sf.monto_deuda) FROM fact_situacion_financiera sf JOIN dim_tiempo t USING (id_tiempo)
                  WHERE sf.concepto = 'SITUACION_CARTERA' AND t.gestion = 2025""")[0]
    assert round(j["total"]["cobrado"], 2) == round(float(cob), 2)
    assert round(j["total"]["deuda"], 2) == round(float(deu), 2)
    assert round(sum(m["cobrado"] for m in j["por_mes"]), 2) == round(float(cob), 2)
    mes5, = sql("""SELECT SUM(sf.monto_pagado) FROM fact_situacion_financiera sf JOIN dim_tiempo t USING (id_tiempo)
                   WHERE sf.concepto = 'PAGO_MES' AND t.gestion = 2025 AND t.mes = 5""")[0]
    assert next(m for m in j["por_mes"] if m["mes"] == 5)["cobrado"] == round(float(mes5), 2)
    assert j["facturado"] is None and j["pct_cobro"] is None and "fact_cobranzas_proyectadas" in j["motivo"]
    assert all(f["facturado"] is None and f["pct_cobro"] is None for f in j["por_mes"] + j["por_programa"])
    assert sql("SELECT COUNT(*) FROM fact_cobranzas_proyectadas")[0][0] == 0


@requiere_copia
def test_cobranza_por_programa_con_filtro():
    j = get("cobranza", top=1).json()
    prog = j["por_programa"][0]["programa"]
    esperado, = sql("""SELECT SUM(sf.monto_pagado) FROM fact_situacion_financiera sf JOIN dim_modulo m USING (id_modulo)
                       WHERE sf.concepto = 'PAGO_MES' AND btrim(m.programa) = :p""", p=prog)[0]
    assert round(j["por_programa"][0]["cobrado"], 2) == round(float(esperado), 2)
    f = get("cobranza", programa=prog).json()
    assert f["filtros_aplicados"] == {"programa": prog}
    assert round(f["total"]["cobrado"], 2) == round(float(esperado), 2)


@requiere_copia
def test_cartera_recalculada_y_tramos_no_construidos():
    j = get("cartera").json()
    est = {r["estado_cartera"]: r for r in j["por_estado"]}
    for estado in ("Mora", "Vigente"):
        n, deuda, pag, cuotas = sql("""SELECT COUNT(DISTINCT id_estudiante), SUM(monto_deuda), SUM(monto_pagado),
                                       SUM(cuotas_impagas) FROM fact_situacion_financiera
                                       WHERE concepto = 'SITUACION_CARTERA' AND estado_cartera = :e""", e=estado)[0]
        assert est[estado]["n_estudiantes"] == n
        assert est[estado]["deuda"] == round(float(deuda), 2)
        assert est[estado]["pagado"] == round(float(pag), 2)
        assert est[estado]["cuotas_impagas"] == int(cuotas)
    tot, = sql("SELECT SUM(monto_deuda) FROM fact_situacion_financiera WHERE concepto = 'SITUACION_CARTERA'")[0]
    assert j["total"]["deuda"] == round(float(tot), 2)
    # Top programas con deuda
    top = sql("""SELECT btrim(m.programa), SUM(sf.monto_deuda) d FROM fact_situacion_financiera sf
                 JOIN dim_modulo m USING (id_modulo) WHERE sf.concepto = 'SITUACION_CARTERA'
                 AND NULLIF(btrim(m.programa), '') IS NOT NULL GROUP BY 1 ORDER BY d DESC, 1 LIMIT 3""")
    got = get("cartera", top=3).json()["top_programas_deuda"]
    assert [(g["programa"], g["deuda"]) for g in got] == [(t[0], round(float(t[1]), 2)) for t in top]
    # D-B1: dias_mora < 80 % → sin tramos, con el % calculado en vivo
    n, con = sql("SELECT COUNT(*), COUNT(dias_mora) FROM fact_situacion_financiera")[0]
    assert 100.0 * con / n < 80
    assert j["tramos"] is None
    assert j["tramos_motivo"] == f"dias_mora presente en {100.0 * con / n:.1f} % de las filas (< 80 %)".replace(".", ",")
    assert "2,3 %" in j["tramos_motivo"]


@requiere_copia
def test_rentabilidad_recalculada_y_orden():
    j = get("rentabilidad", rol="ANALISTA_FINANCIERO").json()
    ing, egr, n = sql("""SELECT SUM(c.ingreso), SUM(c.egreso_real), COUNT(DISTINCT COALESCE(NULLIF(btrim(m.programa), ''),
                         NULLIF(btrim(m.nombre_modulo), ''))) FROM fact_costo_programa c JOIN dim_modulo m USING (id_modulo)
                         WHERE c.ingreso IS NOT NULL AND c.egreso_real IS NOT NULL""")[0]
    t = j["totales"]
    assert t["ingreso"] == round(float(ing), 2) and t["egreso_real"] == round(float(egr), 2)
    assert t["margen"] == round(float(ing - egr), 2)
    assert t["pct_margen"] == round(float(100 * (ing - egr) / ing), 4)
    assert t["n_programas"] == n == len(j["programas"])
    margenes = [p["margen"] for p in j["programas"]]
    assert margenes == sorted(margenes, reverse=True)
    p0 = j["programas"][0]
    assert p0["margen"] == round(p0["ingreso"] - p0["egreso_real"], 2)
    assert set(j["filtros_no_aplicables"]) == set()
    j2 = get("rentabilidad", rol="ADMIN", gestion=2025).json()
    assert "gestion" in j2["filtros_no_aplicables"]


@requiere_copia
@pytest.mark.parametrize("rol", ["DIRECTOR_ACADEMICO", "ANALISTA_MARKETING", "AUDITOR_CALIDAD"])
def test_rentabilidad_prohibida_para_otros_roles(rol):
    assert get("rentabilidad", rol=rol).status_code == 403


@requiere_copia
@pytest.mark.parametrize("ruta", ["resumen", "cobranza", "cartera", "techos"])
def test_roles_por_defecto(ruta):
    for rol in ("ADMIN", "ANALISTA_FINANCIERO", "DIRECTOR_ACADEMICO"):
        assert get(ruta, rol=rol).status_code == 200
    assert get(ruta, rol="ANALISTA_MARKETING").status_code == 403


@requiere_copia
def test_techos_recalculado():
    j = get("techos").json()
    ins, monto, nprog = sql("SELECT SUM(n_inscritos), SUM(monto_convenio), COUNT(DISTINCT id_modulo) FROM fact_techo_convenio")[0]
    assert j["total"]["n_inscritos"] == ins and j["total"]["monto_convenio"] == round(float(monto), 2)
    assert j["total"]["n_programas"] == nprog
    assert sum(f["n_inscritos"] for f in j["por_institucion"]) == ins
    i, g, n, mo, npg = sql("""SELECT institucion, gestion, SUM(n_inscritos), SUM(monto_convenio), COUNT(DISTINCT id_modulo)
                              FROM fact_techo_convenio WHERE institucion IS NOT NULL
                              GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT 1""")[0]
    f = next(x for x in j["por_institucion"] if x["institucion"] == i.strip() and x["gestion"] == g)
    assert (f["n_inscritos"], f["monto_convenio"], f["n_programas"]) == (n, round(float(mo), 2), npg)
    f25 = get("techos", gestion=2025).json()
    e25, = sql("SELECT SUM(n_inscritos) FROM fact_techo_convenio WHERE gestion = 2025")[0]
    assert f25["total"]["n_inscritos"] == e25 and f25["filtros_aplicados"] == {"gestion": 2025}


@requiere_copia
@pytest.mark.parametrize("ruta", ["resumen", "cobranza", "cartera", "rentabilidad", "techos"])
def test_ninguna_clave_es_pii(ruta):
    j = get(ruta, rol="ADMIN").json()
    assert j and not (set(claves(j)) & PII)
