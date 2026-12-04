-- 031_v11_indices_areas.sql
-- V1.1-B7 (D-B4): índice cubriente para las lecturas de evaluación docente de las áreas y del desglose CMI.
-- Solo CREATE INDEX IF NOT EXISTS: sin tablas, vistas ni columnas nuevas (invariante 51 tablas + 10 vistas bi).
-- Las consultas de KPI-19/20, `areas/academica/docentes` y `areas/academica/inscritos` leen casi todos los hechos válidos
-- de fact_evaluacion_docente (409 645 filas) por id_tiempo; el índice parcial replica el filtro de validez de la escala
-- para que el plan sea un Index Only Scan en lugar de un Seq Scan sobre la tabla completa. No incluye `comentario`.
-- Idempotente.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_fact_eval_valida_cubriente
    ON public.fact_evaluacion_docente (id_tiempo)
    INCLUDE (tipo_pregunta, puntuacion, escala_max, id_modulo, id_docente, id_estudiante, pregunta_bloque, id_hecho_eval)
    WHERE puntuacion IS NOT NULL AND escala_max > 0 AND puntuacion >= 1 AND puntuacion <= escala_max;

-- vw_cmi_gestiones / vw_cmi_valores listan las gestiones con evaluación leyendo id_tiempo de las filas con documento
-- (`id_documento IS NOT NULL`): un índice angosto que incluye id_documento permite un Index Only Scan.
CREATE INDEX IF NOT EXISTS idx_fact_eval_tiempo_doc
    ON public.fact_evaluacion_docente (id_tiempo) INCLUDE (id_documento);

-- `areas/academica/docentes/comentarios` pagina solo las filas con comentario no vacío (~13 % de la tabla) en orden de
-- id_hecho_eval; el índice parcial cubre el conteo y el filtro y deja el texto (`comentario`) en la tabla.
CREATE INDEX IF NOT EXISTS idx_fact_eval_comentario
    ON public.fact_evaluacion_docente (id_hecho_eval)
    INCLUDE (id_tiempo, id_modulo, id_docente, id_estudiante, tipo_pregunta, pregunta_bloque)
    WHERE comentario IS NOT NULL AND btrim(comentario) <> '';

INSERT INTO public.schema_migrations (version, applied_at)
VALUES ('031_v11_indices_areas.sql', CURRENT_TIMESTAMP)
ON CONFLICT (version) DO NOTHING;

COMMIT;
