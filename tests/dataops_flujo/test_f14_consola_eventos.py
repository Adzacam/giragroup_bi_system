"""
F14-L1 · Eventos de la lectura para la consola en vivo.

- Eventos en orden con cursor (`desde`) y `siguiente`.
- 0 CI completas (\\d{7,}) ni nombres sin enmascarar en ningún evento.
- Anillo de los últimos 200 eventos; como mucho 1 escritura por segundo; apagable con DATAOPS_EVENTOS_LECTURA.
- Endpoint GET /api/v1/dataops/tareas/{id}/eventos: 401 sin token, 403 sin rol, 200 con ADMIN / AUDITOR_CALIDAD.
- Con PostgreSQL de la copia tmpfs (127.0.0.1:55432): la columna JSONB, la migración idempotente y varias conexiones
  independientes (como los 4 workers) devuelven lo mismo. Sin esa copia esas pruebas se omiten.
"""
from tests.rutas import BACKEND, PIPELINE, MICROSERVICIOS  # noqa: E402
import json
import re
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from core.security import get_current_user
from main import app
from services import eventos_lectura, tareas_dataops
from services.beto_integracion import EntidadBeto

ROOT = Path(__file__).resolve().parents[2]
MIGRACIONES = BACKEND / "scripts" / "migrations"
RE_CI_COMPLETA = re.compile(r"\d{7,}")

NOMBRES = ["Rodrigo Mamani Quispe", "Lucía Fernández Rojas", "Mario Vargas Castellón", "Dr. Esteban Carvajal Ríos"]
CIS = ["4892019 LP", "7391044 CB", "10234567", "6123450 SC"]


def _ent(label, token, origen, conf, canon=None, tag=None, **extra):
    fuente = {"REGLA_ENCABEZADO": "ENCABEZADO"}.get(origen, origen)
    return {"label": label, "token": token, "tag": tag or f"B-{label}", "matchedCanonical": canon,
            "origen_confianza": origen, "fuente_resolucion": fuente, "confianza": conf, "fuzzScore": (conf or 0) * 100, **extra}


def _crudo(i: int, **sobre):
    nombre, ci = NOMBRES[i % len(NOMBRES)], CIS[i % len(CIS)]
    ents = [
        _ent("ESTUDIANTE", nombre, "CI_EXACTA", 1.0, canon=nombre, ci=ci),
        _ent("DOCUMENTO / CI", ci, "REGLA_ENCABEZADO", 0.98),
        _ent("MÓDULO", "Gestión de Proyectos", "FUZZY", 0.8731, canon="Gestión de Proyectos Ágiles"),
        _ent("DOCENTE", NOMBRES[3], "BETO", 0.77, canon=NOMBRES[3]),
        _ent("CALIFICACIÓN", "85", "REGEX", 1.0),
    ]
    base = {
        "fila": i + 1, "archivo": "acta_2026_1.xlsx", "tipo_fuente": "ACTA", "ci": ci, "ents": ents, "score": 0.77,
        "linea": f"ESTUDIANTE: {nombre} | CI: {ci} | DOCENTE: {NOMBRES[3]} | MÓDULO: Gestión de Proyectos | NOTA: 85 | CELULAR: 71234567",
        "estado": "REVISION", "motivo": "BAJA_CONFIANZA",
        "beto": [EntidadBeto("ESTUDIANTE", nombre, 11, 30, 0.9712), EntidadBeto("MODULO", "Gestión de Proyectos", 60, 80, 0.8123)],
    }
    base.update(sobre)
    return base


def _volcado_texto(eventos) -> str:
    return json.dumps(eventos, ensure_ascii=False)


@pytest.fixture(autouse=True)
def _aislar_anillos(monkeypatch):
    tareas_dataops._anillos.clear()
    monkeypatch.setattr(tareas_dataops, "EVENTOS_LECTURA_ACTIVO", True)
    yield
    for a in list(tareas_dataops._anillos.values()):
        if a.timer is not None:
            a.timer.cancel()
    tareas_dataops._anillos.clear()


class _Escrituras:
    """Sustituye la escritura a la base: guarda cada volcado con su momento."""

    def __init__(self, monkeypatch, reloj=None):
        self.llamadas = []
        self.reloj = reloj
        monkeypatch.setattr(tareas_dataops, "_escribir_eventos", self)

    def __call__(self, tid, eventos):
        self.llamadas.append((self.reloj.t if self.reloj else time.monotonic(), tid, json.loads(json.dumps(eventos))))

    @property
    def ultimo(self):
        return self.llamadas[-1][2]


