"""V1.1-B5: área Académica. Cada cifra se recalcula con SQL independiente sobre la COPIA."""
import re
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from tests.v11._cmi_cliente import cliente, copia_disponible, sesion_copia

pytestmark = pytest.mark.skipif(not copia_disponible(), reason="Requiere TEST_DATABASE_URL (copia)")
B = "/api/v1/areas/academica"
PROHIBIDAS = {"nombre", "nombre_completo", "ci", "ci_numero", "correo", "email", "celular", "telefono", "codigo_estudiante", "id_estudiante"}
VALIDA = "ev.puntuacion IS NOT NULL AND ev.escala_max>0 AND ev.puntuacion>=1 AND ev.puntuacion<=ev.escala_max"


def usr(rol):
    return SimpleNamespace(id=1, username="x", role=rol, is_active=True)


def sql(q, **p):
    s = sesion_copia()
    try:
        return s.execute(text(q), p).all()
    finally:
        s.close()


def claves(o, acc=None):
    acc = set() if acc is None else acc
    if isinstance(o, dict):
        for k, v in o.items():
            acc.add(k)
            claves(v, acc)
    elif isinstance(o, list):
        for v in o:
            claves(v, acc)
    return acc


def test_inscritos_e11_y_cifras():
    r = cliente().get(f"{B}/inscritos?gestion=2025").json()
    reg, est = sql("SELECT count(*), count(DISTINCT ra.id_estudiante) FROM fact_rendimiento_academico ra "
                   "JOIN dim_tiempo dt ON dt.id_tiempo=ra.id_tiempo WHERE dt.gestion=2025")[0]
    assert r["total"] == {"registros": reg, "estudiantes": est} and reg > 0
    for k, bloque in r["estados"].items():  # E1.1
        assert sum(x["q"] for x in bloque["filas"]) == reg == bloque["base"], k
    for dim in ("por_gestion", "por_programa", "por_escuela"):
        assert r[dim]["base"] == reg
    assert sum(x["registros"] for x in r["por_gestion"]["filas"]) == reg
    aprob = sql("SELECT count(*) FROM fact_rendimiento_academico ra JOIN dim_tiempo dt ON dt.id_tiempo=ra.id_tiempo "
                "WHERE dt.gestion=2025 AND btrim(ra.estado_academico)='Aprobado'")[0][0]
    q = next((x for x in r["estados"]["academico"]["filas"] if x["etiqueta"] == "Aprobado"), None)
    assert (q["q"] if q else 0) == aprob and (q is None or q["pct"] == round(100.0 * aprob / reg, 1))
    assert r["filtros_aplicados"] == {"gestion": 2025}


def test_modalidad_no_aplicable():
    r = cliente().get(f"{B}/inscritos?modalidad=virtual").json()
    assert any(x["filtro"] == "modalidad" for x in r["filtros_no_aplicables"]) and "modalidad" not in r["filtros_aplicados"]


def test_perfil_k_anonimato_y_motivo():
    r = cliente().get(f"{B}/perfil").json()
    n = sql("SELECT count(DISTINCT id_estudiante) FROM fact_rendimiento_academico")[0][0]
    assert r["estudiantes"] == n
    for nombre, d in r["dimensiones"].items():
        for fila in d["filas"]:  # B5.1
            assert (fila["n"] is None and fila["valor"] == "< 5") or fila["n"] >= 5, (nombre, fila)
        if d["con_dato"] == 0:
            assert d["filas"] == [] and d["motivo"].startswith("la fuente no trae") and f"0 de {n} estudiantes" in d["motivo"]
    vacias = sql("SELECT count(genero) FROM dim_estudiante")[0][0]
    assert (r["dimensiones"]["genero"]["con_dato"] == 0) == (vacias == 0)


