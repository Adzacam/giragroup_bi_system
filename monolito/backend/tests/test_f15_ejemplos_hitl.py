"""F15-1: conversor de correcciones humanas a ejemplos IOB2. SQLite en memoria; nombres inventados."""
import json
import sys
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services import beto_ejemplos_hitl as H  # noqa: E402
from scripts.preparar_corpus_robusto import clave_persona  # noqa: E402

RUTA_BETO = BACKEND_DIR.parent / "pipeline" / "semantic" / "beto_local"


def _contar_falso(tokens):
    return len(tokens) + 2


def _ent(label, token, fuente):
    return {"label": label, "token": token, "fuente_resolucion": fuente}


def _fila(i, accion, tipo, linea, ents, estado="RESUELTO_HUMANO", origen=1, valor=None):
    p = {"raw_line": linea, "entities": ents, "accion_aplicada": accion}
    if valor:
        p["valor_recibido"] = valor
    return {"id_staging": i, "tipo_entidad": tipo, "estado": estado, "texto_original": linea[:250],
            "mejor_candidato": None, "payload": p, "registro_origen_id": origen,
            "texto_plano": None, "n_filas": 1, "accion": accion}


L1 = "ESTUDIANTE: Zoraida Quintanilla Bermudo | PROGRAMA: Diplomado Inventado en Cosas | MODULO: Modulo 3"
E1 = [_ent("ESTUDIANTE", "Zoraida Quintanilla Bermudo", "BETO"),
      _ent("PROGRAMA", "Diplomado Inventado en Cosas", "ENCABEZADO"),
      _ent("MÓDULO", "Modulo 3", "FUZZY"), _ent("DOCUMENTO / CI", "123", "REGEX")]


def _conv(filas, contar=_contar_falso, pg=frozenset(), tg=frozenset(), td=frozenset()):
    return H.convertir_filas(filas, contar, set(pg), set(tg), set(td))


def test_conversion_iob2_valida_y_etiquetas():
    r = _conv([_fila(1, "VINCULAR_PERSONA", "ESTUDIANTE", L1, E1)])
    assert len(r["ejemplos"]) == 1 and not r["descartes"]
    e = r["ejemplos"][0]
    assert H.iob2_valido(e["tags"])
    assert {s["tipo"] for s in e["spans"]} == {"PER_ESTUDIANTE", "PROGRAMA", "MODULO"}
    assert e["tags"][e["tokens"].index("Zoraida")] == "B-PER_ESTUDIANTE"
    assert e["tags"][e["tokens"].index("Quintanilla")] == "I-PER_ESTUDIANTE"
    assert e["tags"][e["tokens"].index("ESTUDIANTE")] == "O"


def test_tabla_accion_etiqueta_y_acciones_excluidas():
    assert H.etiqueta_de_fila("VINCULAR_MODULO", "X") == "MODULO"
    assert H.etiqueta_de_fila("ASIGNAR_CANONICO", "PROGRAMA") == "PROGRAMA"
    assert H.etiqueta_de_fila("ASIGNAR_CANONICO", "ESTUDIANTE") is None
    assert H.etiqueta_de_fila("REGISTRAR_VARIANTE", "DOCENTE") == "PER_DOCENTE"
    for a in ("CORREGIR_CI", "CORREGIR_FECHA", "DESCARTAR", "ANULAR_VALOR", "CAMBIAR_FUENTE_PRIORITARIA"):
        assert a not in H.ACCION_ETIQUETA
    f = _fila(9, "CORREGIR_CI", "ESTUDIANTE", L1, E1)
    assert not H.es_elegible(f)
    assert not H.es_elegible(_fila(9, "VINCULAR_PERSONA", "ESTUDIANTE", L1, E1, estado="APROBACION_BLOQUE"))


