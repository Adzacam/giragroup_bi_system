"""
F14B-S5b · el evento de lectura lleva `id_registro` (REG_{stg_id}_{n}) para el botón Ver de la consola de BETO.

- El id es el que arma evaluacion.py para la fila y el que acepta `revelar-ci` (campo raw).
- El evento sigue enmascarado: ninguna CI, correo, celular ni nombre completos; `id_registro` no es un dato personal.
- Sin id (o con un id que no tiene la forma REG_n_m) `id_registro` es null y la consola no ofrece botón.
- Sin consultas ni cálculos nuevos por fila: el id ya estaba calculado en el ciclo.
SQLite en memoria (fixture dw_sqlite); nada toca la base viva ni la copia tmpfs.
"""
import json
import re
import time

import pytest

from services import eventos_lectura, tareas_dataops
from services.beto_integracion import EntidadBeto

RE_CI_COMPLETA = re.compile(r"\d{7,}")
RE_ID = re.compile(r"REG_\d+_\d+")
NOMBRE, CI = "Rodrigo Mamani Quispe", "4892019 LP"


def _ent(label, token, origen, conf, canon=None):
    return {"label": label, "token": token, "tag": f"B-{label}", "matchedCanonical": canon, "origen_confianza": origen,
            "fuente_resolucion": origen, "confianza": conf, "fuzzScore": (conf or 0) * 100}


def _crudo(**sobre):
    base = {
        "id_registro": "REG_12_3", "fila": 3, "archivo": "acta_2026_1.xlsx", "tipo_fuente": "ACTA", "ci": CI, "score": 0.9,
        "ents": [_ent("ESTUDIANTE", NOMBRE, "CI_EXACTA", 1.0, canon=NOMBRE), _ent("DOCUMENTO / CI", CI, "ENCABEZADO", 0.98),
                 _ent("MÓDULO", "Gestión de Proyectos", "FUZZY", 0.87, canon="Gestión de Proyectos Ágiles")],
        "linea": f"ESTUDIANTE: {NOMBRE} | CI: {CI} | CORREO: rmamani@correo.com | CELULAR: 71234567 | NOTA: 85",
        "estado": "AUTOMATICO", "motivo": "APROBADO_AUTOMATICO",
        "beto": [EntidadBeto("ESTUDIANTE", NOMBRE, 11, 30, 0.97)],
    }
    base.update(sobre)
    return base


def _texto(ev) -> str:
    return json.dumps(ev, ensure_ascii=False)


# ── forma del evento ───────────────────────────────────────────────────────────────────────────────────────────

def test_evento_trae_id_registro_con_formato_reg_n_m():
    ev = eventos_lectura.construir_evento(5, "2026-11-30T10:00:00.000Z", _crudo())
    assert ev["id_registro"] == "REG_12_3"
    assert RE_ID.fullmatch(ev["id_registro"])
    # el resto del evento no cambia de forma
    assert set(ev) >= {"n", "t", "archivo", "fila", "id_registro", "texto", "etapa", "etapas", "entidades", "beto", "candidato",
                       "indice", "banda", "decision", "motivo"}
    assert ev["n"] == 5 and ev["fila"] == 3 and ev["archivo"] == "acta_2026_1.xlsx"


def test_el_evento_con_id_sigue_sin_datos_personales():
    ev = eventos_lectura.construir_evento(5, "t", _crudo())
    texto = _texto(ev)
    assert not RE_CI_COMPLETA.search(texto), texto
    for secreto in ("Rodrigo", "Mamani", "Quispe", "4892019", "rmamani@", "71234567"):
        assert secreto not in texto, (secreto, texto)
    assert "REG_12_3" in texto


@pytest.mark.parametrize("valor", [None, "", "   ", 123, ["REG_1_1"], "REG_12", "REG_12_x", "12_3", "reg_12_3", "REG_12_3 ", "REG_12_3; DROP",
                                   "Rodrigo Mamani", "4892019", "REG_1234567890123_1"])
def test_sin_id_valido_id_registro_es_null(valor):
    ev = eventos_lectura.construir_evento(1, "t", _crudo(id_registro=valor))
    assert ev["id_registro"] is None
    assert not RE_CI_COMPLETA.search(_texto(ev))


def test_sin_la_clave_id_registro_es_null():
    crudo = _crudo()
    crudo.pop("id_registro")
    assert eventos_lectura.construir_evento(1, "t", crudo)["id_registro"] is None


def test_si_el_armado_falla_el_evento_conserva_el_id_y_nada_personal():
    crudo = _crudo(ents=[{"label": None}], score="no es número", linea=f"{NOMBRE} {CI}")
    ev = eventos_lectura.construir_evento(2, "t", crudo)
    assert ev["id_registro"] == "REG_12_3" and ev["texto"] == "••••"
    assert "Rodrigo" not in _texto(ev) and not RE_CI_COMPLETA.search(_texto(ev))


def test_costo_del_id_es_despreciable():
    """Validar el id es una expresión regular corta por evento (≤ 200 por volcado): no suma consultas ni recorre entidades."""
    inicio = time.perf_counter()
    for _ in range(20_000):
        eventos_lectura._id_registro("REG_12_3")
    assert time.perf_counter() - inicio < 1.0


# ── la lectura real arma el mismo id que acepta revelar-ci ─────────────────────────────────────────────────────

class _Escrituras:
    def __init__(self, monkeypatch):
        self.llamadas = []
        monkeypatch.setattr(tareas_dataops, "_escribir_eventos", self)

    def __call__(self, tid, eventos):
        self.llamadas.append(json.loads(json.dumps(eventos)))

    @property
    def ultimo(self):
        return self.llamadas[-1]