def test_docentes_e31():
    r = cliente().get(f"{B}/docentes?gestion=2025").json()
    sp, sm, n = sql("SELECT sum(ev.puntuacion), sum(ev.escala_max), count(*) FROM fact_evaluacion_docente ev "
                    f"JOIN dim_tiempo dt ON dt.id_tiempo=ev.id_tiempo WHERE dt.gestion=2025 AND {VALIDA}")[0]
    t = r["total"]
    assert t["n"] == n and t["pct_satisfaccion"] == round(100.0 * float(sp) / float(sm), 2) and t["promedio"] == round(float(sp) / n, 2)
    assert sum(x["n"] for x in r["por_pregunta"]) == n
    assert not any(re.match(r"^[A-Z]\s+[0-9]", x["pregunta"]) for x in r["por_pregunta"])
    assert all(x["muestra_insuficiente"] == (x["n"] < 5) for x in r["por_docente"])
    assert all(x["docente"] == "Sin docente asignado" for x in r["por_docente"] if x["id_docente"] is None)
    d = next(x for x in r["por_docente"] if x["id_docente"] is not None)
    sp2, sm2 = sql("SELECT sum(ev.puntuacion), sum(ev.escala_max) FROM fact_evaluacion_docente ev JOIN dim_tiempo dt ON dt.id_tiempo=ev.id_tiempo "
                   f"WHERE dt.gestion=2025 AND ev.id_docente=:d AND {VALIDA}", d=d["id_docente"])[0]
    assert d["pct_satisfaccion"] == round(100.0 * float(sp2) / float(sm2), 2)


def test_docentes_nombres_segun_rol():
    d = cliente(usr("ANALISTA_MARKETING")).get(f"{B}/docentes?limit=5").json()
    assert all(x["docente"] == f"Docente #{x['id_docente']}" or x["id_docente"] is None for x in d["por_docente"])
    a = cliente(usr("DIRECTOR_ACADEMICO")).get(f"{B}/docentes?limit=5").json()
    i = next(x["id_docente"] for x in a["por_docente"] if x["id_docente"])
    nom = sql("SELECT nombre_completo FROM dim_docente WHERE id_docente=:i", i=i)[0][0]
    assert any(x["docente"] == nom for x in a["por_docente"] if x["id_docente"] == i)


def test_comentarios():
    c = cliente(usr("DIRECTOR_ACADEMICO"))
    r = c.get(f"{B}/docentes/comentarios?limit=100").json()
    tot = sql("SELECT count(*) FROM fact_evaluacion_docente WHERE comentario IS NOT NULL AND btrim(comentario)<>''")[0][0]
    assert r["total"] == tot and len(r["filas"]) <= 100
    assert c.get(f"{B}/docentes/comentarios?limit=101").status_code == 422
    from services.areas_academica_service import enmascarar
    m = enmascarar("escribir a juan@x.com o 71234567, ci 1234567 1A, 123456789")
    assert "@" not in m and not re.search(r"\d{6}", m)


def test_programas():
    r = cliente().get(f"{B}/programas?top=5").json()
    top = sql("SELECT btrim(de.programa_origen), count(DISTINCT ra.id_estudiante) c FROM fact_rendimiento_academico ra JOIN dim_estudiante de "
              "ON de.id_estudiante=ra.id_estudiante WHERE NULLIF(btrim(de.programa_origen),'') IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5")
    assert [(x["programa"], x["inscritos"]) for x in r["por_inscritos"]["filas"]] == [(a, b) for a, b in top]
    ing = sql("SELECT m.nombre_modulo, sum(fc.ingreso) s FROM fact_costo_programa fc JOIN dim_modulo m ON m.id_modulo=fc.id_modulo "
              "WHERE fc.ingreso IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5")
    assert [(x["modulo"], x["ingreso"]) for x in r["por_ingreso"]["filas"]] == [(a, float(b)) for a, b in ing]
    assert cliente().get(f"{B}/programas?top=51").status_code == 422


def test_roles():
    assert cliente(usr("ANALISTA_FINANCIERO")).get(f"{B}/perfil").status_code == 403
    assert cliente(usr("ANALISTA_MARKETING")).get(f"{B}/docentes/comentarios").status_code == 403
    assert cliente(usr("ANALISTA_MARKETING")).get(f"{B}/perfil").status_code == 200


def test_sin_pii_en_ninguna_respuesta():  # B5.2
    c = cliente(usr("ADMIN"))
    for u in ("inscritos", "inscritos?gestion=2025&escuela=X", "perfil", "docentes", "docentes?docente=1", "docentes/comentarios?limit=100",
              "programas", "programas?gestion=2025"):
        r = c.get(f"{B}/{u}")
        assert r.status_code == 200, u
        assert claves(r.json()) & PROHIBIDAS == set(), u
