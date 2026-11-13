from sqlalchemy import Column, Integer, String, Text, Boolean, Numeric, DateTime, Index, CheckConstraint, text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.sql import func
from core.database import Base


class BetoModeloVersion(Base):
    """No se importa en models/__init__ para que create_all no la cree (la crea la migración 030).
    Registro de versiones del NER BETO (esquema app, migración 030; no cuenta en las 51 tablas)."""
    __tablename__ = "beto_modelo_version"
    __table_args__ = (
        CheckConstraint(
            "estado IN ('ENTRENANDO','EVALUANDO','PROMOVIDA','NO_PROMOVIDA','RETIRADA','CANCELADA','ERROR')",
            name="chk_beto_modelo_version_estado",
        ),
        CheckConstraint(
            "modelo_base = 'dccuchile/bert-base-spanish-wwm-cased'", name="chk_beto_modelo_version_base"
        ),
        Index("ux_beto_modelo_version_activo", "activo", unique=True, postgresql_where=text("activo")),
        Index("ux_beto_modelo_version_tesis", "es_version_tesis", unique=True, postgresql_where=text("es_version_tesis")),
        {"schema": "app"},
    )

    id = Column(Integer, primary_key=True)
    version = Column(String(20), nullable=False, unique=True)
    estado = Column(String(20), nullable=False)
    activo = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    es_version_tesis = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    ruta_modelo = Column(Text)
    sha256_modelo = Column(Text)
    modelo_base = Column(Text, nullable=False, default="dccuchile/bert-base-spanish-wwm-cased")
    version_padre = Column(String(20))
    id_tarea = Column(Integer)  # FK a public.dataops_tarea(id) solo en la migración 030 (la tabla no tiene modelo)
    n_train_base = Column(Integer)
    n_ejemplos_hitl = Column(Integer)
    ids_staging = Column(ARRAY(Integer))
    sha256_ejemplos = Column(String(64))
    hiperparametros = Column(JSONB)
    epoch_history = Column(JSONB)
    best_epoch = Column(Integer)
    best_dev_f1 = Column(Numeric(7, 6))
    f1_gold_estricto = Column(Numeric(7, 6))
    f1_referencia = Column(Numeric(7, 6))
    metricas = Column(JSONB)
    puerta = Column(JSONB)
    fuente_metricas = Column(Text)
    creado_por = Column(String(80))
    creado_en = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    promovido_por = Column(String(80))
    promovido_en = Column(DateTime(timezone=True))
    retirado_en = Column(DateTime(timezone=True))
