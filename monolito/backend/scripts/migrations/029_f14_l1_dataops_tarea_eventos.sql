-- =============================================================================
-- 029 · F14-L1 Eventos legibles de la lectura de BETO para la consola en vivo
--
-- Mientras corre una tarea LECTURA_BETO, el proceso que la ejecuta acumula en memoria un evento por fila
-- (texto YA enmascarado, etapa de la cascada, entidades IOB2, candidato del catálogo con su puntaje, banda
-- y decisión) y lo vuelca como mucho una vez por segundo a esta columna: anillo de los últimos 200 eventos,
-- cada uno con un índice monotónico `n` y su marca de tiempo `t`. Vive en la base (no en memoria) porque la
-- API corre con varios workers y cualquiera debe poder responder la consulta.
-- =============================================================================
-- Agrega UNA COLUMNA a una tabla existente: el conteo de 51 tablas y 10 vistas bi no cambia.
-- Idempotente (ADD COLUMN IF NOT EXISTS) y no destructiva.
BEGIN;

ALTER TABLE public.dataops_tarea ADD COLUMN IF NOT EXISTS eventos JSONB;

COMMENT ON COLUMN public.dataops_tarea.eventos IS
    'F14-L1: anillo de los últimos 200 eventos de lectura (JSON [{n, t, fila, texto enmascarado, etapa, ...}]); NULL si no hubo eventos.';

INSERT INTO public.schema_migrations (version, applied_at)
VALUES ('029_f14_l1_dataops_tarea_eventos.sql', CURRENT_TIMESTAMP)
ON CONFLICT (version) DO NOTHING;

COMMIT;
