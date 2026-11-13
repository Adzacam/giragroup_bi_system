"""
backend/services/dw_loader.py
------------------------------
Servicio de Carga al Data Warehouse con Resolución Dimensional de Llaves Foráneas.
Resuelve FKs (Estudiante, Docente, Módulo, Tiempo) contra las dimensiones del DW,
persiste los hechos (académicos y financieros) ruteando determinísticamente por
dim_origen_documental.tipo_fuente, y deriva entidades no resueltas (Estado C)
a la tabla stg_entidad_no_resuelta para gobernanza y revisión asistida.
"""

from core.plural import plural
import json
import logging
import os
import re
import unicodedata
from datetime import datetime, date
from pathlib import Path
from typing import Callable, Dict, Any, Optional, Tuple, List
from sqlalchemy.orm import Session
from sqlalchemy import select, func, text, null

from models.dim_estudiante import DimEstudiante
from models.dim_docente import DimDocente
from models.dim_modulo import DimModulo
from models.dim_tiempo import DimTiempo
from models.dim_origen import DimOrigenDocumental
from models.dim_categoria_financiera import DimCategoriaFinanciera
from models.fact_rendimiento import FactRendimientoAcademico
from models.fact_financiero import FactSituacionFinanciera
from models.fact_costo_programa import FactCostoPrograma
from models.bridge_modulo_docente import BridgeModuloDocente
from models.fact_techo_convenio import FactTechoConvenio
from models.fact_planificacion import FactPlanificacionPrograma
from models.dim_meta import DimMeta
from models.log_inconsistencia import LogInconsistencia
from models.staging_entidad import StagingEntidadNoResuelta, generar_id_homonimo
from models.catalogos import CatInstitucion
from services.catalog_service import modulos_locales_por_oferta, programa_por_oferta
from services.programa_normalizador import (
    candidato_modulo, clave_nombre, codigo_dimension, codigo_modulo, es_invalido,
    normalizar_campos_modulo, partes_pos,
)
from core.esquema_opcional import valores_si_existen
from pipeline.config import NOTA_APROBACION
try:
    from models.fact_evaluacion import FactEvaluacionDocente
    from models.fact_rentabilidad import FactRentabilidad
    from models.fact_marketing import FactMarketing
except ImportError:
    try:
        from backend.models.fact_evaluacion import FactEvaluacionDocente
        from backend.models.fact_rentabilidad import FactRentabilidad
        from backend.models.fact_marketing import FactMarketing
    except ImportError:
        FactEvaluacionDocente = None
        FactRentabilidad = None
        FactMarketing = None

logger = logging.getLogger("dw_loader")

# Respuestas de evaluación diferidas que se acumulan en memoria antes de escribirlas en la misma transacción
# (F3W, bloqueo de la consolidación del lote de 10 libros por falta de memoria del proceso de la API)
LIMITE_EVAL_DIFERIDAS = 50000

MESES_ES = {
    1: "Enero", 2: "Febrero", 3: "Marzo", 4: "Abril",
    5: "Mayo", 6: "Junio", 7: "Julio", 8: "Agosto",
    9: "Septiembre", 10: "Octubre", 11: "Noviembre", 12: "Diciembre"
}

DIAS_ES = {
    1: "Lunes", 2: "Martes", 3: "Miércoles", 4: "Jueves",
    5: "Viernes", 6: "Sábado", 7: "Domingo"
}


def normalizar_ci(ci_raw: Optional[str]) -> Tuple[Optional[str], Optional[str]]:
    """
    Extrae (ci_numero, ci_complemento) a partir de un CI crudo.
    Ejemplo: '4892019 LP' -> ('4892019', 'LP'), '4892019' -> ('4892019', None).
    """
    if not ci_raw:
        return None, None
    clean = ci_raw.strip().upper()
    if clean.startswith("TEMP") or "TEMP-CI" in clean:
        return None, None
    parts = re.split(r"[\s\-]+", clean)
    digits = re.sub(r"[^0-9]", "", parts[0]) if parts else ""
    if not digits:
        m = re.search(r"\d{5,12}", clean)
        digits = m.group(0) if m else ""
    if not digits:
        return None, None
    comp = " ".join(parts[1:]).strip()[:10] if len(parts) > 1 else None
    return digits, comp or None


def normalizar_nota_base_100(nota_val: Optional[Any], tipo_escala: Optional[str]) -> Optional[float]:
    """
    Normaliza una calificación a escala base 0-100 según tipo_escala:
    - DECIMAL_10 -> x10
    - VIGESIMAL_20 -> x5
    - CENTESIMAL_100 (o None) -> x1
    """
    if nota_val is None or nota_val == "":
        return None
    try:
        n = float(nota_val)
    except (ValueError, TypeError):
        return None
    escala = (tipo_escala or "CENTESIMAL_100").upper().strip()
    if escala == "DECIMAL_10" and n <= 10.0:
        return round(n * 10.0, 2)
    if escala == "VIGESIMAL_20" and n <= 20.0:
        return round(n * 5.0, 2)
    return round(n, 2)


def calcular_tipo_alerta_financiera(cuotas_impagas: Optional[int]) -> str:
    """
    Regla determinista de alerta de mora (#9):
    - cuotas_impagas >= 2 -> 'RIESGO_CARTERA'
    - cuotas_impagas == 1 -> 'MORA_TEMPRANA'
    - cuotas_impagas == 0 -> 'NORMAL'
    """
    from services.regla_mora import es_mora
    c = int(cuotas_impagas or 0)
    if es_mora(c):   # DA3: el mismo umbral que las vistas bi y los KPI
        return "RIESGO_CARTERA"
    if c >= 1:
        return "MORA_TEMPRANA"
    return "NORMAL"


def fusionar_hechos_financieros(previo: Dict[str, Any], nuevo: Dict[str, Any]) -> Dict[str, Any]:
    """
    FU-L2: dos hechos financieros con la misma clave única (estudiante, módulo, día) en una carga.
    - lo pagado se suma (un pago mensual que cae el mismo día que la situación de la fila, o dos filas
      del mismo estudiante y programa que pagan el mismo mes);
    - la deuda, las cuotas, los días y el estado de la fuente: gana el valor no nulo del hecho nuevo; si el
      nuevo no los trae (un pago), se conservan los del previo;
    - estado_cartera y tipo_alerta se recalculan con DA3 sobre las cuotas resultantes.
    """
    from services.regla_mora import estado_cartera_da3
    out = dict(previo)
    for c, v in nuevo.items():
        if c == "monto_pagado":
            out[c] = round(float(previo.get(c) or 0.0) + float(v or 0.0), 2)
        elif c == "concepto":
            # el rótulo de la situación manda sobre el del pago
            out[c] = previo.get(c) if previo.get(c) == "SITUACION_CARTERA" else (v or previo.get(c))
        elif c in ("monto_deuda", "cuotas_impagas", "dias_mora", "estado_cartera_fuente", "id_modulo", "id_documento"):
            if v is not None:
                out[c] = v
        elif c == "requiere_revision":
            out[c] = bool(previo.get(c)) or bool(v)
        else:
            out[c] = v
    out["estado_cartera"] = estado_cartera_da3(out.get("cuotas_impagas"))
    out["tipo_alerta"] = None if out.get("cuotas_impagas") is None else calcular_tipo_alerta_financiera(out["cuotas_impagas"])
    return out


# Títulos y grados que acompañan al nombre del docente ('Fabian Mendivil Mgr.', 'Lic. Ana Pérez'): no son parte
# del nombre; sin quitarlos, la misma persona queda como dos docentes
_TITULOS_GRADO = {
    "MGR": "Magister", "MG": "Magister", "MSC": "Magister", "MAGISTER": "Magister", "MBA": "Magister",
    "DR": "Doctor", "DRA": "Doctor", "PHD": "Doctor", "DOCTOR": "Doctor",
    "LIC": "Licenciado", "LICDA": "Licenciado", "LICENCIADO": "Licenciado", "LICENCIADA": "Licenciado",
    "ING": "Ingeniero", "INGENIERO": "Ingeniero", "INGENIERA": "Ingeniero",
    "ARQ": "Arquitecto", "ABG": "Abogado", "ABOG": "Abogado",
    "MGT": "Magister", "ESP": "Especialista", "ECO": "Economista", "AUD": "Auditor",
    "CONT": "Contador", "CAP": "Capitan", "CNL": "Coronel", "MPM": "Magister", "INVITADO": None,
}
_RE_PARENTESIS = re.compile(r"\([^)]*\)")


def separar_grado(nombre: Optional[str]) -> Tuple[Optional[str], Optional[str]]:
    """'Fabian Mendivil Mgr.' -> ('Hugo Beatriz', 'Magister'). Quita títulos al inicio o al final."""
    if not nombre:
        return nombre, None
    # 'Sergio Julio (La Vargas)' -> 'Ana Quiroz'; 'A / B' (dos docentes) -> 'A'; 'Abog.Ing. X' -> 'Abog. Ing. X'
    texto = _RE_PARENTESIS.sub(" ", nombre).split(" / ")[0]
    texto = re.sub(r"\.(?=[A-Za-zÁÉÍÓÚÑáéíóúñ])", ". ", texto).replace(" - ", " ")
    texto = re.sub(r"\bM\.?\s*Sc\b\.?", "MSc", texto, flags=re.I)
    tokens = [t.strip(".,;:-\"'") for t in texto.replace(",", " ").split()]
    tokens = [t for t in tokens if t]
    grado = None

    def _clave(t: str) -> str:
        return t.replace(".", "").upper()

    while tokens and _clave(tokens[0]) in _TITULOS_GRADO:
        titulo = _TITULOS_GRADO[_clave(tokens.pop(0))]  # pop siempre, aunque ya haya grado
        grado = grado or titulo
    while tokens and _clave(tokens[-1]) in _TITULOS_GRADO:
        titulo = _TITULOS_GRADO[_clave(tokens.pop())]
        grado = grado or titulo
    return (" ".join(tokens) or None), grado


