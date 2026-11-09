"""Cascada de personas sin cat_docente: CI exacta -> RapidFuzz en la dimensión (apellido + contexto) -> HITL."""
from pipeline.normalization.person_resolver import resolver_persona, resolver_persona_detalle, quitar_titulos

DOC = [
    {"id": 268, "nombre": "Manuel Rojas", "ci": None, "contextos": ["Gestion de Proyectos"]},
    {"id": 460, "nombre": "Luis Lucia Gustavo Medina", "ci": None, "contextos": ["Big Data"]},
    {"id": 151, "nombre": "Ana Vargas Gustavo Mendoza", "ci": None, "contextos": ["Big Data"]},
]
EST = [{"id": 1, "nombre": "Ana Maria Perez Lima", "ci": "4859201", "contextos": ["Diplomado X"]}]


def test_quita_titulos():
    assert quitar_titulos("Ph.D. Lic. Ing. Dr. MSc. Mgr. Carlos Rojas") == "carlos rojas"


def test_docente_sin_homonimo_va_a_hitl():
    assert resolver_persona("Ing. Carlos Rojas", None, DOC) is None


def test_ci_exacta_prevalece():
    r = resolver_persona("Otro Nombre", "4.859.201", EST)
    assert r["id"] == 1 and r["fuente"] == "CI_EXACTA"


def test_fuzzy_con_apellido_y_titulo():
    r = resolver_persona("Dr. Juan Rojas Noya", None, DOC)
    assert r["id"] == 151 and r["fuente"] == "FUZZY"


def test_bloqueo_escalonado_programa_sin_candidato_escala_a_dimension():
    # El programa del registro no contiene candidatos: se escala a la dimensión completa (umbral 0,92 + apellido)
    r = resolver_persona_detalle("Juan Humerto Rojas", None, DOC, contexto=["Gestion de Proyectos"])
    assert r["resultado"]["id"] == 151 and r["nivel"] == "DIMENSION"
    r = resolver_persona_detalle("Juan Humerto Rojas", None, DOC, contexto=["Big Data"])
    assert r["resultado"]["id"] == 151 and r["nivel"] == "PROGRAMA"


def test_nivel_modulo_precede_a_programa():
    docs = [{"id": 1, "nombre": "Ana Lopez Rojas", "ci": None, "modulos": ["Modulo A"], "contextos": ["P1"]}]
    assert resolver_persona_detalle("Ana Lopez Rojas", None, docs, contexto=["P1"], ctx_modulo=["Modulo A"])["nivel"] == "MODULO"


def test_dos_empatados_van_a_hitl_por_empate():
    docs = [{"id": 1, "nombre": "Ana Lopez Rojas", "ci": None}, {"id": 2, "nombre": "Ana Lopez Rojas", "ci": None}]
    r = resolver_persona_detalle("Ana Lopez Rojas", None, docs)
    assert r["resultado"] is None and r["motivo"] == "empate"


def test_cero_candidatos_motivo():
    assert resolver_persona_detalle("Zoe Quispe Mamani", None, DOC)["motivo"] == "sin_candidatos"


def test_un_solo_token_no_resuelve():
    assert resolver_persona("Rojas", None, DOC) is None


def test_un_correo_no_es_un_nombre():
    from pipeline.normalization.person_resolver import es_correo
    assert es_correo("persona.prueba@ejemplo.local") and not es_correo("Alan Huarca")
    assert resolver_persona_detalle("persona.prueba@ejemplo.local", None, DOC)["motivo"] == "correo"


def test_comentario_libre_no_parece_nombre_de_persona():
    from pipeline.normalization.person_resolver import parece_nombre_propio
    assert parece_nombre_propio("KAREN ULLOA") and parece_nombre_propio("Carla de la Vega") and parece_nombre_propio("Ing. Juan Pérez")
    assert not parece_nombre_propio("todo bien") and not parece_nombre_propio("Mas tiempo") and not parece_nombre_propio("5 Totalmente de acuerdo")


def test_nombre_partido_en_columnas_se_compone_y_likert_no_es_persona():
    from pipeline.normalization.person_resolver import componer_nombre_partido, es_etiqueta_likert
    c = componer_nombre_partido(["N°: 5.0", "APELLIDO PATERNO: CACERES", "APELLIDO MATERNO: VARGAS", "NOMBRES: RENE ALVARO"])
    assert c["nombre"] == "PAULA KAREN DIANA HERRERA" and c["partes"] == ["PAULA KAREN", "DIANA", "HERRERA"]
    assert componer_nombre_partido(["NOMBRE COMPLETO: Juan Perez"]) is None
    assert es_etiqueta_likert("5/Totalmente de acuerdo") and not es_etiqueta_likert("Maria Perez")