class _RelojFalso:
    def __init__(self):
        self.t = 1000.0

    def monotonic(self):
        return self.t

    def time(self):
        return 1_800_000_000.0 + self.t


# ── contenido del evento ──────────────────────────────────────────────────────────────────────────────────────

def test_evento_forma_y_enmascarado():
    ev = eventos_lectura.construir_evento(7, "2026-11-29T15:04:05.123Z", _crudo(0))
    assert set(ev) >= {"n", "t", "archivo", "fila", "texto", "etapa", "etapas", "entidades", "beto", "candidato", "indice", "banda",
                       "decision", "motivo"}
    assert ev["n"] == 7 and ev["fila"] == 1 and ev["decision"] == "REVISION"
    assert ev["etapa"] == "CI_EXACTA"                      # la identidad manda
    assert ev["etapas"] == ["CI_EXACTA", "ENCABEZADO", "FUZZY", "REGEX", "BETO"]   # en el orden de la cascada
    assert ev["candidato"] == {"tipo": "ESTUDIANTE", "nombre": "••••", "puntaje": 1.0}
    assert ev["banda"] == "ALTA"
    assert {e["iob2"] for e in ev["entidades"]} >= {"B-ESTUDIANTE", "B-MÓDULO"}
    assert all(b["texto"] == "••••" for b in ev["beto"] if b["tipo"] == "ESTUDIANTE")
    texto = _volcado_texto(ev)
    assert "••••019 LP" in ev["texto"] or "••••" in ev["texto"]
    for secreto in NOMBRES[:1] + CIS[:1]:
        assert secreto not in texto


@pytest.mark.parametrize("sobre", [
    {},
    {"linea": "Rodrigo Mamani Quispe | 4892019 LP | Gestión de Proyectos | 85"},                     # formato sin rótulos
    {"linea": "NOMBRE COMPLETO: Rodrigo Mamani Quispe; C.I.: 4892019 LP; CORREO: rmamani@correo.com; NIT 1023456789"},
    {"ents": [], "linea": "Lucía Fernández Rojas CI 7391044 CB aprobó con 90"},                      # la cascada no leyó entidades
    {"ents": [_ent("ESTUDIANTE", "Rodrigo Mamani Quispe", "BETO", 0.62, canon=None)], "ci": None,
     "linea": "participante Rodrigo Mamani Quispe, teléfono 71234567, nacimiento 12/03/1999"},
])
def test_ningun_evento_lleva_ci_completa_ni_nombre(sobre):
    crudo = _crudo(0, **sobre)
    ev = eventos_lectura.construir_evento(1, "2026-11-29T00:00:00.000Z", crudo)
    texto = _volcado_texto(ev)
    assert not RE_CI_COMPLETA.search(texto), texto
    for fragmento in ("Rodrigo", "Mamani", "Quispe", "4892019", "7391044", "Carvajal", "71234567", "rmamani@"):
        if fragmento in "Rodrigo Mamani Quispe 4892019 7391044 Carvajal 71234567 rmamani@":
            assert fragmento not in texto, (fragmento, texto)


def test_construccion_con_datos_rotos_no_filtra_texto():
    ev = eventos_lectura.construir_evento(3, "t", {"fila": 3, "linea": "Rodrigo Mamani 4892019", "ents": [{"label": None}],
                                                   "score": "no es número"})
    assert ev["texto"] == "••••" and "Rodrigo" not in _volcado_texto(ev)


def test_bandas():
    assert [eventos_lectura.banda_de(x) for x in (0.9, 0.85, 0.84, 0.60, 0.59, None)] == ["ALTA", "ALTA", "MEDIA", "MEDIA", "BAJA", "BAJA"]


# ── anillo, orden, cursor y throttle ──────────────────────────────────────────────────────────────────────────

