"""
backend/schemas/kpi_schemas.py
-------------------------------
Esquemas Pydantic v2 para exposición de métricas clave (KPIs) y Alertas
al Cuadro de Mando Integral (CMI) y sus tableros analíticos.
"""

from typing import List, Optional, Dict, Any
from pydantic import BaseModel, ConfigDict, field_validator
from services.privacidad_respuestas import enmascarar_codigo_estudiante


class KpisAcademicos(BaseModel):
    promedio_general_notas: Optional[float] = None
    tasa_aprobacion_pct: Optional[float] = None
    tasa_reprobacion_pct: Optional[float] = None
    estudiantes_en_riesgo_academico: int
    estudiantes_en_riesgo_desercion: int
    total_evaluaciones_registradas: int
    gestion: Optional[int] = None
    fuente: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class KpisFinancieros(BaseModel):
    monto_total_deuda_bs: Optional[float] = None
    estudiantes_con_cuotas_impagas: int
    total_cuotas_impagas: int
    estudiantes_cartera_previsionable: int
    estudiantes_cartera_mora: int
    estudiantes_cartera_vigente: int
    total_recaudado_bs: Optional[float] = None
    mora_estudiantes_pct: Optional[float] = None
    cartera_vencida_pct: Optional[float] = None
    estudiantes_con_riesgo_financiero: Optional[int] = None
    gestion: Optional[int] = None
    fuente: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class KpisPipelineCalidad(BaseModel):
    total_documentos_procesados: int
    promedio_confianza_ia: Optional[float] = None
    registros_requieren_revision: int
    entidades_no_resueltas_staging: int
    tasa_calidad_nlp_pct: Optional[float] = None

    model_config = ConfigDict(from_attributes=True)


class KpiGeneralResponse(BaseModel):
    status: str = "success"
    fecha_calculo_iso: str
    academicos: KpisAcademicos
    financieros: KpisFinancieros
    pipeline_calidad: KpisPipelineCalidad


class AlertaItemSchema(BaseModel):
    regla: str
    tipo: str
    severidad: str
    estudiante: str
    codigo_estudiante: Optional[str] = None
    # F14B-S5: ids para la revelación auditada (estudiante de la dimensión o caso de staging); no son datos personales.
    id_estudiante: Optional[int] = None
    id_staging: Optional[int] = None
    modulo: Optional[str] = None
    metrica_valor: Any
    umbral_disparador: str
    mensaje: str
    role_target: str

    @field_validator("codigo_estudiante")
    @classmethod
    def _enmascarar_codigo(cls, v):
        # F14B-S2: el código repite la CI en el 94 % de los estudiantes; idempotente sobre un valor ya enmascarado.
        return enmascarar_codigo_estudiante(v)


class AlertasListResponse(BaseModel):
    status: str = "success"
    total_alertas: int
    criticas: int
    advertencias: int
    data: List[AlertaItemSchema]


class CmiCompletoResponse(BaseModel):
    status: str = "success"
    fecha_calculo_iso: str
    perspectivas: Dict[str, Any]
    filtros: Optional[Dict[str, Any]] = None
    fuente: Optional[str] = None

