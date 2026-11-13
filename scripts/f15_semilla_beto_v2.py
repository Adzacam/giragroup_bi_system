"""F15-2: carga la fila semilla `beto-v2` en app.beto_modelo_version desde monolito/pipeline/semantic/referencia_beto_v2/.

Fuentes: f3r_ablacion.json (filas[4].f1), f3r_matriz_confusion.json (por clase), f1_training_info.json (ficha).
Idempotente (ON CONFLICT DO NOTHING). Uso: DATABASE_URL=<copia> python scripts/f15_semilla_beto_v2.py
Por seguridad solo escribe en el puerto 55432 (copia tmpfs) salvo --permitir-otra-base.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path

import psycopg2
from psycopg2.extras import Json

ROOT = Path(__file__).resolve().parent.parent
CODIGO = ROOT / "monolito" if (ROOT / "monolito").is_dir() else ROOT  # carpeta con pipeline/ y backend/
MED = CODIGO / "pipeline" / "semantic" / "referencia_beto_v2"
RUTA_MODELO = "pipeline/semantic/beto_local"


def cargar(nombre):
    return json.loads((MED / nombre).read_text(encoding="utf-8"))


def construir_fila():
    abl = cargar("f3r_ablacion.json")["filas"][4]
    mat = cargar("f3r_matriz_confusion.json")
    ficha = cargar("f1_training_info.json")
    sha = ficha["sha256"]["model.safetensors"]
    real = hashlib.sha256((CODIGO / RUTA_MODELO / "model.safetensors").read_bytes()).hexdigest()
    if real != sha:
        raise SystemExit(f"sha256 de beto_local ({real}) distinto al de la ficha ({sha})")
    f1 = round(float(abl["f1"]), 6)
    return {
        "version": "beto-v2", "estado": "PROMOVIDA", "activo": True, "es_version_tesis": True,
        "ruta_modelo": RUTA_MODELO, "sha256_modelo": sha, "modelo_base": ficha["model_base"],
        "n_train_base": ficha["train_size"],
        "n_ejemplos_hitl": 0,
        "hiperparametros": Json({k: ficha[k] for k in (
            "epochs", "learning_rate", "weight_decay", "batch_size", "max_length", "seed")}),
        "epoch_history": Json(ficha.get("epoch_history")),
        "best_epoch": ficha["best_epoch"], "best_dev_f1": ficha["best_dev_f1"],
        "f1_gold_estricto": f1,
        "metricas": Json({
            "gold_510_estricto": {k: abl[k] for k in ("tp", "fp", "fn", "support", "predicted", "precision", "recall", "f1")},
            "por_tipo_estricto": mat["por_tipo_estricto"],
            "f1_relajado_por_tipo": mat["f1_relajado_por_tipo"],
        }),
        "puerta": Json({"pasa": True, "motivos": ["version de la tesis (semilla)"], "umbral": 0.85}),
        "fuente_metricas": "pipeline/semantic/referencia_beto_v2/f3r_ablacion.json -> filas.4 ; pipeline/semantic/referencia_beto_v2/f3r_matriz_confusion.json ; pipeline/semantic/referencia_beto_v2/f1_training_info.json",
        "creado_por": "f15_semilla_beto_v2",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--permitir-otra-base", action="store_true")
    a = ap.parse_args()
    url = os.environ["DATABASE_URL"].replace("postgresql+psycopg2://", "postgresql://")
    if "55432" not in url and not a.permitir_otra_base:
        raise SystemExit("DATABASE_URL no es la copia tmpfs (:55432); abortado")
    fila = construir_fila()
    cols = ", ".join(fila)
    marc = ", ".join(f"%({c})s" for c in fila)
    with psycopg2.connect(url) as con, con.cursor() as cur:
        cur.execute(f"INSERT INTO app.beto_modelo_version ({cols}) VALUES ({marc}) ON CONFLICT (version) DO NOTHING", fila)
        print("insertadas:", cur.rowcount)


if __name__ == "__main__":
    main()