def test_c1_1_cuadre_convertibles_mas_descartados_igual_elegibles():
    parcial = L1.replace("Zoraida Quintanilla Bermudo", "Ulises Mendaro Quispe")
    filas = [
        _fila(1, "VINCULAR_PERSONA", "ESTUDIANTE", L1, E1, origen=1),
        _fila(2, "VINCULAR_PERSONA", "ESTUDIANTE", parcial,  # otra entidad sin confirmar (BETO) -> parcial
              [_ent("ESTUDIANTE", "Ulises Mendaro Quispe", "BETO"), _ent("DOCENTE", "Dr. Nadie Inventado", "BETO")],
              origen=2),
        _fila(3, "ASIGNAR_CANONICO", "ESTUDIANTE", L1, E1, origen=3),  # tipo no ner
        _fila(4, "CORREGIR_CI", "ESTUDIANTE", L1, E1, origen=4),  # no elegible
    ]
    r = _conv(filas)
    assert r["elegibles"] == 3
    assert len(r["ejemplos"]) == 1 and r["ejemplos"][0]["ids_staging"] == [1]
    assert r["descartes"] == {2: "etiquetado_parcial", 3: "tipo_entidad_no_ner"}
    res = H.resumen_sin_texto(r, {"resueltas_total": 4, "por_estado": {}, "por_accion": {}})
    assert res["cuadra"] and res["convertibles_filas"] + res["descartados_filas"] == res["elegibles"]
    assert res["descartados_por_motivo"]["etiquetado_parcial"] == 1


def test_dos_correcciones_en_la_misma_linea_dan_un_solo_ejemplo():
    linea = "ESTUDIANTE: Brunilda Cacheda Lopo | DOCENTE: Facundo Tarrazo Meyes | MODULO: Modulo 9"
    ents = [_ent("ESTUDIANTE", "Brunilda Cacheda Lopo", "BETO"), _ent("DOCENTE", "Facundo Tarrazo Meyes", "BETO"),
            _ent("MODULO", "Modulo 9", "ENCABEZADO")]
    r = _conv([_fila(1, "VINCULAR_PERSONA", "ESTUDIANTE", linea, ents),
               _fila(2, "REGISTRAR_VARIANTE", "DOCENTE", linea, ents)])
    assert len(r["ejemplos"]) == 1 and sorted(r["ejemplos"][0]["ids_staging"]) == [1, 2]
    assert {s["tipo"] for s in r["ejemplos"][0]["spans"]} == {"PER_ESTUDIANTE", "PER_DOCENTE", "MODULO"}


def test_tramo_normalizado_sin_tildes_ni_mayusculas():
    linea = "NOMBRE ALUMNO: ÁNGELA PÍRRICA ZUMARÁN | Modulo 2"
    ents = [_ent("ESTUDIANTE", "angela pirrica zumaran", "BETO"), _ent("MODULO", "Modulo 2", "ENCABEZADO")]
    r = _conv([_fila(1, "VINCULAR_ESTUDIANTE", "ESTUDIANTE", linea, ents)])
    assert len(r["ejemplos"]) == 1
    assert r["ejemplos"][0]["spans"][0]["val"] == "ÁNGELA PÍRRICA ZUMARÁN"


def test_tramo_no_ubicable_y_sin_entidades():
    r = _conv([_fila(1, "VINCULAR_PERSONA", "ESTUDIANTE", "Linea sin el nombre", [_ent("ESTUDIANTE", "Xenia Ruvalcaba", "BETO")])])
    assert r["descartes"] == {1: "tramo_no_ubicable"}
    f = _fila(2, "VINCULAR_PERSONA", "ESTUDIANTE", L1, [])
    assert _conv([f])["descartes"] == {2: "sin_entidades_por_linea"}


def test_c1_2_sin_fuga_con_gold_y_dev_y_sin_duplicados():
    pg = {clave_persona("Zoraida Quintanilla Bermudo")}
    f = _fila(1, "VINCULAR_PERSONA", "ESTUDIANTE", L1, E1)
    assert _conv([f], pg=pg)["descartes"] == {1: "fuga_persona_gold"}
    assert _conv([f], tg={H.normalizar_texto(L1)})["descartes"] == {1: "fuga_texto_gold"}
    assert _conv([f], td={H.normalizar_texto(L1)})["descartes"] == {1: "fuga_texto_dev"}
    f2 = _fila(2, "VINCULAR_PERSONA", "ESTUDIANTE", L1.upper(), [dict(e, token=e["token"].upper()) for e in E1], origen=2)
    r = _conv([f, f2])
    assert len(r["ejemplos"]) == 1 and r["descartes"] == {2: "duplicado"}


def test_c1_3_mas_de_128_subpalabras_se_descarta_sin_truncar():
    f = _fila(1, "VINCULAR_PERSONA", "ESTUDIANTE", L1, E1)
    r = _conv([f], contar=lambda t: 129)
    assert r["descartes"] == {1: "mas_de_128_subpalabras"} and not r["ejemplos"]
    assert len(_conv([f], contar=lambda t: 128)["ejemplos"]) == 1


