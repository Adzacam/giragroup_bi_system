"""
pipeline/normalization/fk_resolver.py
--------------------------------------
Resolución y validación inteligente de llaves foráneas (CI / Nombre) (GIRA-50).
Implementa la máquina de estados A/B/C:
- Estado A: CI presente y sintácticamente válido -> Enlace directo.
- Estado B: CI ausente/corrupto -> Búsqueda difusa por Nombre Completo en TBL_INSCRITOS.
- Estado C: No resuelto -> Asignación de CI sintético temporal 'TEMP-CI-XXXX' y auditoría.
"""

import hashlib
import os
import re
from pathlib import Path
from typing import Dict, Any, Optional

import pandas as pd
from pipeline.config import DATA_DIR, UMBRAL_CONFIANZA_ALTO, UMBRAL_CONFIANZA_BAJO, PATRON_CI_BOLIVIA
from pipeline.normalization.catalog_repository import obtener_catalogo_repositorio
from pipeline.normalization.fuzzy_normalizer import FuzzyNormalizer


_PADRON_CACHE: dict = {}


class FKResolver:
    """
    Resolvedor de llaves foráneas de estudiantes y participantes.
    Mantiene en memoria el padrón canónico de TBL_INSCRITOS para rescate de CI por nombre.
    """

    def __init__(self, ruta_inscritos: Optional[Path] = None):
        env_padron = os.getenv("PADRON_INSCRITOS_PATH")
        self.ruta_inscritos = Path(ruta_inscritos) if ruta_inscritos else (Path(env_padron) if env_padron else None)
        self.padron_nombres: Dict[str, str] = {}  # nombre_limpio -> ci
        self.nombres_originales: Dict[str, str] = {}  # nombre_limpio -> nombre_original
        if self.ruta_inscritos is None:
            return
        # El padrón (15 mil filas de un xlsx) se leía en cada /pipeline/process (~3 s por archivo): se reutiliza mientras
        # el archivo no cambie (ruta + fecha de modificación + tamaño)
        try:
            st = self.ruta_inscritos.stat()
            clave = (str(self.ruta_inscritos), st.st_mtime_ns, st.st_size)
        except OSError:
            clave = None
        if clave is not None and clave in _PADRON_CACHE:
            self.padron_nombres, self.nombres_originales = _PADRON_CACHE[clave]
            return
        self._cargar_padron()
        if clave is not None:
            _PADRON_CACHE.clear()
            _PADRON_CACHE[clave] = (self.padron_nombres, self.nombres_originales)

    def _cargar_padron(self):
        """Carga el padrón de TBL_INSCRITOS en memoria mapeando nombre a CI."""
        if not self.ruta_inscritos.exists():
            return

        try:
            df = pd.read_excel(self.ruta_inscritos, dtype=str)
            repo = obtener_catalogo_repositorio()
            sinonimos_ci = {s.upper() for s in (repo.sinonimos_campo("ci") if hasattr(repo, "sinonimos_campo") else ())}
            col_ci = next((c for c in df.columns if str(c).strip().upper() in sinonimos_ci), None)
            nombres = self._nombres_del_padron(df)

            if col_ci and nombres is not None:
                for ci_raw, nom_raw in zip(df[col_ci], nombres):
                    ci_val = self.limpiar_ci(ci_raw)
                    nom_val = " ".join(str(nom_raw).split()) if isinstance(nom_raw, str) else ""
                    if ci_val and nom_val:
                        nom_limpio = FuzzyNormalizer.limpiar_nombre(nom_val)
                        if nom_limpio and nom_limpio not in self.padron_nombres:
                            self.padron_nombres[nom_limpio] = ci_val
                            self.nombres_originales[nom_limpio] = nom_val
        except Exception as e:
            # Fallback tolerante si no se puede abrir el Excel en el entorno
            pass

    @staticmethod
    def _nombres_del_padron(df: pd.DataFrame) -> Optional[pd.Series]:
        """
        Nombre del inscrito por fila. TBL_INSCRITOS lo trae en NOMBRES + PATERNO + MATERNO; si no,
        se usa una columna de nombre completo. Nunca columnas como 'NOMBRE DEL PROGRAMA'.
        """
        cols = {str(c).strip().upper(): c for c in df.columns}
        if "NOMBRES" in cols:
            partes = [cols[k] for k in ("NOMBRES", "PATERNO", "APELLIDO PATERNO", "MATERNO", "APELLIDO MATERNO") if k in cols]
            return df[partes].fillna("").astype(str).agg(" ".join, axis=1).str.strip()
        for clave in ("NOMBRE COMPLETO", "NOMBRES Y APELLIDOS", "APELLIDOS Y NOMBRES", "ESTUDIANTE", "POSTULANTE"):
            if clave in cols:
                return df[cols[clave]]
        return None

    @staticmethod
    def limpiar_ci(ci_raw: Any) -> Optional[str]:
        """
        Normaliza el formato del CI: elimina puntos, espacios y convierte a mayúsculas.
        Verifica que cumpla con el estándar de longitud y caracteres de CI boliviano.
        """
        if ci_raw is None:
            return None
        txt = str(ci_raw).strip()
        if not txt or txt.lower() in ("nan", "none", "null", "0", "-", "."):
            return None

        # Si termina en .0 por conversión de float
        if txt.endswith(".0"):
            txt = txt[:-2]

        # Eliminar puntos de miles comunes (ej. 4.859.201 -> 4859201)
        txt = txt.replace(".", "").replace(" ", "").upper()

        if PATRON_CI_BOLIVIA.match(txt):
            return txt

        # Si contiene dígitos válidos entre 5 y 9 dígitos
        m = re.search(r'\b(\d{5,9}(?:-[0-9A-Z]{1,3})?)\b', txt)
        if m:
            return m.group(1)

        return None

    @staticmethod
    def generar_ci_sintetico(nombre: str) -> str:
        """
        Genera un identificador sintético determinista para registros sin CI:
        TEMP-CI-<HASH-8-CHARS>.
        """
        semilla = FuzzyNormalizer.limpiar_nombre(nombre or "DESCONOCIDO")
        hash_digest = hashlib.md5(semilla.encode("utf-8")).hexdigest()[:8].upper()
        return f"TEMP-CI-{hash_digest}"

    def resolver_estudiante(
        self,
        nombre: Optional[str] = None,
        ci_candidato: Optional[str] = None,
        umbral_minimo: float = UMBRAL_CONFIANZA_ALTO
    ) -> Dict[str, Any]:
        """
        Máquina de estados para resolver la llave del estudiante:
        - Estado A: CI válido directo.
        - Estado B: CI ausente -> rescate por nombre en padrón de inscritos.
        - Estado C: No resuelto -> generación de CI temporal y auditoría.
        """
        nombre_str = (nombre or "").strip()

        # ─── ESTADO A: CI Presente y Válido ──────────────────────────────────
        ci_limpio = self.limpiar_ci(ci_candidato)
        if ci_limpio:
            return {
                "ci": ci_limpio,
                "fk_estado": "A",
                "estado_resolucion": "ESTADO_A_CI_VALIDO",
                "score": 1.0,
                "es_sintetico": False,
                "requiere_auditoria": False,
                "nombre_resuelto": nombre_str
            }

        # ─── ESTADO B: CI Ausente / Inválido -> Búsqueda por Nombre en Padrón ─
        if nombre_str and self.padron_nombres:
            n_limpio = FuzzyNormalizer.limpiar_nombre(nombre_str)

            # 1. Búsqueda exacta en padrón
            if n_limpio in self.padron_nombres:
                return {
                    "ci": self.padron_nombres[n_limpio],
                    "fk_estado": "B",
                    "estado_resolucion": "ESTADO_B_CI_HEREDADO_EXACTO",
                    "score": 1.0,
                    "es_sintetico": False,
                    "requiere_auditoria": False,
                    "nombre_resuelto": self.nombres_originales.get(n_limpio, nombre_str)
                }

            # 2. Búsqueda difusa en padrón con RapidFuzz
            mejor = FuzzyNormalizer.buscar_mejor_coincidencia(
                nombre_str,
                list(self.padron_nombres.keys()),
                umbral_minimo=umbral_minimo,
                metodo="token_sort"
            )
            if mejor:
                nom_padron_match, score = mejor
                return {
                    "ci": self.padron_nombres[nom_padron_match],
                    "fk_estado": "B",
                    "estado_resolucion": "ESTADO_B_CI_HEREDADO_FUZZY",
                    "score": score,
                    "es_sintetico": False,
                    "requiere_auditoria": False,
                    "nombre_resuelto": self.nombres_originales.get(nom_padron_match, nombre_str)
                }

        # ─── ESTADO C: No Resuelto -> Generación Sintética y Flag Auditoría ──
        ci_sintetico = self.generar_ci_sintetico(nombre_str)
        return {
            "ci": ci_sintetico,
            "fk_estado": "C",
            "estado_resolucion": "ESTADO_C_NO_RESUELTO_SINTETICO",
            "score": UMBRAL_CONFIANZA_BAJO,
            "es_sintetico": True,
            "requiere_auditoria": True,
            "nombre_resuelto": nombre_str
        }
