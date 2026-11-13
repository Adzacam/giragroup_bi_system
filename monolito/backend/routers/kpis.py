"""
backend/routers/kpis.py
-----------------------
Router FastAPI para exposición de KPIs consolidados del CMI y feed de alertas institucionales.
Aplica RBAC estricto según la matriz de mínimo privilegio (PoLP).
"""

from typing import Optional, List, Dict, Any
from fastapi import APIRouter, Depends, Query, HTTPException, status
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import require_roles
from models.user import User
from services import cache_consultas
from services.kpi_service import KPIService
from services.alert_engine import AlertEngine
from schemas.kpi_schemas import (
    KpiGeneralResponse,
    KpisAcademicos,
    KpisFinancieros,
    KpisPipelineCalidad,
    AlertasListResponse,
    CmiCompletoResponse
)

router = APIRouter(prefix="/api/v1", tags=["KPIs y Alertas de Negocio"])

# Lecturas cacheadas (RNF-03); se invalidan al consolidar cargas en el DW
TTL_CMI_SEG = 60


@router.get(
    "/kpis",
    response_model=KpiGeneralResponse,
    summary="Obtener consolidado general de KPIs para el CMI"
)
def get_kpis_general(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["ADMIN", "DIRECTOR_ACADEMICO", "ANALISTA_FINANCIERO", "ANALISTA_MARKETING"]))
):
    service = KPIService(db)
    return service.obtener_consolidado_general()


@router.get(
    "/kpis/cmi-completo",
    response_model=CmiCompletoResponse,
    summary="Obtener las 4 Perspectivas Estratégicas Institucionales del CMI con drilldowns"
)
@router.get(
    "/kpis/perspectivas",
    response_model=CmiCompletoResponse,
    include_in_schema=False
)
def get_cmi_completo(
    gestion: Optional[str] = Query(None, description="Filtro opcional de gestión"),
    programa: Optional[str] = Query(None, description="Filtro opcional de programa"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["ADMIN", "DIRECTOR_ACADEMICO", "ANALISTA_FINANCIERO", "AUDITOR_CALIDAD", "ANALISTA_MARKETING"]))
):
    return cache_consultas.obtener(
        ("cmi", gestion, programa), TTL_CMI_SEG,
        lambda: KPIService(db).obtener_perspectivas_cmi_completo(gestion=gestion, programa=programa),
    )



@router.get(
    "/kpis/academico",
    response_model=KpisAcademicos,
    summary="KPIs de la perspectiva académica"
)
def get_kpis_academico(
    gestion: Optional[int] = Query(None, ge=2000, le=2100, description="Gestión; sin ella, la última del CMI"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["DIRECTOR_ACADEMICO", "ADMIN"]))
):
    service = KPIService(db)
    return service.obtener_kpis_academicos(gestion_filtro=gestion)


@router.get(
    "/kpis/financiero",
    response_model=KpisFinancieros,
    summary="KPIs de la perspectiva financiera y recaudación"
)
def get_kpis_financiero(
    gestion: Optional[int] = Query(None, ge=2000, le=2100, description="Gestión; sin ella, la última del CMI"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["ANALISTA_FINANCIERO", "ADMIN"]))
):
    service = KPIService(db)
    return service.obtener_kpis_financieros(gestion_filtro=gestion)


@router.get(
    "/kpis/pipeline",
    response_model=KpisPipelineCalidad,
    summary="KPIs de calidad del pipeline de ingesta y NLP"
)
def get_kpis_pipeline(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["AUDITOR_CALIDAD", "ADMIN"]))
):
    service = KPIService(db)
    return service.obtener_kpis_pipeline()


@router.get(
    "/alertas",
    response_model=AlertasListResponse,
    summary="Feed unificado de alertas institucionales para el CMI"
)
def get_alertas(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["ADMIN", "DIRECTOR_ACADEMICO", "ANALISTA_FINANCIERO", "AUDITOR_CALIDAD", "ANALISTA_MARKETING"]))
):
    engine = AlertEngine(db)
    todas = engine.evaluar_todas(persistir_notificaciones=False)

    # Filtrar según rol si no es ADMIN ni AUDITOR_CALIDAD
    if current_user.role == "DIRECTOR_ACADEMICO":
        filtradas = [a for a in todas if a["tipo"] in ("ACADEMICO", "DESERCION")]
    elif current_user.role == "ANALISTA_FINANCIERO":
        filtradas = [a for a in todas if a["tipo"] == "FINANCIERO"]
    elif current_user.role == "ANALISTA_MARKETING":
        filtradas = [a for a in todas if a["tipo"] in ("MARKETING", "DEMANDA", "CONVERSION")]
    else:
        # ADMIN y AUDITOR_CALIDAD tienen visibilidad completa institucional
        filtradas = todas

    criticas = sum(1 for a in filtradas if a["severidad"] == "CRITICAL")
    advertencias = sum(1 for a in filtradas if a["severidad"] == "WARNING")

    return {
        "status": "success",
        "total_alertas": len(filtradas),
        "criticas": criticas,
        "advertencias": advertencias,
        "data": filtradas
    }


@router.get("/kpis/costos-programa", summary="Ingreso, egreso y rentabilidad por programa (fact_costo_programa)")
def get_costos_programa(
    programa: Optional[str] = Query(None, description="Filtro por código POS o nombre del programa"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["ADMIN", "ANALISTA_FINANCIERO", "AUDITOR_CALIDAD"]))
):
    from services.kpi_service import costos_por_programa
    data = costos_por_programa(db, programa)
    return {"status": "success", "total": len(data), "data": data}


@router.get("/kpis/techos-convenio", summary="Convenios (techos) por institución cliente (fact_techo_convenio)")
def get_techos_convenio(
    gestion: Optional[int] = Query(None, description="Filtro por gestión (año)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["ADMIN", "ANALISTA_FINANCIERO", "AUDITOR_CALIDAD"]))
):
    from services.kpi_service import techos_por_institucion
    data = techos_por_institucion(db, gestion)
    return {"status": "success", "total": len(data), "data": data}