def test_eventos_en_orden_con_indice_monotonico(monkeypatch):
    esc = _Escrituras(monkeypatch)
    for i in range(30):
        tareas_dataops.registrar_evento(11, _crudo(i))
    tareas_dataops.volcar_eventos_final(11)
    ns = [e["n"] for e in esc.ultimo]
    assert ns == list(range(1, 31))
    assert all(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", e["t"]) for e in esc.ultimo)
    assert 11 not in tareas_dataops._anillos  # el volcado final libera la memoria


def test_anillo_de_200_eventos(monkeypatch):
    esc = _Escrituras(monkeypatch)
    for i in range(1000):
        tareas_dataops.registrar_evento(12, _crudo(i))
    tareas_dataops.volcar_eventos_final(12)
    ns = [e["n"] for e in esc.ultimo]
    assert len(ns) <= tareas_dataops.TOPE_EVENTOS == 200
    assert ns == list(range(801, 1001))
    for _, _, ring in esc.llamadas:
        assert len(ring) <= 200 and [e["n"] for e in ring] == sorted(e["n"] for e in ring)


def test_throttle_una_escritura_por_segundo_reloj_simulado(monkeypatch):
    reloj = _RelojFalso()
    monkeypatch.setattr(tareas_dataops, "time", reloj)
    esc = _Escrituras(monkeypatch, reloj)
    for _ in range(10_000):          # 10 s simulados, 1000 eventos por segundo
        reloj.t += 0.001
        tareas_dataops.registrar_evento(13, _crudo(0))
    sin_final = len(esc.llamadas)
    assert 1 <= sin_final <= 11
    momentos = [m for m, _, _ in esc.llamadas]
    assert all(b - a >= 1.0 - 1e-9 for a, b in zip(momentos, momentos[1:]))
    tareas_dataops.volcar_eventos_final(13)   # el volcado final es la única excepción a la espera
    assert len(esc.llamadas) == sin_final + 1
    assert [e["n"] for e in esc.ultimo][-1] == 10_000


def test_throttle_reloj_real(monkeypatch):
    esc = _Escrituras(monkeypatch)
    inicio = time.monotonic()
    i = 0
    while time.monotonic() - inicio < 2.3:
        tareas_dataops.registrar_evento(14, _crudo(0))
        i += 1
    transcurrido = time.monotonic() - inicio
    assert i > 100
    assert len(esc.llamadas) <= int(transcurrido) + 1
    momentos = [m for m, _, _ in esc.llamadas]
    assert all(b - a >= 0.99 for a, b in zip(momentos, momentos[1:]))


def test_fin_de_bloque_vuelca_lo_pendiente_con_temporizador(monkeypatch):
    esc = _Escrituras(monkeypatch)
    for i in range(5):
        tareas_dataops.registrar_evento(15, _crudo(i))      # el primero vuelca; los demás quedan pendientes
    assert len(esc.llamadas) == 1
    tareas_dataops.cerrar_bloque_eventos(15)                # aún dentro del segundo: lo agenda
    assert len(esc.llamadas) == 1
    time.sleep(1.3)
    assert len(esc.llamadas) == 2 and [e["n"] for e in esc.ultimo] == [1, 2, 3, 4, 5]
    assert esc.llamadas[1][0] - esc.llamadas[0][0] >= 0.99
    tareas_dataops.volcar_eventos_final(15)
    assert len(esc.llamadas) == 2                           # nada nuevo que escribir


def test_apagado_por_variable(monkeypatch):
    esc = _Escrituras(monkeypatch)
    monkeypatch.setattr(tareas_dataops, "EVENTOS_LECTURA_ACTIVO", False)
    for i in range(50):
        tareas_dataops.registrar_evento(16, _crudo(i))
    tareas_dataops.cerrar_bloque_eventos(16)
    tareas_dataops.volcar_eventos_final(16)
    assert esc.llamadas == [] and not tareas_dataops._anillos


def test_variable_de_entorno_lee_apagado():
    import importlib
    import os
    previo = os.environ.get("DATAOPS_EVENTOS_LECTURA")
    try:
        for valor, esperado in (("0", False), ("false", False), ("1", True), (None, True)):
            if valor is None:
                os.environ.pop("DATAOPS_EVENTOS_LECTURA", None)
            else:
                os.environ["DATAOPS_EVENTOS_LECTURA"] = valor
            assert importlib.reload(tareas_dataops).EVENTOS_LECTURA_ACTIVO is esperado
    finally:
        if previo is None:
            os.environ.pop("DATAOPS_EVENTOS_LECTURA", None)
        else:
            os.environ["DATAOPS_EVENTOS_LECTURA"] = previo
        importlib.reload(tareas_dataops)


def test_fallo_de_escritura_no_rompe_la_lectura_y_reintenta(monkeypatch):
    llamadas = []

    def falla_una_vez(tid, eventos):
        llamadas.append(len(eventos))
        if len(llamadas) == 1:
            raise RuntimeError("base caída")

    monkeypatch.setattr(tareas_dataops, "_escribir_eventos", falla_una_vez)
    tareas_dataops.registrar_evento(17, _crudo(0))           # no lanza
    tareas_dataops.registrar_evento(17, _crudo(1))
    tareas_dataops.volcar_eventos_final(17)
    assert llamadas[-1] == 2                                 # el anillo completo llega en el volcado siguiente


# ── cursor sobre la columna (sin PostgreSQL) ──────────────────────────────────────────────────────────────────

class _SesionFalsa:
    def __init__(self, valor):
        self.valor = valor

    def execute(self, *a, **k):
        return self

    def scalar(self):
        return self.valor

    def close(self):
        pass


def test_cursor_devuelve_solo_lo_nuevo_y_siguiente(monkeypatch):
    anillo = [{"n": n, "t": "x"} for n in range(101, 301)]            # ya soltó los n <= 100
    monkeypatch.setattr(tareas_dataops, "SessionLocal", lambda: _SesionFalsa(json.dumps(anillo)))
    r = tareas_dataops.leer_eventos(1, 0)
    assert r["siguiente"] == 300 and r["omitidos"] == 100 and len(r["eventos"]) == 200
    r = tareas_dataops.leer_eventos(1, 250)
    assert [e["n"] for e in r["eventos"]] == list(range(251, 301)) and r["siguiente"] == 300 and r["omitidos"] == 0
    r = tareas_dataops.leer_eventos(1, 300)
    assert r == {"eventos": [], "siguiente": 300, "omitidos": 0}
    monkeypatch.setattr(tareas_dataops, "SessionLocal", lambda: _SesionFalsa(None))
    assert tareas_dataops.leer_eventos(1, 7) == {"eventos": [], "siguiente": 7, "omitidos": 0}


# ── endpoint: 401 / 403 / 200 ─────────────────────────────────────────────────────────────────────────────────

URL = "/api/v1/dataops/tareas/{}/eventos"


def _tarea(estado="EN_CURSO"):
    return {"id": 5, "tipo": "LECTURA_BETO", "id_lote": 1, "estado": estado, "total": 100, "procesados": 40}


@pytest.fixture
def cliente(monkeypatch):
    monkeypatch.setattr(tareas_dataops, "obtener", lambda tid: _tarea() if tid == 5 else None)
    monkeypatch.setattr(tareas_dataops, "leer_eventos", lambda tid, desde=0: {
        "eventos": [{"n": n} for n in range(1, 6) if n > desde], "siguiente": max(desde, 5), "omitidos": 0})
    yield TestClient(app)
    app.dependency_overrides.clear()


def _como(rol):
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=1, username="u", role=rol, is_active=True)


