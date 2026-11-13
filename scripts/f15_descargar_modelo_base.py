"""F15-3: descarga UNA vez el modelo base de BETO a la cache persistente de Hugging Face y registra su sha.

El reentrenamiento corre con HF_HUB_OFFLINE=1, asi que el modelo base debe estar en HF_HOME (en el contenedor
`pipeline`: /app/output/hf_cache, volumen ./output). Solo descarga lo que usa transformers para PyTorch.

    docker run --rm -v "$PWD:/app" -w /app -e HF_HOME=/app/output/hf_cache -e PYTHONPATH=/app \
        giragroup_bi_system-pipeline python scripts/f15_descargar_modelo_base.py --salida docs/mediciones/f15_modelo_base.json
    ... --verificar    # no usa la red: solo comprueba que ya esta en la cache y registra su sha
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
MODELO_BASE = "dccuchile/bert-base-spanish-wwm-cased"
PATRONES = ["*.json", "*.txt", "*.safetensors", "pytorch_model.bin"]  # sin pesos TF/Flax


def sha256_archivo(ruta: Path) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--salida", required=True, help="JSON con revision, archivos y sha256")
    ap.add_argument("--verificar", action="store_true", help="no descarga: solo verifica la cache local")
    a = ap.parse_args(argv)

    from huggingface_hub import snapshot_download
    try:
        ruta = Path(snapshot_download(MODELO_BASE, allow_patterns=PATRONES, local_files_only=a.verificar))
    except Exception as e:  # noqa: BLE001
        print(f"No se pudo {'verificar' if a.verificar else 'descargar'} {MODELO_BASE}: {type(e).__name__}: {e}", file=sys.stderr)
        return 1
    archivos = {p.name: {"sha256": sha256_archivo(p.resolve()), "bytes": p.resolve().stat().st_size}
                for p in sorted(ruta.iterdir()) if p.is_file() or p.is_symlink()}
    pesos = [n for n in archivos if n in ("model.safetensors", "pytorch_model.bin")]
    doc = {
        "modelo_base": MODELO_BASE,
        "revision": ruta.name,
        "modo": "verificar (sin red)" if a.verificar else "descarga",
        "HF_HOME": os.environ.get("HF_HOME"),
        "ruta_snapshot": str(ruta),
        "archivos": archivos,
        "tiene_pesos": bool(pesos),
        "fecha": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    destino = Path(a.salida)
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_text(json.dumps(doc, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({k: doc[k] for k in ("modelo_base", "revision", "modo", "tiene_pesos")}, ensure_ascii=False))
    return 0 if pesos else 1


if __name__ == "__main__":
    raise SystemExit(main())