@pytest.fixture(autouse=True)
def _aislar(monkeypatch):
    tareas_dataops._anillos.clear()
    monkeypatch.setattr(tareas_dataops, "EVENTOS_LECTURA_ACTIVO", True)
    yield
    for a in list(tareas_dataops._anillos.values()):
        if a.timer is not None:
            a.timer.cancel()
    tareas_dataops._anillos.clear()


def test_lectura_real_cada_evento_lleva_el_id_de_su_fila(dw_sqlite, monkeypatch):
    from models.dim_estudiante import DimEstudiante
    from models.dim_origen import DimOrigenDocumental
    from models.staging_registro import StagingRegistroCrudo
    from routers.dataops import evaluacion
    from services import beto_integracion

    esc = _Escrituras(monkeypatch)
    monkeypatch.setattr(beto_integracion, "necesita_refinar", lambda: False)
    monkeypatch.setattr(tareas_dataops, "avanzar", lambda *a, **k: None)
    monkeypatch.setattr(tareas_dataops, "esta_cancelada", lambda tid: False)

    dw_sqlite.add(DimEstudiante(id_estudiante=1, nombre_completo=NOMBRE, ci=CI, ci_numero="4892019", codigo_estudiante="E1", deprecado=False))
    doc = DimOrigenDocumental(id_documento=1, id_lote=None, nombre_archivo="acta.xlsx", tipo_fuente="ACTA", tipo_escala="CENTESIMAL_100")
    dw_sqlite.add(doc)
    # Líneas en blanco intercaladas: la numeración es la del bloque sin vacías, como la que cuenta revelar-ci
    texto = "\n".join(f"ESTUDIANTE: {NOMBRE} | CI: {CI} | MODULO: Gestión de Proyectos | NOTA: {70 + i}\n" for i in range(4))
    stg = StagingRegistroCrudo(id_documento=1, es_ruido=False, texto_plano=texto)
    dw_sqlite.add(stg)
    dw_sqlite.commit()

    evaluacion._evaluar_documentos_lote(dw_sqlite, [doc], persistir_staging=False, tarea_id=98)
    tareas_dataops.volcar_eventos_final(98)
    eventos = esc.ultimo
    assert [e["id_registro"] for e in eventos] == [f"REG_{stg.id}_{n}" for n in (1, 2, 3, 4)]
    assert [e["fila"] for e in eventos] == [1, 2, 3, 4]
    assert all(RE_ID.fullmatch(e["id_registro"]) for e in eventos)
    volcado = _texto(eventos)
    assert not RE_CI_COMPLETA.search(volcado) and "Rodrigo" not in volcado and "4892019" not in volcado

    # El id es el que acepta revelar-ci para la fila original: la línea n del bloque (sin vacías)
    lineas = [l.strip() for l in texto.split("\n") if l.strip()]
    m = re.match(r"^(?:(?:REG|STG)_)?(\d+)_(\d+)$", eventos[2]["id_registro"])
    assert int(m.group(1)) == stg.id and lineas[int(m.group(2)) - 1].endswith("NOTA: 72")


def test_revelar_ci_con_el_id_del_evento_devuelve_la_fila_original_y_audita(dw_sqlite, monkeypatch):
    """Extremo a extremo con SQLite en memoria: el id del evento sirve tal cual al endpoint auditado (campo raw)."""
    from fastapi.testclient import TestClient
    from types import SimpleNamespace

    from core.database import get_db
    from core.security import get_current_user
    from main import app
    from models.dim_origen import DimOrigenDocumental
    from models.log_auditoria_nlp import LogAuditoriaNlp
    from models.staging_registro import StagingRegistroCrudo
    from routers.dataops import evaluacion
    from services import beto_integracion

    esc = _Escrituras(monkeypatch)
    monkeypatch.setattr(beto_integracion, "necesita_refinar", lambda: False)
    monkeypatch.setattr(tareas_dataops, "avanzar", lambda *a, **k: None)
    monkeypatch.setattr(tareas_dataops, "esta_cancelada", lambda tid: False)

    doc = DimOrigenDocumental(id_documento=1, id_lote=None, nombre_archivo="acta.xlsx", tipo_fuente="ACTA", tipo_escala="CENTESIMAL_100")
    dw_sqlite.add(doc)
    linea = f"ESTUDIANTE: {NOMBRE} | CI: {CI} | MODULO: Gestión de Proyectos | NOTA: 88"
    dw_sqlite.add(StagingRegistroCrudo(id_documento=1, es_ruido=False, texto_plano=f"{linea}\n{linea.replace('88', '91')}"))
    dw_sqlite.commit()

    evaluacion._evaluar_documentos_lote(dw_sqlite, [doc], persistir_staging=False, tarea_id=97)
    tareas_dataops.volcar_eventos_final(97)
    id_evento = esc.ultimo[1]["id_registro"]

    app.dependency_overrides[get_db] = lambda: dw_sqlite
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=1, username="auditor", role="AUDITOR_CALIDAD", is_active=True)
    try:
        antes = dw_sqlite.query(LogAuditoriaNlp).count()
        r = TestClient(app).get(f"/api/v1/dataops/registro/{id_evento}/revelar-ci", params={"campo": "raw"})
        assert r.status_code == 200, r.text
        assert r.json()["valor"] == linea.replace("88", "91")            # la fila 2 del bloque
        assert dw_sqlite.query(LogAuditoriaNlp).count() == antes + 1     # una fila de bitácora por revelación
        # el evento nunca llevó el dato: solo el endpoint auditado lo entrega
        assert NOMBRE not in _texto(esc.ultimo)
    finally:
        app.dependency_overrides.clear()