def test_endpoint_401_sin_token(cliente):
    app.dependency_overrides.clear()
    assert cliente.get(URL.format(5)).status_code == 401


@pytest.mark.parametrize("rol", ["ESTUDIANTE", "VIEWER", "DOCENTE", "ANALISTA"])
def test_endpoint_403_sin_rol(cliente, rol):
    _como(rol)
    assert cliente.get(URL.format(5)).status_code == 403


@pytest.mark.parametrize("rol", ["ADMIN", "AUDITOR_CALIDAD"])
def test_endpoint_200_con_rol(cliente, rol):
    _como(rol)
    r = cliente.get(URL.format(5), params={"desde": 2})
    assert r.status_code == 200
    cuerpo = r.json()
    assert [e["n"] for e in cuerpo["eventos"]] == [3, 4, 5]
    assert cuerpo["siguiente"] == 5 and cuerpo["estado"] == "EN_CURSO"
    assert cliente.get(URL.format(5)).json()["siguiente"] == 5


def test_endpoint_404_y_cursor_invalido(cliente):
    _como("ADMIN")
    assert cliente.get(URL.format(999)).status_code == 404
    assert cliente.get(URL.format(5), params={"desde": -1}).status_code == 422


# ── la lectura real alimenta el anillo (cascada sin BETO) ─────────────────────────────────────────────────────

