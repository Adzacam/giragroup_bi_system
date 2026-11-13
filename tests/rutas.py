"""Rutas del proyecto para las pruebas, iguales en el equipo y en Docker.

En el equipo el código vive en monolito/ y microservicios/; en el contenedor pipeline, en /app/backend y /app/pipeline.
"""
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
CODIGO = RAIZ / "monolito" if (RAIZ / "monolito").is_dir() else RAIZ
BACKEND = CODIGO / "backend"
PIPELINE = CODIGO / "pipeline"
MICROSERVICIOS = RAIZ / "microservicios" if (RAIZ / "microservicios").is_dir() else RAIZ / "services"
