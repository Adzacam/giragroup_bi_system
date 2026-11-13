"""F15-1: inventario de ejemplos HITL (solo conteos, ids de staging y sha256; nunca texto ni nombres).

    DATABASE_URL=<copia tmpfs> python -m scripts.f15_inventario_ejemplos --salida docs/mediciones/f15_ejemplos_inventario.json

Aborta si DATABASE_URL apunta a la base viva (giragroup_db o el puerto 5432). SOLO lectura (SELECT).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
CODIGO = RAIZ / "monolito" if (RAIZ / "monolito").is_dir() else RAIZ  # carpeta con pipeline/ y backend/
for _p in (RAIZ, CODIGO, CODIGO / "backend"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from scripts.preparar_corpus_robusto import clave_persona, leer_jsonl, sha256_archivo  # noqa: E402
from services import beto_ejemplos_hitl as H  # noqa: E402


def _cargar_referencias(gold: Path, dev: Path):
    g = leer_jsonl(gold)
    d = leer_jsonl(dev)
    personas = {clave_persona(s["val"]) for r in g for s in r["spans"] if s["tipo"].startswith("PER_")}
    return personas, {H.normalizar_texto(r["texto"]) for r in g}, {H.normalizar_texto(r["texto"]) for r in d}


def _contador(ruta_modelo: Path):
    try:
        from transformers import AutoTokenizer
    except ImportError:  # imagen api: solo `tokenizers`, mismo tokenizer.json de beto_local
        from tokenizers import Tokenizer
        tk = Tokenizer.from_file(str(Path(ruta_modelo) / "tokenizer.json"))
        tk.no_padding()
        tk.no_truncation()

        def contar_tk(tokens):
            return len(tk.encode(list(tokens), is_pretokenized=True, add_special_tokens=True).ids)
        return contar_tk
    tok = AutoTokenizer.from_pretrained(str(ruta_modelo), local_files_only=True)

    def contar(tokens):
        return len(tok(list(tokens), is_split_into_words=True, add_special_tokens=True)["input_ids"])
    return contar


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--salida", required=True)
    ap.add_argument("--gold", default=str(RAIZ / "data" / "test_gold_real.jsonl"))
    ap.add_argument("--dev", default=str(RAIZ / "data" / "dev_robusto.jsonl"))
    ap.add_argument("--modelo", default=str(CODIGO / "pipeline" / "semantic" / "beto_local"))
    a = ap.parse_args(argv)

    url = os.environ.get("DATABASE_URL", "")
    if not url:
        print("Falta DATABASE_URL (usa la copia tmpfs, nunca la viva).", file=sys.stderr)
        return 2
    u = make_url(url)
    if u.database == "giragroup_db" or u.port == 5432 or u.host == "db":
        print("DATABASE_URL apunta a la base viva: abortado.", file=sys.stderr)
        return 2

    personas, t_gold, t_dev = _cargar_referencias(Path(a.gold), Path(a.dev))
    contar = _contador(Path(a.modelo))
    eng = create_engine(url)
    with Session(eng) as db:
        filas, resumen_filas = H.leer_filas_resueltas(db)
    res = H.convertir_filas(filas, contar, personas, t_gold, t_dev)
    salida = H.resumen_sin_texto(res, resumen_filas, ids_entrenados=[])

    ej = res["ejemplos"]
    salida["verificaciones"] = {
        "c1_2_ejemplos_con_persona_gold": sum(
            1 for e in ej if {clave_persona(s["val"]) for s in e["spans"] if s["tipo"].startswith("PER_")} & personas),
        "c1_2_ejemplos_con_texto_gold": sum(1 for e in ej if H.normalizar_texto(e["texto"]) in t_gold),
        "c1_2_ejemplos_con_texto_dev": sum(1 for e in ej if H.normalizar_texto(e["texto"]) in t_dev),
        "c1_3_ejemplos_iob2_invalido": sum(1 for e in ej if not H.iob2_valido(e["tags"])),
        "c1_3_ejemplos_sobre_128_subpalabras": sum(1 for e in ej if contar(e["tokens"]) > H.MAX_SUBPALABRAS),
        "c1_3_max_subpalabras": max((contar(e["tokens"]) for e in ej), default=0),
    }
    salida = {
        "fase": "F15-1",
        "tipo": "inventario_ejemplos_hitl_sin_texto",
        "fecha_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "base": {"nombre": u.database, "puerto": u.port, "acceso": "SELECT unicamente"},
        "tabla_accion_etiqueta": H.ACCION_ETIQUETA,
        "fuentes_confirmadas": sorted(H.FUENTES_CONFIRMADAS),
        "max_subpalabras": H.MAX_SUBPALABRAS,
        "entradas_sha256": {
            "gold_510": sha256_archivo(Path(a.gold)), "dev": sha256_archivo(Path(a.dev)),
            "tokenizer_json": hashlib.sha256((Path(a.modelo) / "tokenizer.json").read_bytes()).hexdigest(),
        },
        "nota": "ids_entrenados de la version activa = vacio (beto-v2 no usa ejemplos HITL; F15-2 lo registra).",
        **salida,
    }
    Path(a.salida).parent.mkdir(parents=True, exist_ok=True)
    Path(a.salida).write_text(json.dumps(salida, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"escrito {a.salida}: elegibles={salida['elegibles']} convertibles={salida['convertibles_filas']} "
          f"descartados={salida['descartados_filas']} ejemplos={salida['ejemplos']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