def test_lectura_real_registra_eventos_enmascarados(dw_sqlite, monkeypatch):
    from models.dim_estudiante import DimEstudiante
    from models.dim_origen import DimOrigenDocumental
    from models.staging_registro import StagingRegistroCrudo
    from routers.dataops import evaluacion
    from services import beto_integracion

    esc = _Escrituras(monkeypatch)
    monkeypatch.setattr(beto_integracion, "necesita_refinar", lambda: False)
    monkeypatch.setattr(tareas_dataops, "avanzar", lambda *a, **k: None)
    monkeypatch.setattr(tareas_dataops, "esta_cancelada", lambda tid: False)

    dw_sqlite.add(DimEstudiante(id_estudiante=1, nombre_completo="Rodrigo Mamani Quispe", ci="4892019 LP", ci_numero="4892019",
                                codigo_estudiante="E1", deprecado=False))
    doc = DimOrigenDocumental(id_documento=1, id_lote=None, nombre_archivo="acta.xlsx", tipo_fuente="ACTA", tipo_escala="CENTESIMAL_100")
    dw_sqlite.add(doc)
    dw_sqlite.add(StagingRegistroCrudo(id_documento=1, es_ruido=False, texto_plano="\n".join(
        f"ESTUDIANTE: Rodrigo Mamani Quispe | CI: 4892019 LP | MODULO: Gestión de Proyectos | NOTA: {70 + i}" for i in range(6))))
    dw_sqlite.commit()

    res = evaluacion._evaluar_documentos_lote(dw_sqlite, [doc], persistir_staging=False, tarea_id=99)
    tareas_dataops.volcar_eventos_final(99)
    eventos = esc.ultimo
    assert res["totalTuplas"] == 6 and [e["n"] for e in eventos] == [1, 2, 3, 4, 5, 6]
    assert [e["fila"] for e in eventos] == [1, 2, 3, 4, 5, 6]
    texto = _volcado_texto(eventos)
    assert not RE_CI_COMPLETA.search(texto) and "Rodrigo" not in texto and "Mamani" not in texto and "4892019" not in texto
    assert all(e["decision"] in ("AUTOMATICO", "REVISION", "INCONSISTENCIA") for e in eventos)
    assert all(e["banda"] in ("ALTA", "MEDIA", "BAJA") for e in eventos)


def test_lectura_sin_tarea_no_registra(dw_sqlite, monkeypatch):
    from models.dim_origen import DimOrigenDocumental
    from models.staging_registro import StagingRegistroCrudo
    from routers.dataops import evaluacion
    from services import beto_integracion

    esc = _Escrituras(monkeypatch)
    monkeypatch.setattr(beto_integracion, "necesita_refinar", lambda: False)
    doc = DimOrigenDocumental(id_documento=1, id_lote=None, nombre_archivo="a.xlsx", tipo_fuente="ACTA", tipo_escala="CENTESIMAL_100")
    dw_sqlite.add(doc)
    dw_sqlite.add(StagingRegistroCrudo(id_documento=1, es_ruido=False, texto_plano="ESTUDIANTE: Ana Pérez | CI: 1234567 | NOTA: 80"))
    dw_sqlite.commit()
    evaluacion._evaluar_documentos_lote(dw_sqlite, [doc], persistir_staging=False)
    assert esc.llamadas == [] and not tareas_dataops._anillos


# ── PostgreSQL de la copia tmpfs ──────────────────────────────────────────────────────────────────────────────

URL_TMPFS = "postgresql://giragroup_user:tmpfs_local@127.0.0.1:55432/{}"
BD_PRUEBA = "f14_l1_eventos_test"


def _tmpfs_disponible() -> bool:
    try:
        from sqlalchemy import create_engine, text
        with create_engine(URL_TMPFS.format("postgres"), connect_args={"connect_timeout": 2}).connect() as c:
            c.execute(text("SELECT 1"))
        return True
    except Exception:
        return False


requiere_tmpfs = pytest.mark.skipif(not _tmpfs_disponible(), reason="Requiere la copia tmpfs en 127.0.0.1:55432")