def es_nombre_persona(nombre: Optional[str]) -> bool:
    """
    Al menos dos palabras con letras ('Claudia Heredia'). Descarta valores que no son personas y que llegaban a
    dim_docente desde columnas mal alineadas: una sola palabra ('AFEDES', 'España') o una tira de siglas en
    mayúsculas ('MIGUEL ORTIZ SOFIA NATALIA CASTRO'). Un nombre real en mayúsculas ('JUAN PEREZ') sí pasa.
    """
    palabras = [t for t in (nombre or "").split() if re.search(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]{2,}", t)]
    if len(palabras) < 2:
        return False
    siglas = (len(palabras) >= 5 and all(t.isupper() for t in palabras)
              and sum(len(t) for t in palabras) / len(palabras) <= 4)
    return not siglas


def _tokens_nombre(nombre: str) -> set:
    sin_tildes = "".join(c for c in unicodedata.normalize("NFD", nombre or "") if unicodedata.category(c) != "Mn")
    return set(sin_tildes.upper().split())


def _es_nombre_incompleto(guardado: str, entrante: str) -> bool:
    """True si el nombre guardado es un subconjunto estricto del entrante ('ROBERTO JOSE' ⊂ 'ROBERTO JOSE VARGAS')."""
    t_guardado, t_entrante = _tokens_nombre(guardado), _tokens_nombre(entrante)
    return bool(t_guardado) and t_guardado < t_entrante


def _es_variante_de_nombre(guardado: str, entrante: str) -> bool:
    """Misma persona con distinta escritura: placeholder de la dimensión ('Estudiante CI 123') o token_set_ratio >= 85 tras
    normalizar y quitar títulos, con al menos un apellido/nombre (token de 3+ letras) en común."""
    from rapidfuzz import fuzz
    from pipeline.normalization.person_resolver import quitar_titulos, _tokens
    if re.match(r"^\s*estudiante\s+ci\b", guardado or "", re.I) or re.match(r"^\s*estudiante\s+ci\b", entrante or "", re.I):
        return True  # un lado es el marcador generado desde la CI: no trae otro nombre con el que discrepar
    a, b = quitar_titulos(guardado or ""), quitar_titulos(entrante or "")
    return bool(set(_tokens(a)) & set(_tokens(b))) and fuzz.token_set_ratio(a, b) >= 85


def _fuzzy_best_match(query_str: str, candidates: list, id_map: Optional[Dict[str, int]] = None):
    """Búsqueda difusa determinista: mayor puntaje primero; en empate, menor id en id_map y luego orden léxico."""
    if not query_str or not candidates:
        return None, None
    try:
        from rapidfuzz import fuzz, process
        hits = process.extract(query_str, candidates, scorer=fuzz.token_sort_ratio, limit=None)
        if hits:
            mejor_score = round(hits[0][1], 2)
            empatados = [h for h in hits if round(h[1], 2) == mejor_score]
            ganador = min(
                empatados,
                key=lambda h: (id_map.get(h[0], float("inf")) if id_map else 0, str(h[0])),
            )
            return ganador[0], mejor_score
    except Exception:
        pass
    from difflib import SequenceMatcher
    q_lower = query_str.lower()
    best_cand = None
    best_ratio = 0.0
    for cand in candidates:
        ratio = round(SequenceMatcher(None, q_lower, str(cand).lower()).ratio() * 100.0, 2)
        if ratio > best_ratio:
            best_ratio = ratio
            best_cand = cand
        elif ratio == best_ratio and best_cand is not None:
            cand_key = (id_map.get(cand, float("inf")) if id_map else 0, str(cand))
            best_key = (id_map.get(best_cand, float("inf")) if id_map else 0, str(best_cand))
            if cand_key < best_key:
                best_cand = cand
    if best_cand:
        return best_cand, best_ratio
    return None, None


class DWLoaderService:
    """Cargador transaccional con resolución de entidades dimensionales."""

    def __init__(self, db: Session):
        self.db = db
        # Memoria de una consolidación (una instancia por petición): con 100 mil filas, las mismas búsquedas
        # de módulo, tiempo y docente se repetían decenas de miles de veces contra la base
        self._modulo_por_pos: Dict[tuple, int] = {}
        self._catalogos_por_pos: Dict[str, tuple] = {}
        self._tiempos: set = set()
        self._docente_por_modulo: Dict[int, Optional[int]] = {}
        self._est_nombres: Optional[list] = None  # [(id_estudiante, nombre)] cargado una vez por instancia
        self._est_solo_nombres: Optional[list] = None
        self._est_fuzzy_cache: Dict[Tuple[str, int], list] = {}
        self._est_index_loaded: bool = False
        self._est_meta: Dict[int, Dict[str, Any]] = {}
        self._est_por_ci: Dict[str, int] = {}
        self._est_por_ci_num: Dict[str, int] = {}
        self._est_por_codigo: Dict[str, int] = {}
        self._mod_por_nombre: Optional[Dict[str, int]] = None  # nombre normalizado (minúsculas) -> id_modulo, una carga por instancia
        self._mod_nombre_id: Dict[str, int] = {}  # nombre exacto -> id_modulo (para el fuzzy)
        self._memo_modulo_nombre: Dict[str, Optional[int]] = {}
        self.diferir_eval = False  # True: inserción en bloque al llamar finalizar_cargas()
        self._eval_pendientes: Dict[str, Dict[str, Any]] = {}
        self.limite_eval_diferidas = LIMITE_EVAL_DIFERIDAS  # tope en memoria antes de escribirlas (misma transacción)
        self.al_latir: Optional[Callable[[], None]] = None  # señal de vida durante las escrituras en bloque
        self._eval_id_previo: Optional[int] = None  # MAX(id_hecho_eval) antes de la primera escritura por tramos
        self._eval_previas_reescritas: set = set()  # claves de cargas anteriores que esta consolidación reescribió
        self._aca_pendientes: Dict[Tuple[int, int], Dict[str, Any]] = {}
        self._fin_pendientes: Dict[Tuple[int, int, int], Dict[str, Any]] = {}
        self._mkt_pendientes: Dict[Tuple[int, Optional[int], Optional[int]], Dict[str, Any]] = {}
        self._avisos_cobranza: Dict[Tuple[Any, str, str], Tuple[int, List[str]]] = {}  # FU-L2, registro agregado
        self._avisos_acta: Dict[Tuple[Any, str, str], Tuple[int, List[str]]] = {}  # FU-L4, registro agregado
        self._avisos_encuesta: Dict[Tuple[Any, str, str, str], Tuple[int, List[str]]] = {}  # FU-L5, por documento, hoja, pregunta y motivo
        self._avisos_modulo: Dict[Tuple[Any, str], Tuple[int, str]] = {}  # CAT-L1: módulo fuera de catálogo
        self._cfo_pendientes: Dict[str, Tuple[Any, str]] = {}
        self._cfo_existentes: Optional[set] = None
        self._cache_base_programa: Dict[Any, Optional[str]] = {}
        self._cache_docente_programa: Dict[Any, Optional[int]] = {}
        self._cache_tiempo_programa: Dict[Any, Optional[int]] = {}
        self._cache_estudiante: Dict[Any, Tuple[Optional[int], str]] = {}
        # Con 85 mil registros por consolidación, estas búsquedas se repetían una vez por registro contra la base
        # Opción 3 (BETO_SUGERENCIA_HITL): función (nombre, candidatos, texto_beto) → candidatos ordenados; solo ordena, nunca decide
        self.sugeridor: Optional[Any] = None
        self._texto_beto: Optional[str] = None
        self._origen_por_doc: Dict[Any, Optional[DimOrigenDocumental]] = {}
        self._cache_prio_fuente: Dict[int, int] = {}
        self._cache_tipo_fuente: Dict[int, Optional[str]] = {}
        self._docente_por_nombre: Dict[str, Optional[int]] = {}
        self._institucion_por_nombre: Dict[str, Optional[int]] = {}
        self.solo_revision: bool = False
        self._programas_vistos_est: Dict[int, set] = {}
        self.casos_existentes_fase_a: Optional[Dict[Tuple[Any, Optional[str], Optional[str]], int]] = None

    def _cargar_indice_estudiantes(self) -> None:
        """Precarga dim_estudiante en memoria (una consulta por instancia) para evitar SELECT por fila en CI_EXACTA."""
        if self._est_index_loaded:
            return
        self._est_meta = {}
        self._est_por_ci = {}
        self._est_por_ci_num = {}
        self._est_por_codigo = {}
        filas = self.db.query(
            DimEstudiante.id_estudiante,
            DimEstudiante.ci,
            DimEstudiante.ci_numero,
            DimEstudiante.ci_complemento,
            DimEstudiante.codigo_estudiante,
            DimEstudiante.nombre_completo,
            DimEstudiante.programa_origen,
        ).filter(DimEstudiante.deprecado == False).order_by(DimEstudiante.id_estudiante).all()
        for id_e, ci_v, ci_n, ci_c, cod, nom, prog in filas:
            self._est_meta[id_e] = {
                "id_estudiante": id_e,
                "ci": ci_v,
                "ci_numero": ci_n,
                "ci_complemento": ci_c,
                "codigo_estudiante": cod,
                "nombre_completo": nom,
                "programa_origen": prog,
            }
            if ci_v:
                self._est_por_ci.setdefault(ci_v, id_e)
            if ci_n:
                self._est_por_ci_num.setdefault(ci_n, id_e)
            if cod:
                self._est_por_codigo.setdefault(cod, id_e)
        self._est_index_loaded = True

    def _registrar_est_en_indice(self, est: DimEstudiante) -> None:
        """Sincroniza el índice en memoria tras insertar un estudiante nuevo."""
        if not self._est_index_loaded or est.id_estudiante is None:
            return
        id_e = est.id_estudiante
        self._est_meta[id_e] = {
            "id_estudiante": id_e,
            "ci": est.ci,
            "ci_numero": est.ci_numero,
            "ci_complemento": est.ci_complemento,
            "codigo_estudiante": est.codigo_estudiante,
            "nombre_completo": est.nombre_completo,
            "programa_origen": est.programa_origen,
        }
        if est.ci:
            self._est_por_ci.setdefault(est.ci, id_e)
        if est.ci_numero:
            self._est_por_ci_num.setdefault(est.ci_numero, id_e)
        if est.codigo_estudiante:
            self._est_por_codigo.setdefault(est.codigo_estudiante, id_e)

    def _registrar_staging_si_nuevo(self, stg: StagingEntidadNoResuelta) -> bool:
        """Evita duplicar casos ya creados por Fase A o por una llamada previa en la misma consolidación."""
        texto_norm = " ".join((stg.texto_original or "").split())[:250]
        clave = (stg.id_documento, stg.motivo, texto_norm)
        if not hasattr(self, "_stg_vistos_lote"):
            self._stg_vistos_lote = set()
        if self.casos_existentes_fase_a and self.casos_existentes_fase_a.get(clave, 0) > 0:
            self._stg_vistos_lote.add(clave)
            return False
        if clave in self._stg_vistos_lote:
            return False
        self._stg_vistos_lote.add(clave)
        self.db.add(stg)
        self.db.flush()
        return True

    def _candidatos_estudiante_fuzzy(self, nombre_clean: str):
        """[(DimEstudiante, ratio)] con token_sort_ratio >= 90, mayor primero. La lista de nombres se carga una sola vez
        por consolidación y la búsqueda es vectorizada (antes: ORM completo + una llamada fuzzy por estudiante y por fila)."""
        from rapidfuzz import fuzz, process
        if self._est_nombres is None:
            self._est_nombres = [(r[0], r[1]) for r in self.db.query(
                DimEstudiante.id_estudiante, DimEstudiante.nombre_completo
            ).filter(DimEstudiante.deprecado == False, DimEstudiante.nombre_completo.isnot(None)).order_by(DimEstudiante.id_estudiante).all()]
            self._est_solo_nombres = [n for _, n in self._est_nombres]
        if not self._est_nombres:
            return []
        if self._est_solo_nombres is None or len(self._est_solo_nombres) != len(self._est_nombres):
            self._est_solo_nombres = [n for _, n in self._est_nombres]
        cache_key = (nombre_clean, len(self._est_nombres))
        cached_ids = self._est_fuzzy_cache.get(cache_key)
        if cached_ids is None:
            hits = process.extract(nombre_clean, self._est_solo_nombres, scorer=fuzz.token_sort_ratio,
                                   score_cutoff=90.0, limit=None)
            cached_ids = [(self._est_nombres[idx][0], round(ratio, 2)) for _, ratio, idx in hits]
            self._est_fuzzy_cache[cache_key] = cached_ids
        out = []
        for id_e, ratio in cached_ids:
            e = self.db.get(DimEstudiante, id_e)
            if e is not None and not e.deprecado:
                out.append((e, ratio))
        return out

    def _extra_sugerencias(self, nombre, candidatos, motivo: Optional[str] = "HOMONIMIA") -> Dict[str, Any]:
        """kwargs de StagingEntidadNoResuelta con los candidatos ordenados (vacío si la opción 3 está apagada,
        el motivo no es de identidad/catálogo o falla)."""
        if self.sugeridor is None:
            return {}
        from pipeline.config import MOTIVOS_SUGERENCIA_HITL
        if motivo is not None and motivo not in MOTIVOS_SUGERENCIA_HITL:
            return {}
        try:
            lista = [{"id": e.id_estudiante, "nombre": e.nombre_completo, "similitud_nombre": ratio,
                      "programa": e.programa_origen} for e, ratio in candidatos]
            sug = self.sugeridor(nombre, lista, self._texto_beto)
        except Exception:
            return {}
        return {"payload_json": {"sugerencias": sug}} if sug else {}

    def _desempatar_homonimos(self, candidatos, ci, programa, modulo, fecha):
        """Entre >=2 candidatos con el mismo nombre elige uno solo si, aplicando en orden CI parcial, programa, módulo y
        mes del registro (cada criterio solo estrecha si algún candidato lo cumple), queda exactamente uno. Si no, None (HITL)."""
        pool = [e for e, _ in candidatos]

        def estrechar(pred):
            nonlocal pool
            sel = [e for e in pool if pred(e)]
            if sel:
                pool = sel

        def norm(t):
            return re.sub(r"[^a-z0-9]+", " ", unicodedata.normalize("NFD", str(t or "")).encode("ascii", "ignore").decode().lower()).strip()

        digitos = re.sub(r"\D", "", ci or "") if ci and "TEMP" not in ci else ""
        if len(digitos) >= 3:
            estrechar(lambda e: bool(e.ci_numero) and (e.ci_numero.endswith(digitos) or e.ci_numero.startswith(digitos)))
        if len(pool) > 1 and programa:
            p = norm(programa)
            estrechar(lambda e: bool(p) and bool(norm(e.programa_origen)) and (p in norm(e.programa_origen) or norm(e.programa_origen) in p))
        ids = [e.id_estudiante for e in pool]
        if len(pool) > 1 and modulo:
            m = f"%{modulo.strip()}%"
            con = {r[0] for r in self.db.query(FactRendimientoAcademico.id_estudiante).join(
                DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(
                FactRendimientoAcademico.id_estudiante.in_(ids), DimModulo.nombre_modulo.ilike(m)).all()}
            estrechar(lambda e: e.id_estudiante in con)
        periodo = str(fecha)[:7] if fecha and re.match(r"\d{4}-\d{2}", str(fecha)) else None
        if len(pool) > 1 and periodo:
            ids = [e.id_estudiante for e in pool]
            con = {r[0] for r in self.db.query(FactRendimientoAcademico.id_estudiante).join(
                DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(
                FactRendimientoAcademico.id_estudiante.in_(ids), DimTiempo.periodo_mes == periodo).all()}
            estrechar(lambda e: e.id_estudiante in con)
        return pool[0] if len(pool) == 1 else None

    def _prioridad_fuente_doc(self, id_documento: Optional[int], resoluciones: Optional[Dict[str, Any]] = None) -> int:
        """Precedencia de fuentes para la recaudación mensual por estructura del libro (no por nombre de archivo):
        2 = tipo 'metas y ejecutado por categoría y mes' (columnas CATEGORIA + META POR CATEGORIA <año> / EJECUTADO <año>);
        1 = otras fuentes de rentabilidad/egresos; 0 = planificación (Informe Gestión)."""
        if id_documento and id_documento in self._cache_prio_fuente:
            return self._cache_prio_fuente[id_documento]
        prio = 1
        if resoluciones and resoluciones.get("es_fuente_metas_categoria"):
            prio = 2
        if id_documento:
            origen = self.db.query(DimOrigenDocumental).filter(DimOrigenDocumental.id_documento == id_documento).first()
            if origen and (origen.tipo_fuente or "").upper() == "PLANIFICACION":
                prio = 0
            elif prio < 2:
                try:
                    from models.staging_registro import StagingRegistroCrudo
                except ImportError:
                    from backend.models.staging_registro import StagingRegistroCrudo
                from services.extraccion_por_encabezado import campos_por_encabezado
                filas_stg = self.db.query(StagingRegistroCrudo.payload_json).filter(
                    StagingRegistroCrudo.id_documento == id_documento
                ).order_by(StagingRegistroCrudo.id).limit(25).all()
                for (payload,) in filas_stg:
                    lineas = []
                    if isinstance(payload, dict):
                        if payload.get("raw_text"):
                            lineas = str(payload["raw_text"]).splitlines()
                        elif payload.get("lines"):
                            lineas = [str(x) for x in payload["lines"]]
                    for ln in lineas[:30]:
                        campos = campos_por_encabezado([c.strip() for c in ln.split(" | ") if ": " in c])
                        if any(re.match(r"^META POR CATEGORIA \d{4}$", k) for k in campos) or (
                            "CATEGORIA" in campos and any(re.match(r"^(?:EJECUTADO|META) \d{4}$", k) for k in campos)
                        ):
                            prio = 2
                            break
                    if prio == 2:
                        break
            self._cache_prio_fuente[id_documento] = prio
        return prio

    def _tipo_fuente_doc(self, id_documento: Optional[int]) -> Optional[str]:
        """Tipo de fuente del documento (RENTABILIDAD, EGRESOS...) con el que la prioridad por campo del catálogo (DA-FU3) decide."""
        if not id_documento:
            return None
        if id_documento not in self._cache_tipo_fuente:
            tipo = self.db.query(DimOrigenDocumental.tipo_fuente).filter(DimOrigenDocumental.id_documento == id_documento).scalar()
            self._cache_tipo_fuente[id_documento] = (tipo or "").upper().strip() or None
        return self._cache_tipo_fuente[id_documento]

    def _fecha_ingesta_doc(self, id_documento: Optional[int]) -> Tuple[Any, int]:
        if not id_documento:
            return (datetime.min, 0)
        origen = self.db.query(DimOrigenDocumental).filter(DimOrigenDocumental.id_documento == id_documento).first()
        fecha = origen.fecha_ingesta if origen and origen.fecha_ingesta else datetime.min
        return (fecha, int(id_documento))

    def _nombre_documento(self, id_documento: Optional[int]) -> Optional[str]:
        if not id_documento:
            return None
        return self.db.query(DimOrigenDocumental.nombre_archivo).filter(DimOrigenDocumental.id_documento == id_documento).scalar()

    def _base_programa(self, id_modulo: Optional[int]) -> Optional[str]:
        """'POS-5887' de un módulo 'POS-5887-M01' (o del propio programa); None si no se sabe."""
        if not id_modulo:
            return None
        if id_modulo not in self._cache_base_programa:
            pos = self.db.query(DimModulo.pos_code).filter(DimModulo.id_modulo == id_modulo).scalar()
            m = re.match(r"(POS-\d+)", pos or "")
            self._cache_base_programa[id_modulo] = m.group(1) if m else None
        return self._cache_base_programa[id_modulo]

    def _docente_del_programa(self, id_modulo: Optional[int]) -> Optional[int]:
        """Docente de un programa cuando la encuesta no nombra módulo ni docente: el único de bridge_modulo_docente en
        los módulos 'POS-xxxx-Mnn' de ese programa. None si no hay ninguno o hay varios (no se adivina)."""
        base = self._base_programa(id_modulo)
        if not base:
            return None
        if base not in self._cache_docente_programa:
            docs = {r[0] for r in self.db.query(BridgeModuloDocente.id_docente).join(
                DimModulo, BridgeModuloDocente.id_modulo == DimModulo.id_modulo).filter(
                DimModulo.pos_code.like(f"{base}-M%")).all()}
            self._cache_docente_programa[base] = next(iter(docs)) if len(docs) == 1 else None
        return self._cache_docente_programa[base]

    def _tiempo_del_programa(self, id_modulo: Optional[int]) -> Optional[int]:
        """Último período con actas del programa (fact_rendimiento_academico): fecha de apoyo para encuestas sin fecha."""
        base = self._base_programa(id_modulo)
        if not base:
            return None
        if base not in self._cache_tiempo_programa:
            self._cache_tiempo_programa[base] = self.db.query(func.max(FactRendimientoAcademico.id_tiempo)).join(
                DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(
                DimModulo.pos_code.like(f"{base}%")).scalar()
        return self._cache_tiempo_programa[base]

    def _resolver_id_institucion(self, institucion: Optional[str], db_catalog=None) -> Optional[int]:
        if not institucion:
            return None
        clave = institucion.strip().lower()
        if clave in self._institucion_por_nombre:
            return self._institucion_por_nombre[clave]
        id_inst = None
        try:
            cat = (
                self.db.query(CatInstitucion)
                .filter(
                    (func.lower(CatInstitucion.nombre_institucion) == clave)
                    | (func.lower(CatInstitucion.sigla) == clave)
                )
                .order_by(CatInstitucion.id_institucion)
                .first()
            )
            if not cat:
                canon_nombre = self._buscar_sinonimo_institucion(clave, db_catalog=db_catalog)
                if canon_nombre:
                    cat = (
                        self.db.query(CatInstitucion)
                        .filter(func.lower(CatInstitucion.nombre_institucion) == canon_nombre.lower())
                        .order_by(CatInstitucion.id_institucion)
                        .first()
                    )
            if cat:
                id_inst = cat.id_institucion
        except Exception:
            pass
        self._institucion_por_nombre[clave] = id_inst
        return id_inst

    def _buscar_sinonimo_institucion(self, clave_lower: str, db_catalog=None) -> Optional[str]:
        session = db_catalog
        cerrar = False
        if session is None and os.getenv("TESTING") != "true" and os.getenv("APP_ENV") != "test":
            try:
                from core.database import CatalogSessionLocal
                session = CatalogSessionLocal()
                cerrar = True
            except Exception:
                session = None
        if session is None:
            return None
        try:
            from models.catalogos import CatMapeoColumna
            fila = (
                session.query(CatMapeoColumna)
                .filter(
                    CatMapeoColumna.tipo_entidad == "INSTITUCION",
                    func.lower(CatMapeoColumna.alias_columna) == clave_lower,
                )
                .first()
            )
            return fila.campo_canonico if fila else None
        except Exception:
            return None
        finally:
            if cerrar:
                session.close()

    # ── 1. Resolución DimEstudiante ───────────────────────────────────────────
    def resolver_o_crear_estudiante(
        self,
        ci: Optional[str],
        nombre: Optional[str],
        doc_id: Optional[int] = None,
        confianza_ia: Optional[float] = None,
        institucion: Optional[str] = "GiraGroup Posgrado",
        programa: Optional[str] = None,
        forzar_resolucion_humana: bool = False,
        modulo: Optional[str] = None,
        fecha: Optional[Any] = None,
        ci_complemento: Optional[str] = None,
        ci_numero: Optional[str] = None,
    ) -> Tuple[Optional[int], str]:
        """
        Retorna (id_estudiante, fk_estado).
        fk_estado: 'A' (CI exacta), 'B' (vinculado sin CI exacta: fuzzy rescatado o miembro nuevo TEMP), 'C' (sin vincular: derivado a staging/HITL, id None).
        Alineado por ci_numero normalizado, institución y detección de homonimia por programa.
        """
        # Un "nombre" sin letras ('123456789 123456789') es un relleno de formulario, no una persona; y un CI de
        # relleno (dígitos en secuencia o repetidos: '123456789', '0000000') no identifica a nadie.
        if nombre and not re.search(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]", nombre):
            nombre = None
        if nombre and re.fullmatch(r"\s*[^@\s]+@[^@\s]+\.[A-Za-z]{2,}\s*", nombre):
            nombre = None  # un correo no es un nombre de persona
        if nombre and (re.search(r"\d", nombre) or re.match(r"^[^:]{1,40}:\s", nombre.strip())):
            nombre = None  # 'TOTAL GASTOS: Bs. 2170', 'PROYECTO (POS): 5510', 'Fecha Inicio - Mes: ago': celdas de planilla, no personas
        if ci and re.sub(r"\D", "", ci) in ("123456789", "1234567", "12345678") or (ci and len(set(re.sub(r"\D", "", ci))) == 1):
            ci = None
        if not ci and not nombre:
            return None, "C"

        es_sintetico = not ci or ci.startswith("TEMP-CI-") or "TEMP" in (ci or "")
        ci_num, ci_comp = normalizar_ci(ci) if not es_sintetico else (None, None)
        if not es_sintetico:   # FU-L4: número y complemento ya separados por la lectura del acta, antes de la cascada
            ci_num = ci_numero or ci_num
            ci_comp = (str(ci_complemento).strip().upper()[:10] if ci_complemento else None) or ci_comp

        if ci and not es_sintetico:
            ci_clean = ci.strip()
            usar_indice_est = (
                self.diferir_eval
                and getattr(getattr(self.db.get_bind(), "dialect", None), "name", "") == "postgresql"
            )
            if usar_indice_est:
                self._cargar_indice_estudiantes()
                cands_id = [
                    cid for cid in (
                        self._est_por_ci_num.get(ci_num) if ci_num else None,
                        self._est_por_ci.get(ci_clean),
                        self._est_por_codigo.get(ci_clean),
                        self._est_por_codigo.get(ci_num) if ci_num else None,
                    )
                    if cid is not None
                ]
                est_d = self._est_meta[min(cands_id)] if cands_id else None
            else:
                if ci_num:
                    ci_cond = (
                        (DimEstudiante.ci_numero == ci_num)
                        | (DimEstudiante.ci == ci_clean)
                        | (DimEstudiante.codigo_estudiante == ci_clean)
                        | (DimEstudiante.codigo_estudiante == ci_num)
                    )
                else:
                    ci_cond = (
                        (DimEstudiante.ci == ci_clean)
                        | (DimEstudiante.codigo_estudiante == ci_clean)
                    )
                orm_est_directo = self.db.query(DimEstudiante).filter(
                    DimEstudiante.deprecado == False,
                    ci_cond
                ).order_by(DimEstudiante.id_estudiante).first()
                est_d = {
                    "id_estudiante": orm_est_directo.id_estudiante,
                    "ci": getattr(orm_est_directo, "ci", None),
                    "ci_numero": getattr(orm_est_directo, "ci_numero", None),
                    "ci_complemento": getattr(orm_est_directo, "ci_complemento", None),
                    "nombre_completo": orm_est_directo.nombre_completo,
                    "programa_origen": getattr(orm_est_directo, "programa_origen", None),
                    "_orm": orm_est_directo,
                } if orm_est_directo is not None else None

            if est_d is not None:
                id_est_found = est_d["id_estudiante"]
                nombre_actual = est_d["nombre_completo"]
                updates: Dict[str, Any] = {}
                # F6-2b: Auto-hidratación de placeholders ("Estudiante <CI>" / "Estudiante CI ...") antes de CI_NOMBRE_DISCORDANTE
                es_placeholder_est = bool(re.match(r"^\s*estudiante\s+(?:ci\s*[:#-]?\s*)?\d", nombre_actual or "", re.I))
                es_placeholder_nuevo = bool(re.match(r"^\s*estudiante\s+(?:ci\s*[:#-]?\s*)?\d", nombre or "", re.I))
                if nombre and nombre_actual and es_placeholder_est and not es_placeholder_nuevo:
                    nombre_previo = nombre_actual
                    updates["nombre_completo"] = nombre.strip()
                    if not self.solo_revision:
                        self.db.add(LogInconsistencia(
                            id_documento=doc_id,
                            campo_afectado="nombre_completo",
                            valor_recibido=nombre.strip()[:2000],
                            valor_esperado=nombre_previo,
                            tipo_regla="PLACEHOLDER_HIDRATADO",
                            severidad="BAJA",
                            estado_resolucion="REGISTRADO",
                            descripcion=f"CI {ci_clean}: placeholder '{nombre_previo}' auto-hidratado con nombre real",
                        ))
                # Mismo CI con nombre guardado incompleto (solo nombres de pila): misma persona, se completa
                elif nombre and nombre_actual and _es_nombre_incompleto(nombre_actual, nombre):
                    updates["nombre_completo"] = nombre.strip()
                # Regla CI_NOMBRE_DISCORDANTE: si el nombre no coincide léxicamente (WRatio < 70) -> HITL
                elif not forzar_resolucion_humana and nombre and nombre_actual:
                    match_ratio = _fuzzy_best_match(nombre.strip(), [nombre_actual])[1] or 0.0
                    if match_ratio < 70.0 and _es_variante_de_nombre(nombre_actual, nombre):
                        # CI exacta y apellido coincidente: variante de escritura, no un conflicto; queda en el log
                        if not self.solo_revision:
                            self.db.add(LogInconsistencia(
                                id_documento=doc_id, campo_afectado="nombre_completo", valor_recibido=nombre.strip()[:2000],
                                valor_esperado=nombre_actual, tipo_regla="CI_NOMBRE_VARIANTE", severidad="BAJA",
                                estado_resolucion="REGISTRADO", descripcion=f"CI {ci_clean}: nombre resuelto automáticamente (variante)"))
                        if re.match(r"^\s*estudiante\s+ci\b", nombre_actual or "", re.I):
                            updates["nombre_completo"] = nombre.strip()  # el nombre guardado era un marcador
                    elif match_ratio < 70.0:
                        stg = StagingEntidadNoResuelta(
                            id_documento=doc_id,
                            tipo_entidad="ESTUDIANTE",
                            texto_original=f"CI: {ci_clean} | Nombre: {nombre.strip()} (Discordante con: {nombre_actual})",
                            ci_temporal=ci_clean,
                            mejor_candidato=nombre_actual,
                            score_fuzzy=match_ratio,
                            fk_estado="C",
                            motivo="CI_NOMBRE_DISCORDANTE",
                            nivel_confianza=confianza_ia,
                            resuelto=False
                        )
                        self._registrar_staging_si_nuevo(stg)
                        return None, "C"

                if not est_d["ci"]:
                    updates["ci"] = ci_clean
                if ci_num and not est_d["ci_numero"]:
                    updates["ci_numero"] = ci_num
                if ci_comp and not est_d["ci_complemento"]:
                    updates["ci_complemento"] = ci_comp
                if programa and not est_d["programa_origen"]:
                    updates["programa_origen"] = programa

                if updates:
                    orm_est = est_d.get("_orm") or self.db.query(DimEstudiante).filter(DimEstudiante.id_estudiante == id_est_found).first()
                    if orm_est is not None:
                        for k_upd, v_upd in updates.items():
                            setattr(orm_est, k_upd, v_upd)
                        self.db.flush()
                    est_d.update(updates)
                    if "ci" in updates and updates["ci"]:
                        self._est_por_ci.setdefault(updates["ci"], id_est_found)
                    if "ci_numero" in updates and updates["ci_numero"]:
                        self._est_por_ci_num.setdefault(updates["ci_numero"], id_est_found)
                    if "nombre_completo" in updates and self._est_nombres is not None:
                        self._est_nombres.append((id_est_found, updates["nombre_completo"]))
                elif not usar_indice_est:
                    self.db.flush()
                return id_est_found, "A"

            # Si no existe pero hay CI y nombre, se crea el estudiante
            id_inst = self._resolver_id_institucion(institucion)
            nuevo_est = DimEstudiante(
                ci=ci_clean,
                ci_numero=ci_num,
                ci_complemento=ci_comp,
                codigo_estudiante=ci_num or ci_clean,
                nombre_completo=(nombre or f"Estudiante {ci_clean}").strip(),
                identidad_verificada=True,
                id_institucion=id_inst,
                programa_origen=programa,
                deprecado=False
            )
            self.db.add(nuevo_est)
            self.db.flush()
            self._registrar_est_en_indice(nuevo_est)
            if self._est_nombres is not None:
                self._est_nombres.append((nuevo_est.id_estudiante, nuevo_est.nombre_completo))
            return nuevo_est.id_estudiante, "A"

        # Caso 2: CI sintético o ausente -> Búsqueda con RapidFuzz para homonimia
        if nombre:
            nombre_clean = nombre.strip()
            candidatos_validos = self._candidatos_estudiante_fuzzy(nombre_clean)
            # F6-2c: Deduplicar por id_estudiante distinto manteniendo umbral >= 90% intacto
            vistos_ids = set()
            candidatos_unicos = []
            for est_c, sc_c in candidatos_validos:
                if est_c.id_estudiante not in vistos_ids:
                    vistos_ids.add(est_c.id_estudiante)
                    candidatos_unicos.append((est_c, sc_c))
            candidatos_validos = candidatos_unicos

            # 2a. Colisión real: >= 2 id_estudiante distintos >= 90% -> Conflicto de Homonimia -> HITL
            if len(candidatos_validos) >= 2 and not forzar_resolucion_humana:
                ganador = self._desempatar_homonimos(candidatos_validos, ci, programa, modulo, fecha)
                if ganador is not None:  # desempatado por CI parcial / programa / módulo / mes: un solo candidato
                    return ganador.id_estudiante, "B"
                stg = StagingEntidadNoResuelta(
                    id_documento=doc_id,
                    tipo_entidad="ESTUDIANTE",
                    texto_original=nombre_clean,
                    ci_temporal=ci,
                    mejor_candidato=candidatos_validos[0][0].nombre_completo,
                    score_fuzzy=candidatos_validos[0][1],
                    fk_estado="C",
                    motivo="HOMONIMIA",
                    **valores_si_existen(self.db, "stg_entidad_no_resuelta", id_homonimo=generar_id_homonimo(nombre_clean, ci, programa)),
                    nivel_confianza=confianza_ia,
                    resuelto=False,
                    **self._extra_sugerencias(nombre_clean, candidatos_validos)
                )
                self._registrar_staging_si_nuevo(stg)
                return None, "C"

            # 2b. Si hay 1 único id_estudiante candidato >= 90%:
            # F6-2c: si el candidato único alcanza el umbral de persona >= 92% (o 100%), resolver directo (no es homonimia)
            if len(candidatos_validos) >= 1:
                est_encontrado, mejor_score = candidatos_validos[0]
                if mejor_score >= 92.0:
                    return est_encontrado.id_estudiante, "B"
                if programa and not forzar_resolucion_humana:
                    hecho_otro_prog = self.db.query(FactRendimientoAcademico).join(
                        DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo
                    ).filter(
                        FactRendimientoAcademico.id_estudiante == est_encontrado.id_estudiante,
                        DimModulo.programa.isnot(None),
                        DimModulo.programa != programa
                    ).first()
                    if not hecho_otro_prog and (self.solo_revision or self.diferir_eval):
                        hecho_otro_prog = any(
                            p != programa for p in self._programas_vistos_est.get(est_encontrado.id_estudiante, ())
                        )
                    if hecho_otro_prog:
                        stg = StagingEntidadNoResuelta(
                            id_documento=doc_id,
                            tipo_entidad="ESTUDIANTE",
                            texto_original=f"{nombre_clean} (Programa entrante: {programa})",
                            ci_temporal=ci,
                            mejor_candidato=est_encontrado.nombre_completo,
                            score_fuzzy=candidatos_validos[0][1],
                            fk_estado="C",
                            motivo="HOMONIMIA",
                            **valores_si_existen(self.db, "stg_entidad_no_resuelta", id_homonimo=generar_id_homonimo(nombre_clean, ci, programa)),
                            nivel_confianza=confianza_ia,
                            resuelto=False,
                            **self._extra_sugerencias(nombre_clean, candidatos_validos)
                        )
                        self._registrar_staging_si_nuevo(stg)
                        return None, "C"

                return est_encontrado.id_estudiante, "B"

            # 2c. Ningún candidato >= 90%: Si la confianza IA es baja (< 0.85), derivar a HITL / Estado C
            # Solo < 0.60 va a staging: la banda [0.60, 0.85) se carga como hecho con requiere_revision
            if confianza_ia is not None and confianza_ia < 0.60 and not forzar_resolucion_humana:
                stg = StagingEntidadNoResuelta(
                    id_documento=doc_id,
                    tipo_entidad="ESTUDIANTE",
                    texto_original=nombre_clean,
                    ci_temporal=ci,
                    mejor_candidato=None,
                    score_fuzzy=None,
                    fk_estado="C",
                    motivo="BAJA_CONFIANZA_IA",
                    nivel_confianza=confianza_ia,
                    resuelto=False
                )
                self._registrar_staging_si_nuevo(stg)
                return None, "C"

            # De lo contrario (alta confianza >= 0.85), crear id_temporal determinista por institución
            import hashlib
            inst_clean = (institucion or "GiraGroup Posgrado").strip().lower()
            norm_str = "".join(nombre_clean.lower().split()) + "_" + "".join(inst_clean.split())
            hash_temp = f"TEMP-{hashlib.sha256(norm_str.encode()).hexdigest()[:12]}"
            id_inst = self._resolver_id_institucion(institucion)
            nuevo_est = DimEstudiante(
                nombre_completo=nombre_clean,
                id_temporal=hash_temp,
                codigo_estudiante=hash_temp,
                id_institucion=id_inst,
                programa_origen=programa,
                deprecado=False,
                fk_estado="B",  # miembro nuevo sin candidatos (TEMP): vinculado sin CI exacta; el hecho carga directo si la confianza >= 0,85
            )
            self.db.add(nuevo_est)
            self.db.flush()
            self._registrar_est_en_indice(nuevo_est)
            if self._est_nombres is not None:
                self._est_nombres.append((nuevo_est.id_estudiante, nuevo_est.nombre_completo))
            return nuevo_est.id_estudiante, "B"

        return None, "C"

    # ── 1b. Fusión Atómica de Estudiantes (Deduplicación & Unicidad) ─────────
    def fusionar_estudiantes(
        self,
        id_origen: int,
        id_destino: int,
        usuario_id: Optional[int] = None,
        resolver_conflicto: str = "CONSERVAR_RECIENTE"
    ) -> Dict[str, Any]:
        """
        Fusiona un estudiante duplicado/deprecado (id_origen) hacia un registro canónico (id_destino)
        en una sola transacción atómica auditada.
        Resuelve conflictos de unicidad en facts conservando el hecho más reciente o de mayor confianza.
        """
        if id_origen == id_destino:
            return {"status": "error", "message": "No se puede fusionar un estudiante consigo mismo"}

        est_origen = self.db.query(DimEstudiante).filter(DimEstudiante.id_estudiante == id_origen).first()
        est_destino = self.db.query(DimEstudiante).filter(DimEstudiante.id_estudiante == id_destino).first()
        if not est_origen or not est_destino:
            return {"status": "error", "message": "Estudiante origen o destino no encontrado"}

        # 1. Traspasar hechos de rendimiento académico resolviendo conflictos de unicidad
        hechos_origen = self.db.query(FactRendimientoAcademico).filter(
            FactRendimientoAcademico.id_estudiante == id_origen
        ).all()
        conflictos_resueltos = 0
        for hecho in hechos_origen:
            colision = self.db.query(FactRendimientoAcademico).filter(
                FactRendimientoAcademico.id_estudiante == id_destino,
                FactRendimientoAcademico.id_modulo == hecho.id_modulo
            ).first()
            if colision:
                conflictos_resueltos += 1
                if (hecho.nivel_confianza_ia or 0) > (colision.nivel_confianza_ia or 0):
                    colision.nota_final = hecho.nota_final
                    colision.nivel_confianza_ia = hecho.nivel_confianza_ia
                self.db.delete(hecho)
            else:
                hecho.id_estudiante = id_destino

        # 2. Traspasar hechos financieros resolviendo colisiones sobre (id_estudiante, COALESCE(id_modulo, 0), id_tiempo)
        hechos_fin = self.db.query(FactSituacionFinanciera).filter(
            FactSituacionFinanciera.id_estudiante == id_origen
        ).all()
        for h_fin in hechos_fin:
            colision_fin = self.db.query(FactSituacionFinanciera).filter(
                FactSituacionFinanciera.id_estudiante == id_destino,
                func.coalesce(FactSituacionFinanciera.id_modulo, 0) == (h_fin.id_modulo or 0),
                FactSituacionFinanciera.id_tiempo == h_fin.id_tiempo
            ).first()
            if colision_fin:
                conflictos_resueltos += 1
                if (h_fin.nivel_confianza_ia or 0) > (colision_fin.nivel_confianza_ia or 0):
                    colision_fin.monto_deuda = h_fin.monto_deuda
                    colision_fin.monto_pagado = h_fin.monto_pagado
                    colision_fin.cuotas_impagas = h_fin.cuotas_impagas
                    colision_fin.tipo_alerta = h_fin.tipo_alerta
                self.db.delete(h_fin)
            else:
                h_fin.id_estudiante = id_destino

        # 3. Marcar origen como deprecado y fusionado_en destino (liberar ci_numero de origen para índice único)
        ci_origen = est_origen.ci
        ci_num_origen = est_origen.ci_numero
        ci_comp_origen = est_origen.ci_complemento

        est_origen.deprecado = True
        est_origen.fusionado_en = id_destino
        self.db.flush()

        # Si origen tenía CI y destino no, migrar CI
        if ci_origen and not est_destino.ci:
            est_destino.ci = ci_origen
            est_destino.ci_numero = ci_num_origen
            est_destino.ci_complemento = ci_comp_origen
            if not est_destino.codigo_estudiante or est_destino.codigo_estudiante.startswith("TEMP-"):
                est_destino.codigo_estudiante = ci_num_origen or ci_origen

        self.db.flush()
        return {
            "status": "success",
            "id_origen": id_origen,
            "id_destino": id_destino,
            "conflictos_resueltos": conflictos_resueltos,
            "hechos_movidos": len(hechos_origen) + len(hechos_fin)
        }

    # ── 2. Resolución DimDocente ─────────────────────────────────────────────
    def resolver_o_crear_docente(
        self,
        nombre_docente: Optional[str],
        doc_id: Optional[int] = None
    ) -> Optional[int]:
        if not nombre_docente or not nombre_docente.strip():
            return None

        clean_nombre, grado = separar_grado(nombre_docente.strip())
        # 'Lic. Gomez' es un docente aunque sea una sola palabra: el título lo marca como persona
        con_titulo = bool(grado) and bool(re.fullmatch(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]{3,}", clean_nombre or ""))
        if not clean_nombre or len(clean_nombre) > 200 or not (es_nombre_persona(clean_nombre) or con_titulo):
            return None  # un comentario libre (más largo que dim_docente.nombre_completo, 200) no es un docente
        clave = clean_nombre.lower()
        if clave in self._docente_por_nombre:  # el mismo docente se repite en miles de respuestas de una encuesta
            return self._docente_por_nombre[clave]
        doc = self.db.query(DimDocente).filter(
            func.lower(DimDocente.nombre_completo) == clave
        ).order_by(DimDocente.id_docente).first()
        if doc:
            self._docente_por_nombre[clave] = doc.id_docente
            return doc.id_docente

        docentes = self.db.query(DimDocente).order_by(DimDocente.id_docente).all()
        if docentes:
            doc_map = {}
            doc_id_map = {}
            for d in docentes:
                if d.nombre_completo:
                    doc_map.setdefault(d.nombre_completo, d)
                    doc_id_map.setdefault(d.nombre_completo, d.id_docente)
            mejor_cand, score_fuzz = _fuzzy_best_match(clean_nombre, list(doc_map.keys()), id_map=doc_id_map)
            if mejor_cand and score_fuzz is not None and score_fuzz >= 85.0:
                self._docente_por_nombre[clave] = doc_map[mejor_cand].id_docente
                return doc_map[mejor_cand].id_docente

        nuevo_doc = DimDocente(nombre_completo=clean_nombre, fk_estado="B")  # sin CI exacta ni candidato
        self.db.add(nuevo_doc)
        self.db.flush()
        self._docente_por_nombre[clave] = nuevo_doc.id_docente
        return nuevo_doc.id_docente

    # ── 3. Resolución DimModulo ──────────────────────────────────────────────
    def resolver_o_crear_modulo(
        self,
        nombre_modulo: Optional[str],
        pos_code: Optional[str] = None,
        doc_id: Optional[int] = None,
        institucion: Optional[str] = "GiraGroup Posgrado",
        programa: Optional[str] = None,
    ) -> Optional[int]:
        if not nombre_modulo and not pos_code:
            return None
        if any(es_invalido(valor) for valor in (nombre_modulo, programa, pos_code)):
            self._registrar_aviso_modulo(doc_id, nombre_modulo or pos_code or programa, "CODIGO_O_TITULO_INVALIDO")
            return None
        nombre_limpio = (nombre_modulo or "").strip()
        if nombre_limpio and not any(c.isalnum() for c in nombre_limpio):
            nombre_modulo = pos_code or None
            if not nombre_modulo:
                return None
        if "@" in nombre_limpio:
            nombre_modulo = None  # un correo en la columna del módulo no es un módulo
            if not pos_code:
                return None
        elif not pos_code:
            # 'POS-5887' o '5077' sin código: el nombre ES el código del programa
            m_pos = re.fullmatch(r"(?:POS[\s-]?)?(\d{4,5})(?:\.0)?", nombre_limpio, flags=re.I)
            if m_pos:
                pos_code = nombre_modulo = f"POS-{m_pos.group(1)}"

        pos_code = codigo_dimension(pos_code)

        if pos_code:
            clave_pos = pos_code.strip()
            clave = (clave_pos, clave_nombre(nombre_modulo), clave_nombre(programa))
            if clave in self._modulo_por_pos:
                return self._modulo_por_pos[clave]
            pos_base, nro = partes_pos(clave_pos)
            fk_local = None
            nombre_final, familia = (nombre_modulo or '').strip(), programa
            q = self.db.query(DimModulo)
            if pos_base:
                if pos_base not in self._catalogos_por_pos:
                    self._catalogos_por_pos[pos_base] = (programa_por_oferta(pos_base), modulos_locales_por_oferta(self.db, pos_base))
                catalogo, modulos = self._catalogos_por_pos[pos_base]
                nombre_final, familia, _ = normalizar_campos_modulo(nombre_final, programa, clave_pos, catalogo)
                fk_local, motivo = candidato_modulo(nombre_final, familia, clave_pos, modulos)
                if motivo in ('AMBIGUO', 'NUMEROS_CONTRADICTORIOS'):
                    self._registrar_aviso_modulo(doc_id, nombre_final or clave_pos, motivo)
                    return None
            if fk_local and nro is None:
                # Un POS sin sufijo puede contener varios módulos y la oferta completa.
                numero = next(n for n, _, id_ in modulos if id_ == fk_local)
                codigo_con_modulo = codigo_modulo(pos_base, numero)
                q = q.filter(DimModulo.pos_code.in_((clave_pos, codigo_con_modulo)), DimModulo.id_cat_modulo == fk_local)
            else:
                q = q.filter(DimModulo.pos_code == clave_pos)
            mod = q.order_by(DimModulo.id_modulo).first()
            if mod:
                self._modulo_por_pos[clave] = mod.id_modulo
                return mod.id_modulo
            if nombre_final and pos_base:
                # El código POS es autoritativo: sin él, el fuzzy fusionaba 'POS-X · Módulo 1' con 'Módulo 2'
                nuevo_mod = DimModulo(
                    nombre_modulo=nombre_final, programa=familia, pos_code=clave_pos, id_cat_modulo=fk_local,
                    nombre_institucion=institucion or "GiraGroup Posgrado",
                    id_institucion=self._resolver_id_institucion(institucion),
                )
                self.db.add(nuevo_mod)
                self.db.flush()
                self._modulo_por_pos[clave] = nuevo_mod.id_modulo
                self._registrar_nombre_modulo(nuevo_mod.id_modulo, nuevo_mod.nombre_modulo)
                return nuevo_mod.id_modulo

        if nombre_modulo:
            clean_name = nombre_modulo.strip()
            from services.modulo_validador import validar_nombre_modulo
            es_valido, motivo_rechazo = validar_nombre_modulo(clean_name)
            if not es_valido:
                self._registrar_aviso_modulo(doc_id, clean_name, motivo_rechazo or "INVALIDO")
                return None

            clave_nom = clean_name.lower()
            if clave_nom not in self._memo_modulo_nombre:  # una consulta por nombre distinto y por instancia
                mod = self.db.query(DimModulo).filter(func.lower(DimModulo.nombre_modulo) == clave_nom).order_by(DimModulo.id_modulo).first()
                self._memo_modulo_nombre[clave_nom] = mod.id_modulo if mod else None
            if self._memo_modulo_nombre[clave_nom]:
                return self._memo_modulo_nombre[clave_nom]
            self._cargar_nombres_modulo()
            if self._mod_nombre_id:
                mejor_cand, score_fuzz = _fuzzy_best_match(clean_name, list(self._mod_nombre_id.keys()), id_map=self._mod_nombre_id)
                if mejor_cand and score_fuzz is not None and score_fuzz >= 80.0:
                    return self._mod_nombre_id[mejor_cand]

            # CAT-L1: nunca crear MOD-GEN; registrar VALOR_FUERA_DE_CATALOGO para bandeja HITL
            self._registrar_aviso_modulo(doc_id, clean_name, "SIN_COINCIDENCIA")
            return None

        return None

    def _insertar_cfo(self, cur, pagina: int) -> None:
        """Trazas carga_fila_origen reclamadas y aún no escritas. Las claves siguen en _cfo_existentes: la deduplicación
        no cambia al escribirlas antes del final."""
        from psycopg2.extras import execute_values
        if not self._cfo_pendientes:
            return
        cfo_filas = [(c, d, t) for c, (d, t) in self._cfo_pendientes.items()]
        self._cfo_pendientes = {}
        sql_cfo = "INSERT INTO carga_fila_origen (clave, id_documento, tabla) VALUES %s ON CONFLICT (clave) DO NOTHING"
        for i in range(0, len(cfo_filas), pagina):
            execute_values(cur, sql_cfo, cfo_filas[i:i + pagina], page_size=pagina)
            self._latir()

    def _insertar_eval(self, cur, pagina: int, durante_carga: bool = False) -> int:
        """Respuestas de evaluación diferidas (una por clave_respuesta; la última lectura de una clave gana, igual que en el dict).
        Antes de escribir el bloque, completa `id_docente` en respuestas DOCENTE sin docente si el módulo ya tiene docente único."""
        from psycopg2.extras import execute_values
        if not self._eval_pendientes:
            return 0
        for v in self._eval_pendientes.values():
            if v.get("tipo_pregunta") == "DOCENTE" and v.get("id_docente") is None and v.get("id_modulo") is not None:
                id_doc_mod = self._docente_unico_del_modulo(v["id_modulo"])
                if id_doc_mod is not None:
                    v["id_docente"] = id_doc_mod
        cols = ["clave_respuesta", "id_docente", "id_modulo", "id_estudiante", "id_tiempo", "pregunta_bloque", "tipo_pregunta",
                "puntuacion", "escala_max", "comentario", "id_documento", "requiere_revision", "motivo_revision"]
        filas = [tuple([k] + [v[c] for c in cols[1:]]) for k, v in self._eval_pendientes.items()]
        self._eval_pendientes = {}
        # Misma regla que la carga fila a fila: lo que decidió la bandeja (docente, período, revisión y motivo) no se pisa en una
        # respuesta RESUELTO_HUMANO; el resto de la respuesta sí se actualiza
        protegidas = {"id_docente", "id_tiempo", "requiere_revision", "motivo_revision"}
        sql = (f"INSERT INTO fact_evaluacion_docente ({', '.join(cols)}) VALUES %s ON CONFLICT (clave_respuesta) DO UPDATE SET "
               + ", ".join((f"{c}=CASE WHEN fact_evaluacion_docente.motivo_revision IS DISTINCT FROM 'RESUELTO_HUMANO' "
                            f"THEN EXCLUDED.{c} ELSE fact_evaluacion_docente.{c} END") if c in protegidas else f"{c}=EXCLUDED.{c}"
                           for c in cols[1:]))
        for i in range(0, len(filas), pagina):
            execute_values(cur, sql, filas[i:i + pagina], page_size=pagina)
            self._latir()
        return len(filas)

    def _latir(self) -> None:
        """Señal de vida de la tarea en segundo plano mientras escribe en bloque (sin ella, 180 s sin avance = ERROR)."""
        if self.al_latir is not None:
            self.al_latir()

    def _volcar_eval_si_excede(self, pagina: int = 2000) -> None:
        """Escribe en la misma transacción las respuestas de evaluación diferidas (y sus trazas) al llegar a
        `limite_eval_diferidas`. Con todo el lote en memoria hasta el final (715 mil respuestas y 1,6 millones de
        trazas en el lote de 10 libros) el proceso de la API se quedaba sin memoria a mitad de Experiencia Docente."""
        if len(self._eval_pendientes) < self.limite_eval_diferidas:
            return
        # Sin db.flush(): los ids que llevan las filas ya están en la base (cada dimensión hace flush al crearse) y no se
        # adelanta la escritura de los demás objetos pendientes de la sesión.
        cur = self.db.connection().connection.cursor()
        try:
            self._insertar_cfo(cur, pagina)
            self._insertar_eval(cur, pagina, durante_carga=True)
        finally:
            cur.close()

    def finalizar_cargas(self, pagina: int = 2000) -> int:
        """Inserta en bloque (execute_values, páginas de `pagina` filas) los hechos diferidos (evaluación, académico,
        financiero) y la trazabilidad carga_fila_origen. Devuelve el total de filas de hechos enviadas en esta llamada."""
        self.registrar_avisos_cobranza()  # FU-L2: avisos de calidad de cobranza, agregados
        self.registrar_avisos_acta()      # FU-L4: avisos de calidad de actas, agregados
        self.registrar_avisos_encuesta()  # FU-L5: avisos de calidad de encuestas, agregados
        self.registrar_avisos_modulo()    # CAT-L1: módulos inválidos o fuera de catálogo
        if not (self._eval_pendientes or self._aca_pendientes or self._fin_pendientes or self._mkt_pendientes or self._cfo_pendientes):
            return 0
        from psycopg2.extras import execute_values
        self.db.flush()
        cur = self.db.connection().connection.cursor()
        total_enviadas = 0

        self._insertar_cfo(cur, pagina)

        if self._aca_pendientes:
            cols_aca = [
                "id_estudiante", "id_docente", "id_modulo", "id_tiempo", "id_documento", "id_usuario_carga",
                "nota_final", "asistencia_pct", "incumplimiento_actividades_pct", "nivel_confianza_ia",
                "requiere_revision", "fk_estado", "estado_academico", "estado_tutoria", "estado_arca", "tipo_alerta",
            ]
            from core.esquema_opcional import columnas_fu_l4
            cols_aca += sorted(columnas_fu_l4(self.db, "fact_rendimiento_academico"))   # FU-L4: resultado, estado_de_fuente
            filas_aca = [tuple(v.get(c) for c in cols_aca) for v in self._aca_pendientes.values()]
            self._aca_pendientes = {}
            sql_aca = (
                f"INSERT INTO fact_rendimiento_academico ({', '.join(cols_aca)}) VALUES %s "
                f"ON CONFLICT (id_estudiante, id_modulo) DO UPDATE SET "
                + ", ".join(
                    f"{c}=COALESCE(EXCLUDED.{c}, fact_rendimiento_academico.{c})"
                    if c in ("id_docente", "id_documento", "id_usuario_carga")
                    else f"{c}=EXCLUDED.{c}"
                    for c in cols_aca if c not in ("id_estudiante", "id_modulo")
                )
            )
            for i in range(0, len(filas_aca), pagina):
                execute_values(cur, sql_aca, filas_aca[i:i + pagina], page_size=pagina)
                self._latir()
            total_enviadas += len(filas_aca)

        if self._fin_pendientes:
            from core.esquema_opcional import columnas_fu_l2
            cols_fin = [
                "id_estudiante", "id_modulo", "id_tiempo", "id_documento", "concepto",
                "monto_deuda", "monto_pagado", "cuotas_impagas", "estado_cartera", "tipo_alerta",
                "nivel_confianza_ia", "requiere_revision", "fk_estado",
            ] + sorted(columnas_fu_l2(self.db, "fact_situacion_financiera"))
            filas_fin = [tuple(v.get(c) for c in cols_fin) for v in self._fin_pendientes.values()]
            self._fin_pendientes = {}
            # FU-L2: un pago mensual trae cuotas, deuda y estados en NULL; frente a un hecho ya guardado con la
            # misma clave no los borra (COALESCE). Lo pagado y la alerta se reemplazan como antes.
            conservar = ("concepto", "id_modulo", "id_documento", "monto_deuda", "cuotas_impagas", "estado_cartera",
                         "estado_cartera_fuente", "dias_mora", "tipo_alerta")
            sql_fin = (
                f"INSERT INTO fact_situacion_financiera ({', '.join(cols_fin)}) VALUES %s "
                f"ON CONFLICT (id_estudiante, COALESCE(id_modulo, 0), id_tiempo) DO UPDATE SET "
                + ", ".join(
                    f"{c}=COALESCE(EXCLUDED.{c}, fact_situacion_financiera.{c})"
                    if c in conservar
                    else f"{c}=EXCLUDED.{c}"
                    for c in cols_fin if c not in ("id_estudiante", "id_modulo", "id_tiempo")
                )
            )
            for i in range(0, len(filas_fin), pagina):
                execute_values(cur, sql_fin, filas_fin[i:i + pagina], page_size=pagina)
                self._latir()
            total_enviadas += len(filas_fin)

        total_enviadas += self._insertar_eval(cur, pagina)

        if self._mkt_pendientes:
            doc_ids_mkt = sorted({k[2] for k in self._mkt_pendientes if k[2] is not None})
            tiene_none_doc = any(k[2] is None for k in self._mkt_pendientes)
            existentes_mkt: Dict[Tuple[Any, Any, Any], int] = {}
            if doc_ids_mkt:
                cur.execute(
                    "SELECT id_hecho_mkt, id_modulo, id_tiempo, id_documento FROM fact_marketing WHERE id_documento = ANY(%s)",
                    (doc_ids_mkt,),
                )
                for row in cur.fetchall():
                    existentes_mkt[(row[1], row[2], row[3])] = row[0]
            if tiene_none_doc:
                cur.execute(
                    "SELECT id_hecho_mkt, id_modulo, id_tiempo, id_documento FROM fact_marketing WHERE id_documento IS NULL"
                )
                for row in cur.fetchall():
                    existentes_mkt[(row[1], row[2], row[3])] = row[0]

            mkt_updates = []
            mkt_inserts = []
            for (id_m, id_t, d_id), acc in self._mkt_pendientes.items():
                id_hecho_ex = existentes_mkt.get((id_m, id_t, d_id))
                if id_hecho_ex is not None:
                    mkt_updates.append((
                        id_hecho_ex, acc["leads"], acc["reservas"], acc["inscritos"],
                        acc["leads_captacion"], acc["inscritos_captacion"],
                    ))
                else:
                    mkt_inserts.append((
                        id_m, id_t, acc["leads"], acc["reservas"], acc["inscritos"],
                        acc["leads_captacion"], acc["inscritos_captacion"], acc["costo_programa"], d_id,
                    ))
            self._mkt_pendientes = {}
            if mkt_updates:
                sql_mkt_upd = (
                    "UPDATE fact_marketing AS f SET "
                    "leads = COALESCE(f.leads, 0) + v.leads, "
                    "reservas = COALESCE(f.reservas, 0) + v.reservas, "
                    "inscritos = COALESCE(f.inscritos, 0) + v.inscritos, "
                    "leads_captacion = CASE WHEN v.lc IS NOT NULL THEN COALESCE(f.leads_captacion, 0) + v.lc ELSE f.leads_captacion END, "
                    "inscritos_captacion = CASE WHEN v.ic IS NOT NULL THEN COALESCE(f.inscritos_captacion, 0) + v.ic ELSE f.inscritos_captacion END "
                    "FROM (VALUES %s) AS v(id_hecho, leads, reservas, inscritos, lc, ic) "
                    "WHERE f.id_hecho_mkt = v.id_hecho"
                )
                for i in range(0, len(mkt_updates), pagina):
                    execute_values(cur, sql_mkt_upd, mkt_updates[i:i + pagina], page_size=pagina)
                    self._latir()
            if mkt_inserts:
                sql_mkt_ins = (
                    "INSERT INTO fact_marketing "
                    "(id_modulo, id_tiempo, leads, reservas, inscritos, leads_captacion, inscritos_captacion, costo_programa, id_documento) "
                    "VALUES %s"
                )
                for i in range(0, len(mkt_inserts), pagina):
                    execute_values(cur, sql_mkt_ins, mkt_inserts[i:i + pagina], page_size=pagina)
                    self._latir()
            total_enviadas += len(mkt_updates) + len(mkt_inserts)

        cur.close()
        return total_enviadas

    def liberar_memoria(self) -> None:
        """Libera cachés y acumuladores en memoria al terminar la consolidación."""
        for attr in (
            "_modulo_por_pos", "_tiempos", "_docente_por_modulo", "_est_fuzzy_cache",
            "_mod_nombre_id", "_memo_modulo_nombre", "_eval_pendientes", "_eval_previas_reescritas",
            "_aca_pendientes", "_fin_pendientes", "_mkt_pendientes", "_cfo_pendientes", "_cache_base_programa",
            "_est_meta", "_est_por_ci", "_est_por_ci_num", "_est_por_codigo",
            "_cache_docente_programa", "_cache_tiempo_programa", "_cache_estudiante",
            "_cache_modulo_docente",
        ):
            val = getattr(self, attr, None)
            if isinstance(val, (dict, set, list)):
                val.clear()
        for attr in ("_est_nombres", "_est_solo_nombres", "_mod_por_nombre", "_cfo_existentes"):
            if hasattr(self, attr):
                setattr(self, attr, None)

    def _cargar_nombres_modulo(self) -> None:
        """Una sola consulta de (id, nombre) por instancia: antes cada módulo por nombre traía todos los DimModulo como objetos ORM."""
        if self._mod_por_nombre is not None:
            return
        self._mod_por_nombre, self._mod_nombre_id = {}, {}
        for id_m, nom in self.db.query(DimModulo.id_modulo, DimModulo.nombre_modulo).order_by(DimModulo.id_modulo).all():
            if nom:
                self._mod_por_nombre.setdefault(nom.strip().lower(), id_m)
                self._mod_nombre_id.setdefault(nom, id_m)

    def _registrar_nombre_modulo(self, id_m: int, nombre: Optional[str]) -> None:
        if nombre:
            self._memo_modulo_nombre[nombre.strip().lower()] = self._memo_modulo_nombre.get(nombre.strip().lower()) or id_m
            if self._mod_por_nombre is not None:
                self._mod_por_nombre.setdefault(nombre.strip().lower(), id_m)
                self._mod_nombre_id.setdefault(nombre, id_m)

    def _docente_unico_del_modulo(self, id_modulo: Optional[int]) -> Optional[int]:
        """
        Docente de un módulo: el de bridge_modulo_docente (hoja MODULOS) si hay uno solo, o el único TITULAR si hay
        varios; si no, el de los hechos académicos ya cargados. None si no se sabe o es ambiguo.
        """
        if not id_modulo:
            return None
        if id_modulo in self._docente_por_modulo:
            return self._docente_por_modulo[id_modulo]
        asignados = self.db.query(BridgeModuloDocente.id_docente, BridgeModuloDocente.tipo_docente).filter(
            BridgeModuloDocente.id_modulo == id_modulo
        ).all()
        # La memoria se borra al cargar una asignación nueva (_cargar_asignacion_docente)
        if len(asignados) == 1:
            self._docente_por_modulo[id_modulo] = asignados[0][0]
            return asignados[0][0]
        titulares = [d for d, t in asignados if (t or "").upper().startswith("TITULAR")]
        if len(titulares) == 1:
            self._docente_por_modulo[id_modulo] = titulares[0]
            return titulares[0]
        if asignados:
            self._docente_por_modulo[id_modulo] = None
            return None  # varios docentes sin un titular claro: no se adivina
        ids = [
            r[0] for r in self.db.query(FactRendimientoAcademico.id_docente)
            .filter(FactRendimientoAcademico.id_modulo == id_modulo, FactRendimientoAcademico.id_docente.isnot(None))
            .distinct().limit(2).all()
        ]
        # También se memoriza: el docente de los hechos no cambia salvo por una asignación nueva (que borra la memoria)
        self._docente_por_modulo[id_modulo] = ids[0] if len(ids) == 1 else None
        return self._docente_por_modulo[id_modulo]

    def _cargar_asignacion_docente(self, resoluciones, nombre_docente, pos_code, doc_id, institucion,
                                   clave_origen: Optional[str] = None, clave_contenido: Optional[str] = None) -> Dict[str, Any]:
        """
        Registra qué docente dictó el módulo POS-XXXX-MNN (idempotente) y completa el docente de las notas y
        evaluaciones de ese módulo que se cargaron antes sin él.
        """
        if not pos_code or not nombre_docente:
            return {"tipo": "asignacion_docente", "status": "staged", "motivo": "Asignación sin POS o sin docente"}
        if not self._reclamar_fila_origen(clave_origen, doc_id, "bridge_modulo_docente", clave_contenido, subclave=pos_code):
            return {"tipo": "asignacion_docente", "status": "skipped", "motivo": "Fila de origen ya cargada"}
        self._docente_por_modulo.clear()  # la asignación nueva puede cambiar el docente único de un módulo
        self._cache_docente_programa.clear()
        nombre_real = resoluciones.get("nombre_modulo_real")
        id_mod = self.resolver_o_crear_modulo(
            nombre_real or f"{pos_code}", pos_code=pos_code, doc_id=doc_id, institucion=institucion,
            programa=pos_code.rsplit("-M", 1)[0],
        )
        mod = self.db.query(DimModulo).get(id_mod)
        if mod and nombre_real and "· Módulo" in (mod.nombre_modulo or ""):
            mod.nombre_modulo = nombre_real[:200]  # el acta lo creó con un nombre provisional
        id_doc = self.resolver_o_crear_docente(nombre_docente, doc_id=doc_id)
        if id_mod is None or id_doc is None:  # "Por definir" no es persona: sin docente no hay asignación (antes: IntegrityError -> 500 y rollback de todo el documento)
            return {"tipo": "asignacion_docente", "status": "staged", "motivo": "Docente no es una persona identificable"}
        _, grado = separar_grado(nombre_docente)

        asig = self.db.query(BridgeModuloDocente).filter_by(id_modulo=id_mod, id_docente=id_doc).first()
        if asig is None:
            asig = BridgeModuloDocente(id_modulo=id_mod, id_docente=id_doc)
            self.db.add(asig)
        asig.id_documento = doc_id
        asig.tipo_docente = resoluciones.get("tipo_docente") or asig.tipo_docente
        asig.grado_academico = grado or asig.grado_academico
        for campo in ("horas_modulo", "pago_docente", "fecha_inicio", "fecha_fin"):
            if resoluciones.get(campo) is not None:
                setattr(asig, campo, resoluciones[campo])
        self.db.flush()

        # Notas y evaluaciones del módulo que llegaron antes que esta hoja: ahora se sabe su docente
        completadas = {"notas": 0, "evaluaciones": 0}
        id_doc_modulo = self._docente_unico_del_modulo(id_mod)
        if id_doc_modulo:
            completadas["notas"] = self.db.query(FactRendimientoAcademico).filter(
                FactRendimientoAcademico.id_modulo == id_mod, FactRendimientoAcademico.id_docente.is_(None)
            ).update({FactRendimientoAcademico.id_docente: id_doc_modulo}, synchronize_session=False)
            if FactEvaluacionDocente is not None:
                q_eval = self.db.query(FactEvaluacionDocente).filter(
                    FactEvaluacionDocente.id_modulo == id_mod,
                    FactEvaluacionDocente.id_docente.is_(None),
                    FactEvaluacionDocente.tipo_pregunta == "DOCENTE",
                    FactEvaluacionDocente.motivo_revision.is_distinct_from("RESUELTO_HUMANO"),
                )
                completadas["evaluaciones"] = q_eval.update({FactEvaluacionDocente.id_docente: id_doc_modulo}, synchronize_session=False)
        return {
            "tipo": "asignacion_docente",
            "status": "loaded",
            "id_modulo": id_mod,
            "id_docente": id_doc,
            "pos_code": pos_code,
            **{f"{k}_completadas": v for k, v in completadas.items()},
        }

    def _cargar_techo_convenio(self, resoluciones, nombre_modulo, nombre_programa, pos_code, doc_id, institucion,
                               id_tiempo, calidad, registro=None) -> Dict[str, Any]:
        """Fila de convenio de un programa con una institución; idempotente por clave_convenio."""
        from services.instituciones_convenio import canonizar_o_registrar_institucion

        if not pos_code or not resoluciones.get("institucion_cliente"):
            return {"tipo": "techo_convenio", "status": "staged", "motivo": "Convenio sin POS o sin institución"}
        id_mod = self.resolver_o_crear_modulo(
            nombre_modulo or pos_code, pos_code=pos_code, doc_id=doc_id, institucion=institucion,
            programa=nombre_programa,
        )
        existentes = [n for (n,) in self.db.query(FactTechoConvenio.institucion).distinct().all()]
        canon, id_conv, score, estado_inst = canonizar_o_registrar_institucion(
            resoluciones["institucion_cliente"], existentes
        )
        fecha_ini = resoluciones.get("fecha_inicio")
        # Fila repetida tal cual -> mismo hecho; otro pago del mismo convenio (otro monto) -> otro hecho
        import hashlib
        clave = hashlib.sha1("|".join(str(x) for x in (
            pos_code, canon.upper(), fecha_ini, resoluciones.get("monto_convenio"), resoluciones.get("n_inscritos"),
        )).encode("utf-8")).hexdigest()
        if registro and not self._reclamar_fila_origen(registro.get("clave_origen"), doc_id, "fact_techo_convenio", registro.get("clave_contenido"), subclave=clave):
            return {"tipo": "techo_convenio", "status": "skipped", "motivo": "Fila de origen ya cargada"}

        hecho = self.db.query(FactTechoConvenio).filter(FactTechoConvenio.clave_convenio == clave).first()
        if hecho is None:
            hecho = FactTechoConvenio(clave_convenio=clave, id_modulo=id_mod, institucion=canon, fecha_inicio=fecha_ini)
            self.db.add(hecho)
        hecho.id_convenio_catalogo = id_conv
        hecho.id_tiempo = id_tiempo
        hecho.id_documento = doc_id
        for campo in ("monto_convenio", "n_inscritos", "gestion", "fecha_fin"):
            setattr(hecho, campo, resoluciones.get(campo))
        motivos = [m for m in (resoluciones.get("motivo_techo"),) if m]
        if estado_inst == "DUDOSA":
            motivos.append(f"INSTITUCION_DUDOSA: '{resoluciones['institucion_cliente']}' ({score:.0f}%)")
            if not self.solo_revision:
                self.db.add(LogInconsistencia(
                    id_documento=doc_id,
                    fila_origen=None,
                    campo_afectado="institucion_convenio",
                    valor_recibido=str(resoluciones["institucion_cliente"])[:2000],
                    valor_esperado="institución canónica de cat_institucion_convenio",
                    tipo_regla="VALOR_FUERA_DE_CATALOGO",
                    severidad="MEDIA",
                    estado_resolucion="PENDIENTE",
                    descripcion=f"CAT-L7: institución de convenio dudosa ({score:.0f}% similitud).",
                ))
        elif score < 100.0:
            motivos.append(f"INSTITUCION_FUZZY: '{resoluciones['institucion_cliente']}' -> '{canon}' ({score:.0f})")
        hecho.requiere_revision = bool(resoluciones.get("motivo_techo")) or bool(calidad.get("requiere_revision")) or estado_inst == "DUDOSA"
        hecho.motivo_revision = ("; ".join(motivos) or None) and "; ".join(motivos)[:300]
        self.db.flush()
        return {
            "tipo": "techo_convenio",
            "status": "loaded",
            "id_hecho": hecho.id_hecho_techo,
            "institucion": canon,
            "monto_convenio": resoluciones.get("monto_convenio"),
        }

    # ── 3b. Hecho financiero (FU-L2) ────────────────────────────────────────
    def _cargar_hecho_financiero(self, registro, resoluciones, doc_id, id_est, fk_estado_est, id_tiempo,
                                 nombre_modulo, pos_code, institucion, confianza_ia, requiere_rev) -> Dict[str, Any]:
        """
        Hecho de fact_situacion_financiera. FU-L2: una fila de cobranza produce un hecho de SITUACION (deuda,
        cuotas en mora, estado de la fuente) y un hecho PAGO_MES por mes con pago (cuotas y deuda NULL).
        - La mora la decide DA3 (`regla_mora`): estado_cartera = 'Mora' si cuotas_impagas >= 2; el estado que
          trae la fuente se guarda aparte, solo descriptivo (estado_cartera_fuente).
        - Idempotencia: la situación reclama la clave de la fila; cada pago, la clave de la fila + su mes.
        - Un pago y una situación (o dos pagos) con la misma clave única (estudiante, módulo, día) se suman en
          un solo hecho: lo pagado se acumula y las cuotas y la deuda no se pierden.
        """
        from services.regla_mora import estado_cartera_da3
        from core.esquema_opcional import columnas_fu_l2

        tipo_hecho = resoluciones.get("tipo_hecho_fin")  # None: camino genérico anterior a FU-L2
        subclave = resoluciones.get("subclave_fila")
        if not self._reclamar_fila_origen(registro.get("clave_origen"), doc_id, "fact_situacion_financiera",
                                          registro.get("clave_contenido"), subclave=subclave):
            return {"tipo": "financiero", "status": "skipped", "motivo": "Fila de origen ya cargada"}
        for aviso in resoluciones.get("avisos_cobranza") or []:
            self._registrar_aviso_cobranza(doc_id, *aviso)
        if resoluciones.get("_revision_fila"):
            requiere_rev = True

        es_pago = tipo_hecho == "PAGO_MES"
        monto_deuda = None if es_pago else float(resoluciones.get("monto_deuda") or 0.0)
        monto_pagado = float(resoluciones.get("monto_pagado") or 0.0)
        concepto = resoluciones.get("concepto") or resoluciones.get("concepto_financiero")
        cuotas_impagas = None if es_pago else int(resoluciones.get("cuotas_impagas") or 0)
        estado_cartera = estado_cartera_da3(cuotas_impagas)   # DA3: una sola regla de mora
        tipo_alerta_fin = None if es_pago else calcular_tipo_alerta_financiera(cuotas_impagas)  # un pago no es una alerta
        opcionales = columnas_fu_l2(self.db, "fact_situacion_financiera")
        extra = {c: resoluciones.get(c) for c in ("estado_cartera_fuente", "dias_mora") if c in opcionales}

        if not id_est:
            return {
                "tipo": "financiero",
                "status": "staged",
                "fk_estado": "C",
                "motivo": "Estudiante no resuelto derivado a Cola de Revisión Humana"
            }

        id_mod_fin = self.resolver_o_crear_modulo(
            nombre_modulo, pos_code=pos_code, doc_id=doc_id, institucion=institucion
        ) if nombre_modulo else None

        nuevo = {
            "id_estudiante": id_est,
            "id_modulo": id_mod_fin,
            "id_tiempo": id_tiempo,
            "id_documento": doc_id,
            "concepto": concepto,
            "monto_deuda": monto_deuda,
            "monto_pagado": monto_pagado,
            "cuotas_impagas": cuotas_impagas,
            "estado_cartera": estado_cartera,
            "tipo_alerta": tipo_alerta_fin,
            "nivel_confianza_ia": confianza_ia,
            "requiere_revision": requiere_rev,
            "fk_estado": fk_estado_est,
            **extra,
        }

        if self.diferir_eval and self.db.get_bind().dialect.name == "postgresql":
            if id_tiempo is None:
                # Sin fecha no hay clave única (NULL distinto de NULL): cada hecho sin tiempo va aparte
                clave = (id_est, id_mod_fin or 0, -len(self._fin_pendientes) - 1)
            else:
                clave = (id_est, id_mod_fin or 0, id_tiempo)
                previo = self._fin_pendientes.get(clave)
                if previo is not None:
                    nuevo = fusionar_hechos_financieros(previo, nuevo)
            self._fin_pendientes[clave] = nuevo
            return {
                "tipo": "financiero",
                "status": "loaded",
                "id_hecho": None,
                "id_estudiante": id_est,
                "tipo_alerta": nuevo["tipo_alerta"],
                "fk_estado": fk_estado_est,
            }

        # Upsert sobre índice único (id_estudiante, COALESCE(id_modulo, 0), id_tiempo)
        existente = self.db.query(FactSituacionFinanciera).filter(
            FactSituacionFinanciera.id_estudiante == id_est,
            func.coalesce(FactSituacionFinanciera.id_modulo, 0) == (id_mod_fin or 0),
            FactSituacionFinanciera.id_tiempo == id_tiempo
        ).first() if id_tiempo is not None else None

        if existente:
            previo = {c: getattr(existente, c) for c in nuevo}
            previo["monto_pagado"] = float(previo["monto_pagado"] or 0.0)
            if previo.get("monto_deuda") is not None:
                previo["monto_deuda"] = float(previo["monto_deuda"])
            # FU-L2: situación y pagos de la misma clave se suman; el camino genérico sigue reemplazando
            fusion = fusionar_hechos_financieros(previo, nuevo) if tipo_hecho else {**previo, **nuevo}
            for c, v in fusion.items():
                if c in ("id_estudiante", "id_tiempo"):
                    continue
                if c in ("id_modulo", "id_documento", "concepto") and not v:
                    continue
                setattr(existente, c, v)
            fact_id = existente.id_hecho_fin
            tipo_alerta_fin = fusion["tipo_alerta"]
        else:
            # NULL explícito: sin esto el ORM aplica el DEFAULT de la columna (0 o 'NORMAL') a un pago mensual
            nuevo_hecho = FactSituacionFinanciera(**{
                c: (null() if v is None and c in ("monto_deuda", "cuotas_impagas", "tipo_alerta") else v)
                for c, v in nuevo.items()})
            self.db.add(nuevo_hecho)
            self.db.flush()
            fact_id = nuevo_hecho.id_hecho_fin

        return {
            "tipo": "financiero",
            "status": "loaded",
            "id_hecho": fact_id,
            "id_estudiante": id_est,
            "tipo_alerta": tipo_alerta_fin,
            "fk_estado": fk_estado_est
        }

    def _registrar_aviso_modulo(self, doc_id: Optional[int], valor: str, detalle: str) -> None:
        """Acumula un valor de módulo rechazado o no encontrado para registrarlo en log_inconsistencias."""
        limpio = (valor or "").strip()[:200]
        if not limpio:
            return
        clave = (doc_id, limpio)
        n, det = self._avisos_modulo.get(clave, (0, detalle))
        self._avisos_modulo[clave] = (n + 1, det)

    def registrar_avisos_modulo(self) -> int:
        """Escribe en log_inconsistencias los valores de módulo fuera de catálogo (PENDIENTE)."""
        if not self._avisos_modulo or self.solo_revision:
            self._avisos_modulo = {}
            return 0
        n_reg = 0
        for (doc_id, valor), (n, detalle) in sorted(self._avisos_modulo.items(), key=lambda kv: str(kv[0])):
            self.db.add(LogInconsistencia(
                id_documento=doc_id,
                fila_origen=None,
                campo_afectado="modulo",
                valor_recibido=valor[:2000],
                valor_esperado="módulo válido del catálogo (dim_modulo)",
                tipo_regla="VALOR_FUERA_DE_CATALOGO",
                severidad="MEDIA",
                estado_resolucion="PENDIENTE",
                descripcion=f"CAT-L1: {n} {plural(n, 'fila', 'filas')} con módulo fuera de catálogo ({detalle}).",
            ))
            n_reg += 1
        self._avisos_modulo = {}
        self.db.flush()
        return n_reg

    def _registrar_aviso_cobranza(self, doc_id: Optional[int], motivo: str, campo: str, valor: str) -> None:
        """Acumula un aviso de calidad de cobranza; se registra agregado (uno por documento, motivo y campo)."""
        clave = (doc_id, motivo, campo)
        n, ejemplos = self._avisos_cobranza.get(clave, (0, []))
        if valor not in ejemplos and len(ejemplos) < 5:
            ejemplos = ejemplos + [valor]
        self._avisos_cobranza[clave] = (n + 1, ejemplos)

    def registrar_avisos_cobranza(self) -> int:
        """
        Escribe en log_inconsistencias los avisos de cobranza acumulados, uno por (documento, motivo, campo),
        con el número de filas y hasta 5 valores de ejemplo (conteos, montos o estados; sin datos personales).
        VALOR_FUERA_DE_CATALOGO queda PENDIENTE (lo revisa una persona); los demás, REGISTRADO (informativo).
        """
        if not self._avisos_cobranza or self.solo_revision:
            self._avisos_cobranza = {}
            return 0
        from services.cobranza_canonica import _motivo
        motivo_catalogo = _motivo("valor_fuera_de_catalogo", "VALOR_FUERA_DE_CATALOGO")
        n_reg = 0
        for (doc_id, motivo, campo), (n, ejemplos) in sorted(self._avisos_cobranza.items(), key=lambda kv: str(kv[0])):
            pendiente = motivo == motivo_catalogo
            self.db.add(LogInconsistencia(
                id_documento=doc_id, fila_origen=None, campo_afectado=campo[:100],
                valor_recibido="; ".join(ejemplos)[:2000],
                valor_esperado="valor del vocabulario de cartera" if pendiente else "número >= 0",
                tipo_regla=motivo, severidad="MEDIA" if pendiente else "BAJA",
                estado_resolucion="PENDIENTE" if pendiente else "REGISTRADO",
                descripcion=f"FU-L2: {n} {plural(n, 'fila', 'filas')} de cobranza con {motivo} en {campo} (registro agregado).",
            ))
            n_reg += 1
        self._avisos_cobranza = {}
        self.db.flush()
        return n_reg

    def _registrar_aviso_acta(self, doc_id: Optional[int], motivo: str, campo: str, valor: str) -> None:
        """Acumula un aviso de calidad de acta; se registra agregado (uno por documento, motivo y campo). Sin datos personales."""
        clave = (doc_id, motivo, campo)
        n, ejemplos = self._avisos_acta.get(clave, (0, []))
        if valor not in ejemplos and len(ejemplos) < 5:
            ejemplos = ejemplos + [valor]
        self._avisos_acta[clave] = (n + 1, ejemplos)

    def registrar_avisos_acta(self) -> int:
        """
        Escribe en log_inconsistencias los avisos de acta acumulados (NOTA_FUERA_DE_RANGO, VALOR_FUERA_DE_CATALOGO,
        CERO_COMO_INASISTENCIA), uno por (documento, motivo, campo), con el número de celdas y una descripción genérica del
        valor (nunca el valor: puede ser una CI o un apellido). Los dos primeros quedan PENDIENTE (revisión); el cero
        como inasistencia es informativo (REGISTRADO). El motivo legible en la bandeja lo pule FU-L7.
        """
        if not self._avisos_acta or self.solo_revision:
            self._avisos_acta = {}
            return 0
        from services import acta_canonica
        informativo = acta_canonica.motivo("cero_inasistencia", "CERO_COMO_INASISTENCIA")
        n_reg = 0
        for (doc_id, motivo, campo), (n, ejemplos) in sorted(self._avisos_acta.items(), key=lambda kv: str(kv[0])):
            pendiente = motivo != informativo
            self.db.add(LogInconsistencia(
                id_documento=doc_id, fila_origen=None, campo_afectado=campo[:100],
                valor_recibido="; ".join(ejemplos)[:2000],
                valor_esperado="nota numérica de 0 a 100 o texto del vocabulario" if pendiente else "0 con estado Deserción o Abandono",
                tipo_regla=motivo, severidad="MEDIA" if pendiente else "BAJA",
                estado_resolucion="PENDIENTE" if pendiente else "REGISTRADO",
                descripcion=f"FU-L4: {n} {plural(n, 'celda', 'celdas')} de acta con {motivo} en {campo} (registro agregado).",
            ))
            n_reg += 1
        self._avisos_acta = {}
        self.db.flush()
        return n_reg

    @staticmethod
    def _puntuacion_en_escala(puntuacion: float, escala_max: Optional[float], tipo_pregunta: Optional[str]) -> bool:
        """DA1 (FU-L5): una puntuación vale si está en [1, escala_max]; el NPS en escala 10 admite el 0."""
        escala = float(escala_max or 5)
        minimo = 0.0 if (tipo_pregunta == "NPS" and escala == 10) else 1.0
        return minimo <= float(puntuacion) <= escala

    def _registrar_aviso_encuesta(self, doc_id: Optional[int], hoja: Optional[str], motivo: str, pregunta: str, ejemplo: str) -> None:
        """Acumula un aviso de calidad de encuesta; se registra agregado (uno por documento, hoja, pregunta y motivo), sin el valor."""
        from pipeline.lector_hojas import enmascarar_texto
        clave = (doc_id, enmascarar_texto(hoja or ""), str(pregunta), motivo)
        n, ejemplos = self._avisos_encuesta.get(clave, (0, []))
        if ejemplo not in ejemplos and len(ejemplos) < 3:
            ejemplos = ejemplos + [ejemplo]
        self._avisos_encuesta[clave] = (n + 1, ejemplos)

    def registrar_avisos_encuesta(self) -> int:
        """
        Escribe en log_inconsistencias los avisos de encuesta acumulados, uno por (documento, hoja, pregunta, motivo): el número
        de respuestas y un ejemplo publicable (una etiqueta del diccionario o la forma del texto, nunca el texto). Es idempotente:
        si el aviso ya existe (la misma consolidación repetida) se reemplaza, no se duplica. SIN_INFORMACION es informativo
        (REGISTRADO); los demás quedan PENDIENTE para la bandeja (FU-L7). Devuelve cuántos escribió.
        """
        if not self._avisos_encuesta or self.solo_revision:
            self._avisos_encuesta = {}
            return 0
        from services import encuesta_canonica
        n_reg = 0
        for (doc_id, hoja, pregunta, motivo), (n, ejemplos) in sorted(self._avisos_encuesta.items(), key=lambda kv: str(kv[0])):
            campo = f"{hoja[:24]}::{pregunta}"[:100]
            estado = encuesta_canonica.estado_aviso(motivo)
            pendiente = estado == "PENDIENTE"
            descripcion = (f"FU-L5: {n} {plural(n, 'respuesta', 'respuestas')} con {motivo} en la pregunta «{pregunta[:150]}» de la hoja «{hoja[:60]}» "
                           f"(registro agregado).")
            valor = "; ".join(ejemplos)[:2000]
            previo = self.db.query(LogInconsistencia).filter(
                LogInconsistencia.id_documento == doc_id, LogInconsistencia.tipo_regla == motivo,
                LogInconsistencia.campo_afectado == campo, LogInconsistencia.descripcion.like("FU-L5:%")).first()
            if previo is not None:
                previo.valor_recibido, previo.descripcion = valor, descripcion
                n_reg += 1
                continue
            self.db.add(LogInconsistencia(
                id_documento=doc_id, fila_origen=None, campo_afectado=campo, valor_recibido=valor,
                valor_esperado="puntuación en [1, escala] o etiqueta del diccionario",
                tipo_regla=motivo, severidad="MEDIA" if pendiente else "BAJA",
                estado_resolucion="PENDIENTE" if pendiente else "REGISTRADO", descripcion=descripcion,
            ))
            n_reg += 1
        self._avisos_encuesta = {}
        self.db.flush()
        return n_reg

    # ── 4. Resolución DimTiempo ──────────────────────────────────────────────
    def resolver_o_crear_tiempo(self, fecha_val: Optional[Any] = None) -> Optional[int]:
        """
        id_tiempo (AAAAMMDD) de la fecha de la fila. Sin fecha válida retorna None: el hecho queda sin
        tiempo y con requiere_revision (antes se asignaba 20260501 a todo lo que no traía fecha).
        """
        from services.extraccion_por_encabezado import parsear_fecha

        f = parsear_fecha(fecha_val)
        if f is None:
            return None
        id_tiempo = int(f"{f.year}{f.month:02d}{f.day:02d}")

        if id_tiempo in self._tiempos:
            return id_tiempo
        t_existente = self.db.query(DimTiempo).filter(DimTiempo.id_tiempo == id_tiempo).first()
        if t_existente:
            self._tiempos.add(id_tiempo)
            return t_existente.id_tiempo

        iso = f.isocalendar()
        self.db.add(DimTiempo(
            id_tiempo=id_tiempo,
            fecha=f,
            gestion=f.year,
            semestre=1 if f.month <= 6 else 2,
            trimestre=(f.month - 1) // 3 + 1,
            mes=f.month,
            nombre_mes=MESES_ES[f.month],
            semana_iso=iso[1],
            dia_mes=f.day,
            dia_semana=iso[2],
            nombre_dia=DIAS_ES[iso[2]],
            es_fin_semana=iso[2] >= 6,
            periodo_mes=f"{f.year}-{f.month:02d}",
        ))
        self.db.flush()
        self._tiempos.add(id_tiempo)
        return id_tiempo

    # ── 5. Carga de un Registro Procesado Individual ─────────────────────────
    def _reclamar_fila_origen(self, clave: Optional[str], doc_id: Optional[int], tabla: str,
                              clave_contenido: Optional[str] = None, subclave: Optional[str] = None,
                              inmediato: bool = False) -> bool:
        """True si la fila de origen aún no se cargó (la reclama); False si ya existe. Sin clave: siempre True.

        La fila cuenta como ya cargada si existe su clave por archivo o su clave por contenido; así un archivo
        re-exportado (otra huella, mismo contenido) no vuelve a sumar. Se registran ambas claves."""
        import hashlib
        raw_claves = [c for c in (clave, clave_contenido) if c]
        if not raw_claves:
            return True
        if subclave:
            claves = [hashlib.sha256(f"{c}|{subclave}".encode("utf-8")).hexdigest() for c in raw_claves]
        else:
            claves = [c[:64] for c in raw_claves]

        if not inmediato and self.diferir_eval and self.db.get_bind().dialect.name == "postgresql":
            if self._cfo_existentes is None:
                self._cfo_existentes = {
                    r[0] for r in self.db.execute(text("SELECT clave FROM carga_fila_origen")).fetchall()
                }
            if any(c in self._cfo_existentes or c in self._cfo_pendientes for c in claves):
                return False
            for c in claves:
                self._cfo_pendientes[c] = (doc_id, tabla)
                self._cfo_existentes.add(c)
            return True

        try:
            existe = self.db.execute(text("SELECT 1 FROM carga_fila_origen WHERE clave = ANY(:cs) LIMIT 1")
                                     if self.db.get_bind().dialect.name == "postgresql"
                                     else text("SELECT 1 FROM carga_fila_origen WHERE clave IN (" + ",".join(f":c{i}" for i in range(len(claves))) + ") LIMIT 1"),
                                     {"cs": claves} if self.db.get_bind().dialect.name == "postgresql" else {f"c{i}": c for i, c in enumerate(claves)}).first()
            nuevas = False
            for c in claves:
                r = self.db.execute(text(
                    "INSERT INTO carga_fila_origen (clave, id_documento, tabla) VALUES (:c, :d, :t) "
                    "ON CONFLICT (clave) DO NOTHING RETURNING clave"), {"c": c, "d": doc_id, "t": tabla}).first()
                nuevas = nuevas or r is not None
                if self._cfo_existentes is not None:
                    self._cfo_existentes.add(c)
            return existe is None and nuevas
        except Exception as exc:
            if self.db.get_bind().dialect.name != "postgresql" and "no such table" in str(exc).lower():
                return True
            raise

    def _cargar_meta_planificacion(self, resoluciones: Dict[str, Any], doc_id: Optional[int], registro: Dict[str, Any]) -> Dict[str, Any]:
        if self.solo_revision:
            return {"tipo": "planificacion_meta", "status": "skipped_solo_revision"}
        clave_origen = (registro.get("clave_origen") or "")[:64]
        clave_cont = (registro.get("clave_contenido") or clave_origen)[:64]
        if not self._reclamar_fila_origen(clave_origen, doc_id, "dim_meta", clave_cont, inmediato=True):
            return {"tipo": "planificacion_meta", "status": "skipped", "motivo": "Meta de planificación ya cargada"}
        gestion = int(resoluciones["gestion"])
        mes = int(resoluciones["mes"])
        id_tiempo = self.resolver_o_crear_tiempo(date(gestion, mes, 1))
        meta_obj = DimMeta(
            categoria=str(resoluciones["categoria"])[:50],
            id_tiempo=id_tiempo,
            monto_meta=resoluciones.get("monto_meta"),
            tipo_programa=resoluciones.get("tipo_programa"),
            id_documento=doc_id,
            clave_fila_origen=clave_origen or None,
            celda_origen=resoluciones.get("celda_origen"),
        )
        self.db.add(meta_obj)
        self.db.flush()
        return {"tipo": "planificacion_meta", "status": "loaded", "id_meta": meta_obj.id_meta}

    def _cargar_planificacion_programa(self, resoluciones: Dict[str, Any], doc_id: Optional[int], registro: Dict[str, Any]) -> Dict[str, Any]:
        if self.solo_revision:
            return {"tipo": "planificacion", "status": "skipped_solo_revision"}
        clave_origen = (registro.get("clave_origen") or "")[:64]
        clave_cont = (registro.get("clave_contenido") or clave_origen)[:64]
        if not self._reclamar_fila_origen(clave_origen, doc_id, "fact_planificacion_programa", clave_cont, inmediato=True):
            return {"tipo": "planificacion", "status": "skipped", "motivo": "Fila de planificación ya cargada"}

        fecha_plan = resoluciones.get("fecha_plan")
        id_tiempo_plan = self.resolver_o_crear_tiempo(fecha_plan) if fecha_plan is not None else None
        pos_fuente = resoluciones.get("pos_code_fuente")
        nombre_prog = resoluciones.get("nombre_programa")
        id_modulo = (
            self.resolver_o_crear_modulo(nombre_prog or pos_fuente, pos_code=pos_fuente, doc_id=doc_id, programa=nombre_prog)
            if pos_fuente
            else None
        )
        # FU-L3: el origen de la captación (mes y prioridad de la hoja) viaja en el JSON de la fila, sin columnas nuevas
        payload_fuente = dict(resoluciones.get("payload_fuente") or {})
        fecha_capt = resoluciones.get("fecha_captacion")
        if fecha_capt is not None:
            payload_fuente["mes_captacion"] = fecha_capt.isoformat()
        if resoluciones.get("prioridad_captacion") is not None:
            payload_fuente["prioridad_captacion"] = int(resoluciones["prioridad_captacion"])
        hecho = FactPlanificacionPrograma(
            id_modulo=id_modulo,
            id_tiempo_plan=id_tiempo_plan,
            id_documento=doc_id,
            clave_fila_origen=clave_origen,
            clave_contenido=clave_cont.ljust(64, "0")[:64],
            hoja=str(resoluciones.get("hoja") or "Desconocida")[:200],
            fila_excel=int(resoluciones.get("fila_excel") or 0),
            pos_code_fuente=pos_fuente,
            nombre_programa=nombre_prog,
            tipo_programa=resoluciones.get("tipo_programa"),
            escuela=resoluciones.get("escuela"),
            origen_programa=resoluciones.get("origen_programa"),
            diseno_curricular=resoluciones.get("diseno_curricular"),
            fecha_notificacion=resoluciones.get("fecha_notificacion"),
            fecha_inicio_plan=resoluciones.get("fecha_inicio_plan"),
            fecha_fin_plan=resoluciones.get("fecha_fin_plan"),
            duracion_meses=resoluciones.get("duracion_meses"),
            estado_fuente=resoluciones.get("estado_fuente"),
            notificado=resoluciones.get("notificado"),
            costo_programa=resoluciones.get("costo_programa"),
            costo_descuento_20=resoluciones.get("costo_descuento_20"),
            tarifa_contado_100=resoluciones.get("tarifa_contado_100"),
            tarifa_contado_80=resoluciones.get("tarifa_contado_80"),
            punto_equilibrio=resoluciones.get("punto_equilibrio"),
            leads_fuente=resoluciones.get("leads_fuente"),
            reservas_fuente=resoluciones.get("reservas_fuente"),
            inscritos_fuente=resoluciones.get("inscritos_fuente"),
            pauta_ejecutada=resoluciones.get("pauta_ejecutada"),
            pauta_asignada=resoluciones.get("pauta_asignada"),
            payload_fuente=payload_fuente or None,
            requiere_revision=bool((registro.get("calidad") or {}).get("requiere_revision", False)),
        )
        self.db.add(hecho)
        self.db.flush()
        # FU-L3 (DA6): la captación válida de este programa y mes pasa a fact_marketing, una sola vez por POS x mes
        if id_modulo and fecha_capt and resoluciones.get("leads_fuente") is not None and resoluciones.get("inscritos_fuente") is not None:
            self._recalcular_captacion(id_modulo, fecha_capt)
        return {"tipo": "planificacion", "status": "loaded", "id_hecho": hecho.id_planificacion}

    def _recalcular_captacion(self, id_modulo: int, mes: date) -> Optional[Dict[str, Any]]:
        """
        FU-L3 (DA6). Deja en `fact_marketing.leads_captacion` / `inscritos_captacion` del programa y mes la cifra de UNA
        sola hoja: entre las filas válidas de `fact_planificacion_programa` (ambos datos, 0 <= inscritos <= leads) con
        ese programa y mes, gana la hoja de menor prioridad (detalle mensual visible antes que tabla por programa u
        oculta rescatada) y se suman sus filas. Es un recálculo, no una suma: el resultado no depende del orden de
        carga ni se duplica al recargar. No toca `inscritos` (inscripciones individuales: KPI-21 y pronóstico).
        """
        from services import captacion_dw
        if FactMarketing is None or self.resolver_o_crear_tiempo(mes) is None:   # asegura la fila de dim_tiempo del mes
            return None
        return captacion_dw.recalcular(self.db, id_modulo, mes)

    def cargar_registro(self, registro: Dict[str, Any], id_usuario: Optional[int] = None) -> Dict[str, Any]:
        """
        Procesa una fila estructurada del pipeline y la persiste en el DW.
        El ruteo es determinista según dim_origen_documental.tipo_fuente (#8):
        - COBRANZA -> fact_situacion_financiera
        - ACTA / MOODLE -> fact_rendimiento_academico
        - ADMISION -> dim_estudiante
        """
        doc_id = registro.get("doc_id")
        self._texto_beto = registro.get("beto_texto")
        origen_doc = None
        if doc_id:
            if doc_id not in self._origen_por_doc:
                self._origen_por_doc[doc_id] = self.db.query(DimOrigenDocumental).filter(
                    DimOrigenDocumental.id_documento == doc_id
                ).first()
            origen_doc = self._origen_por_doc[doc_id]

        tipo_fuente = (
            registro.get("tipo_fuente")
            or (origen_doc.tipo_fuente if origen_doc else None)
            or ""
        ).upper().strip()

        tipo_escala = (
            registro.get("tipo_escala")
            or (origen_doc.tipo_escala if origen_doc else None)
        )
        institucion = (
            registro.get("institucion")
            or (origen_doc.institucion if origen_doc else None)
            or "GiraGroup Posgrado"
        )

        # Determinar categoría determinísticamente desde tipo_fuente si existe
        if (registro.get("categoria") or "").lower() in ("planificacion", "planificacion_meta"):
            categoria = registro.get("categoria").lower()
        elif tipo_fuente == "COBRANZA":
            categoria = "financiero"
        elif tipo_fuente == "PLANIFICACION":
            categoria = "planificacion"
        elif tipo_fuente in ("ACTA", "MOODLE"):
            categoria = "academico"
        elif tipo_fuente == "EVALUACION_DOCENTE":
            categoria = "evaluacion_docente"
        elif tipo_fuente in ("EGRESOS", "TECHOS", "RENTABILIDAD"):
            categoria = "rentabilidad"
        elif tipo_fuente in ("MARKETING", "ADMISION"):
            categoria = "marketing" if tipo_fuente == "MARKETING" else "admision"
        else:
            categoria = (registro.get("categoria") or "academico").lower()

        resoluciones = registro.get("resoluciones") or {}
        calidad = registro.get("calidad") or {}

        if categoria == "planificacion_meta":
            return self._cargar_meta_planificacion(resoluciones, doc_id, registro)
        if categoria == "planificacion":
            return self._cargar_planificacion_programa(resoluciones, doc_id, registro)

        # 1. Extraer identificadores y nombres
        est_dict = resoluciones.get("estudiante") or {}
        fk_res = est_dict.get("fk_resolucion") or {}
        ci_est = fk_res.get("ci") or resoluciones.get("ci")
        ci_comp_est = fk_res.get("ci_complemento")
        ci_num_est = fk_res.get("ci_numero")
        nombre_est = fk_res.get("nombre_resuelto") or est_dict.get("valor_extraido") or resoluciones.get("nombre_estudiante")

        doc_info = resoluciones.get("docente") or {}
        nombre_docente = doc_info.get("valor_extraido") if isinstance(doc_info, dict) else (doc_info if isinstance(doc_info, str) else None)

        mod_info = resoluciones.get("modulo") or {}
        prog_info = resoluciones.get("programa") or {}
        nombre_modulo = None
        nombre_programa = None
        pos_code = None
        if isinstance(mod_info, dict):
            nombre_modulo = mod_info.get("valor_extraido")
        elif isinstance(mod_info, str):
            nombre_modulo = mod_info

        if isinstance(prog_info, dict):
            nombre_programa = prog_info.get("valor_extraido")
            meta = prog_info.get("metadata") or {}
            pos_code = meta.get("pos_canonico")
        elif isinstance(prog_info, str):
            nombre_programa = prog_info

        if not nombre_modulo and nombre_programa:
            nombre_modulo = nombre_programa

        confianza_ia = resoluciones.get("nivel_confianza_ia", 0.85)
        requiere_rev = calidad.get("requiere_revision", False)
        es_resuelto_humano = bool(
            calidad.get("resuelto_por_humano")
            or registro.get("forzar_resolucion_humana")
        )

        # Buscar fecha en entidades NER si existe
        fecha_encontrada = resoluciones.get("fecha")
        if not fecha_encontrada:
            for ent in registro.get("entidades_ner") or []:
                if ent.get("tipo") == "FECHA":
                    fecha_encontrada = ent.get("valor")
                    break

        # 2. Resolver FKs
        # Una fila de encuesta genera ~15 registros con el mismo estudiante: la misma entrada da el mismo resultado.
        # FU-L2: los pagos mensuales de una fila de cobranza resuelven la identidad con la fecha de la fila
        # (`fecha_identidad`), no con la del mes del pago: mismo estudiante para la situación y sus pagos.
        fecha_identidad = resoluciones["fecha_identidad"] if "fecha_identidad" in resoluciones else fecha_encontrada
        clave_est = (ci_est, ci_num_est, ci_comp_est, nombre_est, doc_id, confianza_ia, institucion, nombre_programa or nombre_modulo,
                     es_resuelto_humano, nombre_modulo, str(fecha_identidad))
        if clave_est in self._cache_estudiante:
            id_est, fk_estado_est = self._cache_estudiante[clave_est]
        else:
            id_est, fk_estado_est = self.resolver_o_crear_estudiante(
                ci=ci_est,
                nombre=nombre_est,
                doc_id=doc_id,
                confianza_ia=confianza_ia,
                institucion=institucion,
                programa=nombre_programa or nombre_modulo,
                forzar_resolucion_humana=es_resuelto_humano,
                modulo=nombre_modulo,
                fecha=fecha_identidad,
                ci_complemento=ci_comp_est,
                ci_numero=ci_num_est,
            )
            self._cache_estudiante[clave_est] = (id_est, fk_estado_est)
        id_tiempo = self.resolver_o_crear_tiempo(fecha_encontrada)
        if id_tiempo is None:
            requiere_rev = True  # hecho sin fecha: no se le asigna un período inventado

        # 3a. Ruteo ADMISION -> DimEstudiante
        if categoria == "admision":
            if FactMarketing and not id_tiempo and (pos_code or nombre_modulo):
                self._registrar_staging_si_nuevo(StagingEntidadNoResuelta(
                    id_documento=doc_id, tipo_entidad="MODULO", texto_original=f"{pos_code or nombre_modulo} | sin fecha válida"[:2000],
                    fk_estado="C", motivo="FECHA_INSCRIPCION_INVALIDA", nivel_confianza=confianza_ia, resuelto=False))
            if FactMarketing and id_tiempo and (pos_code or nombre_modulo):
                # Cada inscrito (resuelto o no como persona) suma 1 a fact_marketing del programa y mes (alimenta ALUMNOS_* del forecast)
                # El nombre del programa puede faltar (la etiqueta se pierde si el valor trae ':'): el código POS basta
                id_mod_adm = self.resolver_o_crear_modulo(nombre_modulo or pos_code, pos_code=pos_code, doc_id=doc_id, institucion=institucion)
                if not id_mod_adm:
                    self._registrar_staging_si_nuevo(StagingEntidadNoResuelta(
                        id_documento=doc_id, tipo_entidad="MODULO", texto_original=f"{pos_code or nombre_modulo} | {fecha_encontrada}"[:2000],
                        fk_estado="C", motivo="POS_NO_EN_DIM_MODULO", nivel_confianza=confianza_ia, resuelto=False))
                elif not self.solo_revision:
                    if not self._reclamar_fila_origen(registro.get("clave_origen"), doc_id, "fact_marketing", registro.get("clave_contenido")):
                        return {"tipo": "admision", "status": "skipped", "motivo": "Fila de origen ya cargada"}
                    # FU-L3: la fila lleva su documento: borrar el documento retira sus inscripciones (antes quedaban y,
                    # al volver a subir el libro, se sumaban otra vez: ×2)
                    if self.diferir_eval and self.db.get_bind().dialect.name == "postgresql":
                        clave_mkt = (id_mod_adm, id_tiempo, doc_id)
                        acc = self._mkt_pendientes.get(clave_mkt)
                        if acc is None:
                            self._mkt_pendientes[clave_mkt] = {
                                "leads": 0, "reservas": 0, "inscritos": 1,
                                "leads_captacion": None, "inscritos_captacion": None, "costo_programa": 0.0,
                            }
                        else:
                            acc["inscritos"] += 1
                    else:
                        mkt = self.db.query(FactMarketing).filter_by(id_modulo=id_mod_adm, id_tiempo=id_tiempo, id_documento=doc_id).first()
                        if mkt:
                            mkt.inscritos = (mkt.inscritos or 0) + 1
                        else:
                            self.db.add(FactMarketing(id_modulo=id_mod_adm, id_tiempo=id_tiempo, leads=0, reservas=0, inscritos=1,
                                                      costo_programa=0.0, id_documento=doc_id))
                        self.db.flush()
            if not id_est:
                return {
                    "tipo": "admision",
                    "status": "staged",
                    "fk_estado": "C",
                    "motivo": "Postulante no resuelto derivado a Cola de Revisión Humana"
                }
            if self.solo_revision:
                return {
                    "tipo": "admision",
                    "status": "skipped_solo_revision",
                    "id_estudiante": id_est,
                    "fk_estado": fk_estado_est
                }
            return {
                "tipo": "admision",
                "status": "loaded",
                "id_estudiante": id_est,
                "fk_estado": fk_estado_est
            }

        if self.solo_revision:
            prog_visto = nombre_programa or nombre_modulo
            if categoria == "academico" and id_est and prog_visto:
                self._programas_vistos_est.setdefault(id_est, set()).add(prog_visto)
            return {
                "tipo": categoria,
                "status": "staged" if not id_est else "skipped_solo_revision",
                "fk_estado": fk_estado_est,
            }

        # 3b. Ruteo COBRANZA -> FactSituacionFinanciera (#8, #9)
        if categoria == "financiero":
            return self._cargar_hecho_financiero(
                registro, resoluciones, doc_id, id_est, fk_estado_est, id_tiempo, nombre_modulo, pos_code,
                institucion, confianza_ia, requiere_rev,
            )

        # 3c. Ruteo EVALUACION_DOCENTE -> FactEvaluacionDocente (una fila por respuesta)
        if categoria == "evaluacion_docente" and FactEvaluacionDocente:
            # FU-L5: avisos de calidad de la lectura (sin respuesta por 0, fuera de escala, respuesta cruzada, etiqueta desconocida);
            # se acumulan agregados por hoja y pregunta y se escriben al cerrar la consolidación (nunca el valor).
            for aviso in resoluciones.get("avisos_encuesta") or []:
                self._registrar_aviso_encuesta(doc_id, resoluciones.get("hoja_origen"), *aviso)
            puntuacion_raw = resoluciones.get("puntuacion")
            if puntuacion_raw is None:
                puntuacion_raw = resoluciones.get("rating")
            puntuacion = float(puntuacion_raw) if puntuacion_raw is not None else None
            escala_max = resoluciones.get("escala_max") or (5 if puntuacion is not None else None)
            comentario = resoluciones.get("comentario")
            comentario_str = str(comentario)[:1000] if comentario else None
            pregunta = str(resoluciones.get("pregunta_bloque") or resoluciones.get("criterio") or "Evaluación de desempeño docente")[:500]
            tipo_preg = resoluciones.get("tipo_pregunta") or "DOCENTE"
            if puntuacion is not None and not self._puntuacion_en_escala(puntuacion, escala_max, tipo_preg):
                # DA1: cuenta solo [1, escala_max] (el NPS 0-10 admite el 0). Una puntuación fuera de escala es sin respuesta, nunca 0
                self._registrar_aviso_encuesta(doc_id, resoluciones.get("hoja_origen"), "PUNTUACION_FUERA_DE_ESCALA", pregunta, "número fuera de escala")
                puntuacion = None
                escala_max = None
            if puntuacion is None and not comentario_str:
                # Sin puntaje ni comentario no hay respuesta que guardar: nunca un 5.0 de relleno
                return {"tipo": "evaluacion_docente", "status": "skipped", "motivo": "RESPUESTA_VACIA"}

            id_mod_eval = self.resolver_o_crear_modulo(
                nombre_modulo, pos_code=pos_code, doc_id=doc_id, institucion=institucion
            )
            id_doc_eval = None
            if tipo_preg == "DOCENTE":  # plataforma, atención y NPS no son del docente
                id_doc_eval = self.resolver_o_crear_docente(nombre_docente, doc_id=doc_id) \
                    or self._docente_unico_del_modulo(id_mod_eval)
            if resoluciones.get("anonima") or not (ci_est or nombre_est):
                id_est = None  # respuesta anónima: sin estudiante, no se crea uno ficticio
            motivos_rev = []
            if tipo_preg == "DOCENTE" and not id_doc_eval:
                id_doc_eval = self._docente_del_programa(id_mod_eval)  # único docente del programa en bridge_modulo_docente
                if not id_doc_eval:
                    motivos_rev.append("LIMITACION_FUENTE")  # la encuesta no nombra al docente: no es un caso de revisión
            if not id_tiempo:
                # Decisión Lean (FU-L5/FU-L9): respuestas sin fecha quedan con id_tiempo = NULL
                # (fuera de gestión, sin asignar al último período del programa).
                id_tiempo = None
                motivos_rev.append("LIMITACION_FUENTE")

            clave = resoluciones.get("clave_respuesta")
            if not self._reclamar_fila_origen(registro.get("clave_origen"), doc_id, "fact_evaluacion_docente", registro.get("clave_contenido"), subclave=clave):
                return {"tipo": "evaluacion_docente", "status": "skipped", "motivo": "Fila de origen ya cargada"}
            valores = dict(
                id_docente=id_doc_eval,
                id_modulo=id_mod_eval,
                id_estudiante=id_est,
                id_tiempo=id_tiempo,
                pregunta_bloque=pregunta,
                tipo_pregunta=tipo_preg,
                puntuacion=puntuacion,
                escala_max=escala_max,
                comentario=comentario_str,
                id_documento=doc_id,
                requiere_revision=False,  # informativo: se excluye del conteo de la bandeja (motivo en motivo_revision)
                motivo_revision=", ".join(dict.fromkeys(motivos_rev))[:300] or None,
            )
            if self.diferir_eval and clave:
                # Carga masiva: las respuestas se acumulan y se insertan en páginas al cerrar el documento (finalizar_cargas)
                self._eval_pendientes[clave] = valores
                self._volcar_eval_si_excede()
                return {"tipo": "evaluacion_docente", "status": "loaded", "id_hecho": None, "id_docente": id_doc_eval,
                        "puntuacion": puntuacion, "escala_max": escala_max}
            existente_eval = self.db.query(FactEvaluacionDocente).filter(
                FactEvaluacionDocente.clave_respuesta == clave
            ).first() if clave else None
            if existente_eval:  # mismo archivo subido otra vez: se actualiza, no se duplica
                if existente_eval.motivo_revision == "RESUELTO_HUMANO":  # lo que decidió la bandeja no se pisa
                    for k in ("id_docente", "id_tiempo", "requiere_revision", "motivo_revision"):
                        valores.pop(k)
                for k, v in valores.items():
                    setattr(existente_eval, k, v)
                hecho_eval = existente_eval
            else:
                hecho_eval = FactEvaluacionDocente(clave_respuesta=clave, **valores)
                self.db.add(hecho_eval)
            self.db.flush()
            return {
                "tipo": "evaluacion_docente",
                "status": "loaded",
                "id_hecho": hecho_eval.id_hecho_eval,
                "id_docente": id_doc_eval,
                "puntuacion": puntuacion,
                "escala_max": escala_max,
            }

        # 3d''. Ruteo CONVENIO / TECHO -> FactTechoConvenio (institución cliente canónica)
        # Por contenido de la fila, no por cómo se clasificó el documento (BD Techos puede llegar como MARKETING)
        if resoluciones.get("techo_convenio"):
            return self._cargar_techo_convenio(resoluciones, nombre_modulo, nombre_programa, pos_code, doc_id,
                                               institucion, id_tiempo, calidad, registro=registro)

        # 3d'. Ruteo COSTO POR PROGRAMA -> FactCostoPrograma (egreso/ingreso/rentabilidad de un POS)
        if resoluciones.get("costo_programa"):
            if not pos_code:
                return {"tipo": "costo_programa", "status": "staged", "motivo": "Fila de costos sin POS"}
            id_mod_costo = self.resolver_o_crear_modulo(
                nombre_modulo or pos_code, pos_code=pos_code, doc_id=doc_id, institucion=institucion,
                programa=nombre_programa,
            )
            if not self._reclamar_fila_origen(registro.get("clave_origen"), doc_id, "fact_costo_programa", registro.get("clave_contenido"), subclave=str(id_mod_costo)):
                return {"tipo": "costo_programa", "status": "skipped", "motivo": "Fila de origen ya cargada"}
            motivo_costo = resoluciones.get("motivo_costo")
            valores = {
                k: (float(resoluciones[k]) if resoluciones.get(k) is not None else None)
                for k in ("egreso_anterior", "egreso_real", "ingreso", "rentabilidad")
            }
            hecho_costo = self.db.query(FactCostoPrograma).filter(FactCostoPrograma.id_modulo == id_mod_costo).first()
            if hecho_costo is None:
                hecho_costo = FactCostoPrograma(id_modulo=id_mod_costo)
                self.db.add(hecho_costo)
            for k, v in valores.items():  # recargar el libro actualiza, no duplica
                setattr(hecho_costo, k, v)
            hecho_costo.id_documento = doc_id
            # Los costos por POS no tienen fecha: no se marca revisión por falta de id_tiempo
            hecho_costo.requiere_revision = bool(motivo_costo) or bool(calidad.get("requiere_revision"))
            hecho_costo.motivo_revision = (motivo_costo or "")[:300] or None
            self.db.flush()
            return {
                "tipo": "costo_programa",
                "status": "loaded",
                "id_hecho": hecho_costo.id_hecho_costo,
                "pos_code": pos_code,
                **valores,
            }

        # 3d. Ruteo RENTABILIDAD -> FactRentabilidad
        if categoria == "rentabilidad" and FactRentabilidad:
            id_mod_rent = self.resolver_o_crear_modulo(
                nombre_modulo, pos_code=pos_code, doc_id=doc_id, institucion=institucion
            ) or self.resolver_o_crear_modulo("Administración General", pos_code="ADM-GEN", institucion=institucion)

            id_cat = None
            cat_nom = resoluciones.get("categoria_financiera") or "Operativo"
            cat_db = self.db.query(DimCategoriaFinanciera).filter(
                func.lower(DimCategoriaFinanciera.nombre_categoria) == cat_nom.lower()
            ).order_by(DimCategoriaFinanciera.id_categoria).first()
            if not cat_db and resoluciones.get("categoria_financiera"):
                # Categoría de la fila (PROGRAMAS, TECHOS_CERRADOS): se crea en vez de caer en otra ajena
                cat_db = DimCategoriaFinanciera(nombre_categoria=cat_nom, tipo="INGRESO")
                self.db.add(cat_db)
                self.db.flush()
            if cat_db:
                id_cat = cat_db.id_categoria
            else:
                cat_first = self.db.query(DimCategoriaFinanciera).order_by(DimCategoriaFinanciera.id_categoria).first()
                id_cat = cat_first.id_categoria if cat_first else None

            def _monto(*claves):
                return next((float(resoluciones[k]) for k in claves if resoluciones.get(k) is not None), None)

            m_ejec = _monto("monto_ejecutado", "gasto", "egreso")
            m_meta = _monto("monto_meta", "presupuesto", "techo")
            if not self._reclamar_fila_origen(registro.get("clave_origen"), doc_id, "fact_rentabilidad", registro.get("clave_contenido"), subclave=f"{id_mod_rent}|{id_tiempo}|{id_cat}"):
                return {"tipo": "rentabilidad", "status": "skipped", "motivo": "Fila de origen ya cargada"}

            prio_nueva = self._prioridad_fuente_doc(doc_id, resoluciones)
            from core.esquema_opcional import columnas_fu_l6
            from services import metas_canonica
            con_granularidad = "granularidad_meta" in columnas_fu_l6(self.db, "fact_rentabilidad")
            granularidad = resoluciones.get("granularidad_meta") if con_granularidad else None
            existente_rent = self.db.query(FactRentabilidad).filter(
                FactRentabilidad.id_categoria == id_cat,
                FactRentabilidad.id_tiempo == id_tiempo
            ).first()

            if existente_rent:
                # Misma categoría y mes: el valor nuevo reemplaza al anterior (recargar el libro no duplica montos).
                # Si otra fuente ya había cargado otra cifra para ese mes, queda registrado.
                # Precedencia (FU-L6, DA-FU3): entre fuentes de DISTINTO tipo manda la prioridad por tipo y campo del catálogo
                # (`prioridad_fuentes`: RENTABILIDAD sobre EGRESOS en monto_meta y monto_ejecutado) y el conflicto queda
                # RESUELTO por regla (informativo). Sin regla que decida (mismo tipo o tipo fuera de la lista) rige la estructura
                # del libro (una fuente de menor prioridad no reemplaza a una de mayor) y, entre iguales, gana la más reciente:
                # ese conflicto queda PENDIENTE para una persona.
                prio_previa = self._prioridad_fuente_doc(existente_rent.id_documento)
                if prio_nueva != prio_previa:
                    cede_estructura = prio_nueva < prio_previa
                else:
                    cede_estructura = self._fecha_ingesta_doc(doc_id) < self._fecha_ingesta_doc(existente_rent.id_documento)
                tipo_nuevo = self._tipo_fuente_doc(doc_id)
                tipo_previo = self._tipo_fuente_doc(existente_rent.id_documento)
                cfg_conf = metas_canonica.configuracion_conflicto()
                aplicado: Dict[str, Optional[float]] = {}
                for campo, nuevo in (("monto_ejecutado", m_ejec), ("monto_meta", m_meta)):
                    previo = getattr(existente_rent, campo)
                    if nuevo == 0 and previo not in (None, 0):
                        # Un 0 de otra fuente es un mes aún no ejecutado, no una cifra: no pisa el monto real
                        nuevo = None
                    gana_nueva = metas_canonica.decidir(campo, tipo_nuevo, tipo_previo)   # True / False / None (sin regla)
                    cede = (not gana_nueva) if gana_nueva is not None else cede_estructura
                    if cede and nuevo is not None and previo in (None, 0):
                        # Un hueco (vacío o 0) de la fuente vigente no es una cifra: la otra fuente lo llena sin conflicto. Así el
                        # resultado no depende de qué libro llegó primero.
                        cede = False
                    if nuevo is not None and previo not in (None, 0) and abs(float(previo) - nuevo) > max(1.0, 0.01 * abs(float(previo))):
                        if gana_nueva is not None:
                            elegido, descartado = (nuevo, float(previo)) if gana_nueva else (float(previo), nuevo)
                            self.db.add(LogInconsistencia(
                                id_documento=doc_id,
                                campo_afectado=f"fact_rentabilidad.{campo}",
                                valor_recibido=str(nuevo),
                                valor_esperado=str(previo),
                                tipo_regla=cfg_conf["motivo"],
                                severidad="BAJA",
                                estado_resolucion=cfg_conf["estado_resuelto"],
                                resuelto_en=datetime.now(),
                                descripcion=metas_canonica.describir_conflicto(
                                    cat_nom, id_tiempo, campo,
                                    tipo_nuevo if gana_nueva else tipo_previo, tipo_previo if gana_nueva else tipo_nuevo,
                                    elegido, descartado),
                                **valores_si_existen(self.db, "log_inconsistencias", regla_origen=cfg_conf.get("regla_origen")),
                            ))
                        else:
                            self.db.add(LogInconsistencia(
                                id_documento=doc_id,
                                campo_afectado=f"fact_rentabilidad.{campo}",
                                valor_recibido=str(nuevo),
                                valor_esperado=str(previo),
                                tipo_regla=cfg_conf["motivo"],
                                severidad="MEDIA",
                                estado_resolucion=cfg_conf["estado_pendiente"],
                                descripcion=(f"{cat_nom} id_tiempo={id_tiempo}: se conserva {previo}; la fuente de menor precedencia trae {nuevo}" if cede
                                             else f"{cat_nom} id_tiempo={id_tiempo}: la fuente nueva reemplaza {previo} por {nuevo}"),
                            ))
                    aplicado[campo] = None if cede else nuevo
                if aplicado["monto_ejecutado"] is not None:
                    existente_rent.monto_ejecutado = aplicado["monto_ejecutado"]
                if aplicado["monto_meta"] is not None:
                    existente_rent.monto_meta = aplicado["monto_meta"]
                    if granularidad is not None:
                        existente_rent.granularidad_meta = granularidad   # la bandera sigue al valor de la meta vigente
                if any(v is not None for v in aplicado.values()) and doc_id:
                    existente_rent.id_documento = doc_id
                self.db.flush()
                return {
                    "tipo": "rentabilidad",
                    "status": "loaded",
                    "id_hecho": existente_rent.id_hecho_rent,
                    "monto_ejecutado": existente_rent.monto_ejecutado,
                    "monto_meta": existente_rent.monto_meta
                }
            else:
                extra_rent = {"granularidad_meta": granularidad} if (con_granularidad and m_meta is not None and granularidad is not None) else {}
                nuevo_rent = FactRentabilidad(
                    id_modulo=id_mod_rent,
                    id_tiempo=id_tiempo,
                    id_categoria=id_cat,
                    monto_ejecutado=m_ejec,  # mes solo con meta (2026): ejecutado vacío, no 0 inventado
                    monto_meta=m_meta,
                    id_documento=doc_id,
                    **extra_rent,
                )
                self.db.add(nuevo_rent)
                self.db.flush()
                return {
                    "tipo": "rentabilidad",
                    "status": "loaded",
                    "id_hecho": nuevo_rent.id_hecho_rent,
                    "monto_ejecutado": m_ejec,
                    "monto_meta": m_meta
                }

        # 3e. Ruteo MARKETING -> FactMarketing
        if categoria == "marketing" and FactMarketing:
            if id_tiempo is None and resoluciones.get("inscripcion_individual"):
                # FU-L3: una inscripción sin fecha válida no se suma a un mes inventado ni queda con id_tiempo vacío
                # (invisible para cualquier gestión): va a revisión como en la ruta de admisión, sin reclamar su clave
                self._registrar_staging_si_nuevo(StagingEntidadNoResuelta(
                    id_documento=doc_id, tipo_entidad="MODULO", texto_original=f"{pos_code or nombre_modulo} | sin fecha válida"[:2000],
                    fk_estado="C", motivo="FECHA_INSCRIPCION_INVALIDA", nivel_confianza=confianza_ia, resuelto=False))
                return {"tipo": "marketing", "status": "staged", "motivo": "FECHA_INSCRIPCION_INVALIDA"}
            if not self._reclamar_fila_origen(registro.get("clave_origen"), doc_id, "fact_marketing", registro.get("clave_contenido")):
                return {"tipo": "marketing", "status": "skipped", "motivo": "Fila de origen ya cargada"}
            id_mod_mkt = self.resolver_o_crear_modulo(
                nombre_modulo, pos_code=pos_code, doc_id=doc_id, institucion=institucion
            ) or self.resolver_o_crear_modulo("Difusión Institucional", pos_code="MKT-GEN", institucion=institucion)

            reservas = int(resoluciones.get("reservas") or 0)
            inscritos = int(resoluciones.get("inscritos") if resoluciones.get("inscritos") is not None
                            else (1 if (id_est or resoluciones.get("inscripcion_individual")) else 0))
            leads = int(resoluciones.get("leads") or 0)
            # Una inscripción no demuestra cuántos interesados hubo. La conversión
            # usa únicamente parejas explícitas, válidas y del mismo registro.
            captacion = (resoluciones.get("leads") is not None
                         and resoluciones.get("inscritos") is not None
                         and 0 <= inscritos <= leads and leads > 0)
            costo_prog = float(resoluciones.get("costo_programa") or 0.0)

            if self.diferir_eval and self.db.get_bind().dialect.name == "postgresql":
                clave_mkt = (id_mod_mkt, id_tiempo, doc_id)
                acc = self._mkt_pendientes.get(clave_mkt)
                if acc is None:
                    acc = {
                        "leads": leads,
                        "reservas": reservas,
                        "inscritos": inscritos,
                        "leads_captacion": leads if captacion else None,
                        "inscritos_captacion": inscritos if captacion else None,
                        "costo_programa": costo_prog,
                    }
                    self._mkt_pendientes[clave_mkt] = acc
                else:
                    acc["leads"] += leads
                    acc["reservas"] += reservas
                    acc["inscritos"] += inscritos
                    if captacion:
                        acc["leads_captacion"] = (acc["leads_captacion"] or 0) + leads
                        acc["inscritos_captacion"] = (acc["inscritos_captacion"] or 0) + inscritos
                return {
                    "tipo": "marketing",
                    "status": "loaded",
                    "id_hecho": None,
                    "leads": acc["leads"],
                    "inscritos": acc["inscritos"],
                }

            existente_mkt = self.db.query(FactMarketing).filter(
                FactMarketing.id_modulo == id_mod_mkt,
                FactMarketing.id_tiempo == id_tiempo,
                FactMarketing.id_documento == doc_id,   # FU-L3: una fila por documento (migración 023)
            ).first()

            if existente_mkt:
                existente_mkt.leads = (existente_mkt.leads or 0) + leads
                existente_mkt.reservas = (existente_mkt.reservas or 0) + reservas
                existente_mkt.inscritos = (existente_mkt.inscritos or 0) + inscritos
                if captacion:
                    existente_mkt.leads_captacion = (existente_mkt.leads_captacion or 0) + leads
                    existente_mkt.inscritos_captacion = (existente_mkt.inscritos_captacion or 0) + inscritos
                self.db.flush()
                return {
                    "tipo": "marketing",
                    "status": "loaded",
                    "id_hecho": existente_mkt.id_hecho_mkt,
                    "leads": existente_mkt.leads,
                    "inscritos": existente_mkt.inscritos
                }
            else:
                nuevo_mkt = FactMarketing(
                    id_modulo=id_mod_mkt,
                    id_tiempo=id_tiempo,
                    leads=leads,
                    reservas=reservas,
                    inscritos=inscritos,
                    leads_captacion=leads if captacion else None,
                    inscritos_captacion=inscritos if captacion else None,
                    costo_programa=costo_prog,
                    id_documento=doc_id,
                )
                self.db.add(nuevo_mkt)
                self.db.flush()
                return {
                    "tipo": "marketing",
                    "status": "loaded",
                    "id_hecho": nuevo_mkt.id_hecho_mkt,
                    "leads": leads,
                    "inscritos": inscritos
                }

        # 3f'. Asignación docente-módulo (hoja MODULOS) -> dim_modulo + bridge_modulo_docente
        if resoluciones.get("asignacion_docente"):
            return self._cargar_asignacion_docente(
                resoluciones, nombre_docente, pos_code, doc_id, institucion,
                clave_origen=registro.get("clave_origen"), clave_contenido=registro.get("clave_contenido"),
            )

        # 3f. Ruteo ACTA / MOODLE -> FactRendimientoAcademico
        id_doc = self.resolver_o_crear_docente(nombre_docente, doc_id=doc_id)
        id_mod = self.resolver_o_crear_modulo(
            nombre_modulo, pos_code=pos_code, doc_id=doc_id, institucion=institucion, programa=nombre_programa
        )

        if not id_est:
            return {
                "tipo": "academico",
                "status": "staged",
                "fk_estado": "C",
                "motivo": "Estudiante no resuelto derivado a Cola de Revisión Humana"
            }

        if not id_mod:
            requiere_rev = True  # sin módulo identificado (CAT-L1: nunca crear MOD-GEN)
        if not id_doc:
            id_doc = self._docente_unico_del_modulo(id_mod)  # el acta no nombra al docente; la hoja MODULOS sí

        nota_raw = resoluciones.get("nota_final")
        if resoluciones.get("nota_ya_normalizada"):
            nota = float(nota_raw) if nota_raw is not None else None
        else:
            nota = normalizar_nota_base_100(nota_raw, tipo_escala)
        if nota is not None and not (0.0 <= float(nota) <= 100.0):
            nota = None  # no es una nota en base 100 (desbordaba numeric(5,2) y abortaba toda la consolidación)
        if nota is None and not resoluciones.get("sin_nota_por_acta"):
            requiere_rev = True  # fila sin nota: queda null, nunca un valor de relleno (el acta sin notas con estado válido no es un error)

        def _pct_valido(v):
            try:
                return float(v) if v is not None and 0.0 <= float(v) <= 100.0 else None
            except (TypeError, ValueError):
                return None

        asistencia = _pct_valido(resoluciones.get("asistencia_pct"))
        incumplimiento = _pct_valido(resoluciones.get("incumplimiento_actividades_pct")) or 0.00
        # El estado del acta (Participó, Deserción, En curso…) manda; solo sin estado en la fuente se deduce de la nota
        estado_aca = resoluciones.get("estado_academico") or (
            "Aprobado" if ((nota is not None and float(nota) >= NOTA_APROBACION) or resoluciones.get("resultado") == "APROBADO")
            else "Reprobado" if nota is not None else "En curso"
        )
        estado_tut = resoluciones.get("estado_tutoria")
        estado_arca = resoluciones.get("estado_arca")
        if resoluciones.get("estado_motivo"):
            requiere_rev = True  # estado fuera de catálogo o combinación no admitida por CRITERIOS
        # FU-L4 (DA-FU2): resultado canónico del módulo. Lo trae la lectura del acta; las demás fuentes lo derivan de la nota.
        resultado = resoluciones.get("resultado")
        if resultado is None and not resoluciones.get("avisos_acta") and nota is not None:
            from services import acta_canonica
            nota, resultado = acta_canonica.resolver_numero(float(nota), acta_canonica.es_desercion(estado_aca, estado_tut))
        estado_de_fuente = bool(resoluciones.get("estado_academico") or resoluciones.get("estado_tutoria"))
        tipo_alerta_aca = (
            "RIESGO_CRITICO" if (nota is not None and float(nota) < 51.0)
            else "RIESGO_ACADEMICO" if (nota is not None and float(nota) <= 70.0)
            else "NORMAL"
        )

        if not self._reclamar_fila_origen(registro.get("clave_origen"), doc_id, "fact_rendimiento_academico", registro.get("clave_contenido"), subclave=str(id_mod)):
            return {"tipo": "academico", "status": "skipped", "motivo": "Fila de origen ya cargada"}
        for aviso in resoluciones.get("avisos_acta") or []:
            self._registrar_aviso_acta(doc_id, *aviso)
        from core.esquema_opcional import columnas_fu_l4
        opcionales_aca = columnas_fu_l4(self.db, "fact_rendimiento_academico")
        extra_aca = {c: v for c, v in (("resultado", resultado), ("estado_de_fuente", estado_de_fuente)) if c in opcionales_aca}

        if self.diferir_eval and self.db.get_bind().dialect.name == "postgresql":
            if id_est and nombre_programa:
                self._programas_vistos_est.setdefault(id_est, set()).add(nombre_programa)
            self._aca_pendientes[(id_est, id_mod)] = {
                "id_estudiante": id_est,
                "id_docente": id_doc,
                "id_modulo": id_mod,
                "id_tiempo": id_tiempo,
                "id_documento": doc_id,
                "id_usuario_carga": id_usuario,
                "nota_final": nota,
                "asistencia_pct": asistencia,
                "incumplimiento_actividades_pct": incumplimiento,
                "nivel_confianza_ia": confianza_ia,
                "requiere_revision": requiere_rev,
                "fk_estado": fk_estado_est,
                "estado_academico": estado_aca,
                "estado_tutoria": estado_tut,
                "estado_arca": estado_arca,
                "tipo_alerta": tipo_alerta_aca,
                **extra_aca,
            }
            return {
                "tipo": "academico",
                "status": "loaded",
                "id_hecho": None,
                "id_estudiante": id_est,
                "id_modulo": id_mod,
                "id_docente": id_doc,
                "nota_normalizada": nota,
                "tipo_alerta": tipo_alerta_aca,
                "estado_academico": estado_aca,
                "estado_motivo": resoluciones.get("estado_motivo"),
                "fk_estado": fk_estado_est,
            }

        existente = self.db.query(FactRendimientoAcademico).filter(
            FactRendimientoAcademico.id_estudiante == id_est,
            FactRendimientoAcademico.id_modulo == id_mod
        ).first()

        if existente:
            existente.nota_final = nota
            existente.asistencia_pct = asistencia
            existente.incumplimiento_actividades_pct = incumplimiento
            existente.nivel_confianza_ia = confianza_ia
            existente.requiere_revision = requiere_rev
            existente.fk_estado = fk_estado_est
            existente.estado_academico = estado_aca
            existente.estado_tutoria = estado_tut
            existente.estado_arca = estado_arca
            existente.tipo_alerta = tipo_alerta_aca
            for c, v in extra_aca.items():
                setattr(existente, c, v)
            if id_doc:
                existente.id_docente = id_doc
            if doc_id:
                existente.id_documento = doc_id
            fact_id = existente.id_hecho_aca
        else:
            nuevo_hecho = FactRendimientoAcademico(
                id_estudiante=id_est,
                id_docente=id_doc,
                id_modulo=id_mod,
                id_tiempo=id_tiempo,
                id_documento=doc_id,
                id_usuario_carga=id_usuario,
                nota_final=nota,
                asistencia_pct=asistencia,
                incumplimiento_actividades_pct=incumplimiento,
                nivel_confianza_ia=confianza_ia,
                requiere_revision=requiere_rev,
                fk_estado=fk_estado_est,
                estado_academico=estado_aca,
                estado_tutoria=estado_tut,
                estado_arca=estado_arca,
                tipo_alerta=tipo_alerta_aca,
                **extra_aca,
            )
            self.db.add(nuevo_hecho)
            self.db.flush()
            fact_id = nuevo_hecho.id_hecho_aca

        return {
            "tipo": "academico",
            "status": "loaded",
            "id_hecho": fact_id,
            "id_estudiante": id_est,
            "id_modulo": id_mod,
            "id_docente": id_doc,
            "nota_normalizada": nota,
            "tipo_alerta": tipo_alerta_aca,
            "estado_academico": estado_aca,
            "estado_motivo": resoluciones.get("estado_motivo"),
            "fk_estado": fk_estado_est
        }

    # ── 6. Carga Masiva desde Archivo JSONL ──────────────────────────────────
    def cargar_desde_jsonl(self, ruta_jsonl: Path, id_usuario: Optional[int] = None) -> Dict[str, Any]:
        """Lee un archivo JSONL de salida de Sprint 3 y carga todos los registros al DW."""
        if not ruta_jsonl.exists():
            return {"error": f"Archivo {ruta_jsonl} no encontrado", "cargados": 0}

        cargados = 0
        staged = 0
        errores = 0

        with open(ruta_jsonl, "r", encoding="utf-8") as f:
            for line_no, line in enumerate(f, 1):
                line_str = line.strip()
                if not line_str:
                    continue
                try:
                    reg = json.loads(line_str)
                    res = self.cargar_registro(reg, id_usuario=id_usuario)
                    if res.get("status") == "loaded":
                        cargados += 1
                    elif res.get("status") == "staged":
                        staged += 1
                except Exception as e:
                    logger.error(f"Error cargando línea {line_no} de {ruta_jsonl}: {e}")
                    errores += 1

        self.db.commit()
        return {
            "archivo": str(ruta_jsonl),
            "total_cargados": cargados,
            "derivados_a_staging": staged,
            "errores": errores
        }
