-- 030_f15_beto_modelo_version.sql
-- F15-2: registro de versiones del modelo BETO (D3: beto-v2, beto-r1, beto-r2...).
-- Tabla en el esquema `app` (D6, precedente 021): el conteo del invariante 51 tablas es public + bi.
-- Idempotente. La semilla `beto-v2` la carga scripts/f15_semilla_beto_v2.py desde docs/mediciones/.

BEGIN;

CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.beto_modelo_version (
    id SERIAL PRIMARY KEY,
    version VARCHAR(20) NOT NULL UNIQUE,
    estado VARCHAR(20) NOT NULL,
    activo BOOLEAN NOT NULL DEFAULT FALSE,
    es_version_tesis BOOLEAN NOT NULL DEFAULT FALSE,
    ruta_modelo TEXT,
    sha256_modelo TEXT,
    modelo_base TEXT NOT NULL DEFAULT 'dccuchile/bert-base-spanish-wwm-cased',
    version_padre VARCHAR(20),
    id_tarea INTEGER REFERENCES public.dataops_tarea(id),
    n_train_base INTEGER,
    n_ejemplos_hitl INTEGER,
    ids_staging INTEGER[],
    sha256_ejemplos CHAR(64),
    hiperparametros JSONB,
    epoch_history JSONB,
    best_epoch INTEGER,
    best_dev_f1 NUMERIC(7, 6),
    f1_gold_estricto NUMERIC(7, 6),
    f1_referencia NUMERIC(7, 6),
    metricas JSONB,
    puerta JSONB,
    fuente_metricas TEXT,
    creado_por VARCHAR(80),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    promovido_por VARCHAR(80),
    promovido_en TIMESTAMPTZ,
    retirado_en TIMESTAMPTZ,
    CONSTRAINT chk_beto_modelo_version_estado CHECK (estado IN
        ('ENTRENANDO', 'EVALUANDO', 'PROMOVIDA', 'NO_PROMOVIDA', 'RETIRADA', 'CANCELADA', 'ERROR')),
    CONSTRAINT chk_beto_modelo_version_base CHECK (modelo_base = 'dccuchile/bert-base-spanish-wwm-cased')
);

-- A lo sumo una versión activa y una versión de tesis
CREATE UNIQUE INDEX IF NOT EXISTS ux_beto_modelo_version_activo
    ON app.beto_modelo_version (activo) WHERE activo;
CREATE UNIQUE INDEX IF NOT EXISTS ux_beto_modelo_version_tesis
    ON app.beto_modelo_version (es_version_tesis) WHERE es_version_tesis;

-- Un solo entrenamiento BETO en curso (índice sobre tabla existente, no tabla nueva)
CREATE UNIQUE INDEX IF NOT EXISTS ux_dataops_tarea_entrenamiento_unico
    ON public.dataops_tarea (tipo) WHERE tipo = 'ENTRENAMIENTO_BETO' AND estado = 'EN_CURSO';

-- El CHECK de tipo debe admitir el nuevo tipo de tarea (F15-3). Idempotente: se recrea con la lista completa.
ALTER TABLE public.dataops_tarea DROP CONSTRAINT IF EXISTS dataops_tarea_tipo_check;
ALTER TABLE public.dataops_tarea ADD CONSTRAINT dataops_tarea_tipo_check
    CHECK (tipo IN ('INGESTA', 'LECTURA_BETO', 'PREPARACION_REVISION', 'CONSOLIDACION', 'ENTRENAMIENTO_BETO'));

INSERT INTO public.schema_migrations (version, applied_at)
VALUES ('030_f15_beto_modelo_version.sql', CURRENT_TIMESTAMP)
ON CONFLICT (version) DO NOTHING;

COMMIT;