@pytest.mark.skipif(not (RUTA_BETO / "tokenizer.json").exists(), reason="sin beto_local")
def test_c1_3_con_el_tokenizer_real_de_beto_local():
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(str(RUTA_BETO), local_files_only=True)

    def contar(t):
        return len(tok(list(t), is_split_into_words=True, add_special_tokens=True)["input_ids"])
    largo = "ESTUDIANTE: Zoraida Quintanilla Bermudo | PROGRAMA: " + " ".join(["Inventadisimo"] * 60)
    ents = [_ent("ESTUDIANTE", "Zoraida Quintanilla Bermudo", "BETO")]
    assert _conv([_fila(1, "VINCULAR_PERSONA", "ESTUDIANTE", largo, ents)], contar=contar)["descartes"] == {1: "mas_de_128_subpalabras"}
    assert len(_conv([_fila(2, "VINCULAR_PERSONA", "ESTUDIANTE", L1, E1)], contar=contar)["ejemplos"]) == 1


def test_iob2_validador():
    assert H.iob2_valido(["O", "B-PROGRAMA", "I-PROGRAMA", "O"])
    assert not H.iob2_valido(["O", "I-PROGRAMA"])
    assert not H.iob2_valido(["B-MODULO", "I-PROGRAMA"])


def test_ejemplos_nuevos_y_umbral(monkeypatch):
    r = _conv([_fila(1, "VINCULAR_PERSONA", "ESTUDIANTE", L1, E1)])
    assert H.contar_ejemplos_nuevos(r["ejemplos"], []) == 1
    assert H.contar_ejemplos_nuevos(r["ejemplos"], [1]) == 0
    monkeypatch.setenv("BETO_REENTRENAR_MINIMO", "1")
    assert H.resumen_sin_texto(r, {})["habilita_entrenar"] is True
    monkeypatch.setenv("BETO_REENTRENAR_MINIMO", "2")
    assert H.resumen_sin_texto(r, {})["habilita_entrenar"] is False


def test_c1_4_el_resumen_no_contiene_texto_ni_nombres():
    r = _conv([_fila(1, "VINCULAR_PERSONA", "ESTUDIANTE", L1, E1)])
    s = json.dumps(H.resumen_sin_texto(r, {"resueltas_total": 1}), ensure_ascii=False)
    for pieza in ("Zoraida", "Quintanilla", "Diplomado", "Modulo 3", "ESTUDIANTE:"):
        assert pieza not in s
    assert "ids_staging_convertibles" in s and "conjunto_sha256" in s


def test_lectura_desde_sqlite_y_conversion_de_extremo_a_extremo():
    eng = create_engine("sqlite://")
    with eng.begin() as c:
        c.execute(text("CREATE TABLE staging_registros_crudos (id INTEGER PRIMARY KEY, texto_plano TEXT, n_filas INTEGER)"))
        c.execute(text("CREATE TABLE stg_entidad_no_resuelta (id_staging INTEGER PRIMARY KEY, tipo_entidad TEXT, "
                       "estado_resolucion TEXT, texto_original TEXT, mejor_candidato TEXT, payload_json TEXT, "
                       "registro_origen_id INTEGER, resuelto BOOLEAN)"))
        c.execute(text("INSERT INTO staging_registros_crudos VALUES (1, NULL, 1)"))
        p = json.dumps({"raw_line": L1, "entities": E1, "accion_aplicada": "VINCULAR_PERSONA"})
        c.execute(text("INSERT INTO stg_entidad_no_resuelta VALUES (10,'ESTUDIANTE','RESUELTO_HUMANO',:t,NULL,:p,1,1)"), {"t": L1, "p": p})
        c.execute(text("INSERT INTO stg_entidad_no_resuelta VALUES (11,'ESTUDIANTE','PENDIENTE',:t,NULL,:p,1,0)"), {"t": L1, "p": p})
        c.execute(text("INSERT INTO stg_entidad_no_resuelta VALUES (12,'RUIDO','DESCARTADO',:t,NULL,'{\"descarte\":\"RUIDO\"}',1,1)"), {"t": L1})
    with Session(eng) as db:
        filas, resumen = H.leer_filas_resueltas(db)
    assert resumen["resueltas_total"] == 2 and resumen["por_estado"] == {"RESUELTO_HUMANO": 1, "DESCARTADO": 1}
    r = _conv(filas)
    assert len(r["ejemplos"]) == 1 and r["ejemplos"][0]["ids_staging"] == [10]
    assert H.resumen_sin_texto(r, resumen)["cuadra"]