@pytest.fixture
def pg(monkeypatch):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    admin = create_engine(URL_TMPFS.format("postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        c.exec_driver_sql(f"DROP DATABASE IF EXISTS {BD_PRUEBA}")
        c.exec_driver_sql(f"CREATE DATABASE {BD_PRUEBA}")
    engine = create_engine(URL_TMPFS.format(BD_PRUEBA), isolation_level="AUTOCOMMIT")
    with engine.connect() as c:
        c.exec_driver_sql("CREATE TABLE public.schema_migrations (version VARCHAR(255) PRIMARY KEY, applied_at TIMESTAMPTZ)")
        for nombre in ("008_dataops_tarea.sql", "010_dataops_tarea_ingesta.sql", "017_dataops_tarea_preparacion_revision.sql"):
            c.exec_driver_sql((MIGRACIONES / nombre).read_text(encoding="utf-8"))
    monkeypatch.setattr(tareas_dataops, "SessionLocal", sessionmaker(bind=engine))
    yield engine
    engine.dispose()
    with admin.connect() as c:
        c.exec_driver_sql(f"DROP DATABASE IF EXISTS {BD_PRUEBA} WITH (FORCE)")
    admin.dispose()


@requiere_tmpfs
def test_migracion_029_agrega_una_columna_e_idempotente(pg):
    sql = (MIGRACIONES / "029_f14_l1_dataops_tarea_eventos.sql").read_text(encoding="utf-8")
    assert "IF NOT EXISTS" in sql and "CREATE TABLE" not in sql.upper().replace("-- ", "")
    with pg.connect() as c:
        tablas_antes = c.exec_driver_sql("SELECT count(*) FROM information_schema.tables WHERE table_schema='public'").scalar()
        for _ in range(2):                                   # dos veces: idempotente
            c.exec_driver_sql(sql)
        col = c.exec_driver_sql("SELECT data_type FROM information_schema.columns WHERE table_name='dataops_tarea' AND column_name='eventos'").scalar()
        tablas_despues = c.exec_driver_sql("SELECT count(*) FROM information_schema.tables WHERE table_schema='public'").scalar()
        registros = c.exec_driver_sql("SELECT count(*) FROM public.schema_migrations WHERE version = '029_f14_l1_dataops_tarea_eventos.sql'").scalar()
    assert col == "jsonb" and tablas_antes == tablas_despues and registros == 1


@requiere_tmpfs
def test_columna_jsonb_cursor_y_cuatro_lectores_independientes(pg):
    from sqlalchemy import create_engine
    with pg.connect() as c:
        c.exec_driver_sql((MIGRACIONES / "029_f14_l1_dataops_tarea_eventos.sql").read_text(encoding="utf-8"))
    tid = tareas_dataops.crear("LECTURA_BETO", 1, total=1000)
    assert tid
    for i in range(450):
        tareas_dataops.registrar_evento(tid, _crudo(i))
    tareas_dataops.volcar_eventos_final(tid)

    r = tareas_dataops.leer_eventos(tid, 0)
    assert [e["n"] for e in r["eventos"]] == list(range(251, 451)) and r["siguiente"] == 450 and r["omitidos"] == 250
    assert tareas_dataops.leer_eventos(tid, 440)["eventos"][0]["n"] == 441
    assert not RE_CI_COMPLETA.search(_volcado_texto(r["eventos"]))

    # «4 workers»: cuatro conexiones independientes (motores distintos) ven exactamente lo mismo
    vistas = []
    for _ in range(4):
        eng = create_engine(URL_TMPFS.format(BD_PRUEBA))
        with eng.connect() as c:
            vistas.append(c.exec_driver_sql("SELECT eventos FROM public.dataops_tarea WHERE id=%s", (tid,)).scalar())
        eng.dispose()
    assert all(v == vistas[0] for v in vistas) and len(vistas[0]) == 200

    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=1, username="u", role="AUDITOR_CALIDAD", is_active=True)
    try:
        r = TestClient(app).get(URL.format(tid), params={"desde": 445})
    finally:
        app.dependency_overrides.clear()
    assert r.status_code == 200
    cuerpo = r.json()
    assert [e["n"] for e in cuerpo["eventos"]] == [446, 447, 448, 449, 450] and cuerpo["siguiente"] == 450
    assert cuerpo["estado"] == "EN_CURSO" and cuerpo["tipo"] == "LECTURA_BETO"
