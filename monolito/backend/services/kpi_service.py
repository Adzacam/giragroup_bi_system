"""
backend/services/kpi_service.py
--------------------------------
Servicio de cálculo y consolidación de Indicadores Clave de Desempeño (KPIs)
del Cuadro de Mando Integral (CMI) y analítica institucional.
Todos los indicadores se computan dinámicamente desde el Data Warehouse (DW);
si no existen registros en el DW para un indicador o filtro, retorna null (None).
"""

from datetime import datetime
from typing import Dict, Any, List, Optional, Union
from sqlalchemy.orm import Session
from sqlalchemy import case, func, or_

from models.fact_rendimiento import FactRendimientoAcademico
from models.fact_financiero import FactSituacionFinanciera
from models.fact_rentabilidad import FactRentabilidad
from models.fact_marketing import FactMarketing
from models.dim_meta import DimMeta
from models.dim_modulo import DimModulo
from models.dim_tiempo import DimTiempo
from models.dim_origen import DimOrigenDocumental
from models.staging_entidad import StagingEntidadNoResuelta
from pipeline.config import NOTA_APROBACION
from services.regla_mora import UMBRAL_CUOTAS_MORA  # DA3: regla única de mora
from services import cmi_valores


class KPIService:
    def __init__(self, db: Session):
        self.db = db

    def _reglas_resultado(self):
        """
        DA-FU2 (KPI-07 y KPI-08) para el cálculo local: (condición de «aprobado», condición de «evaluado») sobre el
        resultado canónico del módulo. Aprobado = APROBADO (nota >= 70 o texto «Aprobó»); evaluado = APROBADO + REPROBADO +
        INASISTENCIA (EXIMIDO y SIN_NOTA quedan fuera). Una fila sin resultado (anterior a la migración 024) se deduce de la nota.
        Sin la columna `resultado` en la DW (sin migrar) rige la regla anterior (nota >= 70 sobre notas no nulas).
        """
        from core.esquema_opcional import columnas_fu_l4
        F = FactRendimientoAcademico
        if "resultado" not in columnas_fu_l4(self.db, "fact_rendimiento_academico"):
            return F.nota_final >= NOTA_APROBACION, F.nota_final.isnot(None)
        aprobado = or_(F.resultado == "APROBADO", (F.resultado.is_(None)) & (F.nota_final >= NOTA_APROBACION))
        evaluado = or_(F.resultado.in_(("APROBADO", "REPROBADO", "INASISTENCIA")),
                       (F.resultado.is_(None)) & F.nota_final.isnot(None))
        return aprobado, evaluado

    def _contexto_cmi(self, gestion: Optional[int], programa: Optional[str]):
        """(gestion efectiva, valores del CMI, fuente). Sin filtro de programa la gestion es la del CMI (la pedida o la
        ultima, nunca «todas») y las cifras que el CMI tambien publica salen de sus vistas (ADW-L5). Con filtro de
        programa no hay equivalente en el CMI: se calcula aqui y la respuesta lo declara."""
        if programa:
            return gestion, {}, "calculo_local (filtro de programa)"
        g = cmi_valores.gestion_vigente(self.db, gestion)
        if g is None:
            return gestion, {}, cmi_valores.FUENTE_LOCAL
        return g, cmi_valores.valores(self.db, g), cmi_valores.FUENTE_CMI

    def obtener_kpis_academicos(
        self,
        gestion_filtro: Optional[int] = None,
        programa_filtro: Optional[str] = None
    ) -> Dict[str, Any]:
        prog_label = func.coalesce(func.nullif(DimModulo.programa, ""), DimModulo.nombre_modulo, "Programa General")
        gestion_filtro, cmi, fuente = self._contexto_cmi(gestion_filtro, programa_filtro)

        cond_aprobado, cond_evaluado = self._reglas_resultado()
        q = self.db.query(
            func.count(FactRendimientoAcademico.id_hecho_aca).label("total"),
            func.avg(FactRendimientoAcademico.nota_final).label("avg_nota"),   # KPI-07: INASISTENCIA, EXIMIDO y SIN_NOTA no tienen nota
            func.count(FactRendimientoAcademico.id_hecho_aca).filter(cond_aprobado).label("aprobados"),
            func.count(FactRendimientoAcademico.id_hecho_aca).filter(cond_evaluado).label("evaluados"),
            func.count(FactRendimientoAcademico.id_hecho_aca).filter(
                FactRendimientoAcademico.nota_final.isnot(None),
                FactRendimientoAcademico.nota_final <= 70.0
            ).label("riesgo_aca"),
            func.count(FactRendimientoAcademico.id_hecho_aca).filter(
                FactRendimientoAcademico.incumplimiento_actividades_pct > 30.0
            ).label("riesgo_des"),
        )
        if gestion_filtro:
            q = q.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if programa_filtro:
            q = q.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{programa_filtro}%"))

        row = q.first()
        total_eval = row.total or 0 if row else 0
        if total_eval == 0:
            return self._academicos_con_cmi({
                "promedio_general_notas": None,
                "tasa_aprobacion_pct": None,
                "tasa_reprobacion_pct": None,
                "estudiantes_en_riesgo_academico": 0,
                "estudiantes_en_riesgo_desercion": 0,
                "total_evaluaciones_registradas": 0
            }, cmi, gestion_filtro, fuente)
        avg_nota = row.avg_nota
        aprobados = row.aprobados or 0
        riesgo_aca = row.riesgo_aca or 0
        riesgo_des = row.riesgo_des or 0

        evaluados = getattr(row, "evaluados", None)
        evaluados = total_eval if evaluados is None else evaluados
        tasa_apr = round((aprobados / evaluados) * 100.0, 2) if evaluados > 0 else None   # KPI-08 (DA-FU2)
        tasa_rep = round(100.0 - tasa_apr, 2) if tasa_apr is not None else None

        return self._academicos_con_cmi({
            "promedio_general_notas": round(float(avg_nota), 2) if avg_nota is not None else None,
            "tasa_aprobacion_pct": tasa_apr,
            "tasa_reprobacion_pct": tasa_rep,
            "estudiantes_en_riesgo_academico": int(riesgo_aca),
            "estudiantes_en_riesgo_desercion": int(riesgo_des),
            "total_evaluaciones_registradas": int(total_eval)
        }, cmi, gestion_filtro, fuente)

    @staticmethod
    def _academicos_con_cmi(res: Dict[str, Any], cmi: Dict[str, Optional[float]], gestion: Optional[int], fuente: str) -> Dict[str, Any]:
        """KPI-07 promedio, KPI-08 aprobacion y KPI-09 riesgo academico: el valor del CMI manda (ADW-L5)."""
        if cmi:
            res["promedio_general_notas"] = cmi_valores.redondear(cmi.get("KPI-07"))
            res["tasa_aprobacion_pct"] = cmi_valores.redondear(cmi.get("KPI-08"))
            res["tasa_reprobacion_pct"] = None if res["tasa_aprobacion_pct"] is None else round(100.0 - res["tasa_aprobacion_pct"], 2)
            kpi09 = cmi.get("KPI-09")
            res["estudiantes_en_riesgo_academico"] = int(kpi09) if kpi09 is not None else 0
        res["gestion"] = gestion
        res["fuente"] = fuente
        return res

    def obtener_kpis_financieros(
        self,
        gestion_filtro: Optional[int] = None,
        programa_filtro: Optional[str] = None
    ) -> Dict[str, Any]:
        prog_label = func.coalesce(func.nullif(DimModulo.programa, ""), DimModulo.nombre_modulo, "Programa General")
        gestion_filtro, cmi, fuente = self._contexto_cmi(gestion_filtro, programa_filtro)

        q = self.db.query(
            func.count(FactSituacionFinanciera.id_hecho_fin).label("total"),
            func.sum(FactSituacionFinanciera.monto_deuda).label("total_deuda"),
            func.sum(FactSituacionFinanciera.monto_pagado).label("total_pagado"),
            func.count(FactSituacionFinanciera.id_hecho_fin).filter(FactSituacionFinanciera.cuotas_impagas > 0).label("con_mora"),
            func.sum(FactSituacionFinanciera.cuotas_impagas).label("sum_cuotas"),
            func.count(FactSituacionFinanciera.id_hecho_fin).filter(FactSituacionFinanciera.estado_cartera == "Previsionable").label("previsionable"),
            func.count(FactSituacionFinanciera.id_hecho_fin).filter(FactSituacionFinanciera.estado_cartera.in_(("Mora", "En Mora"))).label("mora"),
            func.count(FactSituacionFinanciera.id_hecho_fin).filter(FactSituacionFinanciera.estado_cartera == "Vigente").label("vigente"),
        )
        if gestion_filtro:
            q = q.join(DimTiempo, FactSituacionFinanciera.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if programa_filtro:
            q = q.join(DimModulo, FactSituacionFinanciera.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{programa_filtro}%"))

        row = q.first()
        total_fin = row.total or 0 if row else 0
        if total_fin == 0:
            return self._financieros_con_cmi({
                "monto_total_deuda_bs": None,
                "total_recaudado_bs": None,
                "estudiantes_con_cuotas_impagas": 0,
                "total_cuotas_impagas": 0,
                "estudiantes_cartera_previsionable": 0,
                "estudiantes_cartera_mora": 0,
                "estudiantes_cartera_vigente": 0
            }, cmi, gestion_filtro, fuente)
        total_deuda = row.total_deuda
        con_mora = row.con_mora or 0
        sum_cuotas = row.sum_cuotas or 0
        previsionable = row.previsionable or 0
        mora = row.mora or 0
        vigente = row.vigente or 0

        return self._financieros_con_cmi({
            "monto_total_deuda_bs": round(float(total_deuda), 2) if total_deuda is not None else None,
            "total_recaudado_bs": round(float(getattr(row, "total_pagado", None)), 2) if getattr(row, "total_pagado", None) is not None else None,
            "estudiantes_con_cuotas_impagas": int(con_mora),
            "total_cuotas_impagas": int(sum_cuotas),
            "estudiantes_cartera_previsionable": int(previsionable),
            "estudiantes_cartera_mora": int(mora),
            "estudiantes_cartera_vigente": int(vigente)
        }, cmi, gestion_filtro, fuente)

    @staticmethod
    def _financieros_con_cmi(res: Dict[str, Any], cmi: Dict[str, Optional[float]], gestion: Optional[int], fuente: str) -> Dict[str, Any]:
        """Los conteos por estado de cartera son descriptivos (no son KPI del CMI). Los KPI de mora salen del CMI."""
        if cmi:
            res["mora_estudiantes_pct"] = cmi_valores.redondear(cmi.get("KPI-05"))
            res["cartera_vencida_pct"] = cmi_valores.redondear(cmi.get("KPI-15"))
            kpi04 = cmi.get("KPI-04")
            res["estudiantes_con_riesgo_financiero"] = int(kpi04) if kpi04 is not None else None
        res["gestion"] = gestion
        res["fuente"] = fuente
        return res

    @staticmethod
    def calcular_ticket_promedio(recaudacion: float, matricula: int) -> float:
        """
        Calcula el ratio exacto:
            ticket_promedio_bs = recaudación / matrícula
        con manejo estricto y seguro de división por cero.
        """
        if not matricula or matricula <= 0:
            return 0.0
        return round(float(recaudacion) / float(matricula), 2)

    def calcular_ticket_promedio_por_programa(
        self,
        programa_filtro: Optional[str] = None,
        gestion_filtro: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        """
        Calcula el KPI:
            ticket_promedio_bs = recaudación / matrícula
        por programa (Perspectiva FINANCIERA del CMI).
        
        Obtiene dinámicamente desde el DW:
          - Recaudación vía FactSituacionFinanciera (monto_pagado) cruzado con DimModulo.
          - Matrícula vía FactRendimientoAcademico (conteo distinto de id_estudiante) cruzado con DimModulo.
          - Si no existen datos en el DW, retorna una lista vacía sin valores hardcodeados.
        """
        prog_label = func.coalesce(func.nullif(DimModulo.programa, ""), DimModulo.nombre_modulo, "Programa General")

        # Recaudación por programa desde fact_situacion_financiera
        q_rec = self.db.query(
            prog_label.label("programa"),
            func.sum(func.coalesce(FactSituacionFinanciera.monto_pagado, 0.0)).label("total_recaudacion"),
            func.count(func.distinct(FactSituacionFinanciera.id_estudiante)).label("alumnos_pagantes")
        ).outerjoin(DimModulo, FactSituacionFinanciera.id_modulo == DimModulo.id_modulo)

        if gestion_filtro:
            q_rec = q_rec.join(DimTiempo, FactSituacionFinanciera.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if programa_filtro:
            q_rec = q_rec.filter(prog_label.ilike(f"%{programa_filtro}%"))
        rows_rec = q_rec.group_by(prog_label).all()

        # Matrícula académica por programa desde fact_rendimiento_academico
        q_mat = self.db.query(
            prog_label.label("programa"),
            func.count(func.distinct(FactRendimientoAcademico.id_estudiante)).label("total_matricula")
        ).outerjoin(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo)

        if gestion_filtro:
            q_mat = q_mat.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if programa_filtro:
            q_mat = q_mat.filter(prog_label.ilike(f"%{programa_filtro}%"))
        rows_mat = q_mat.group_by(prog_label).all()

        recaudaciones = {r[0]: (float(r[1] or 0.0), int(r[2] or 0)) for r in rows_rec if r[0]}
        matriculas = {r[0]: int(r[1] or 0) for r in rows_mat if r[0]}

        todos_programas = sorted(list(set(recaudaciones.keys()) | set(matriculas.keys())))
        if not todos_programas:
            return []

        resultado = []
        for prog in todos_programas:
            rec_tupla = recaudaciones.get(prog, (0.0, 0))
            recaudacion_val = rec_tupla[0]
            matricula_val = matriculas.get(prog) or rec_tupla[1] or 0
            ticket = self.calcular_ticket_promedio(recaudacion_val, matricula_val)
            resultado.append({
                "programa": prog,
                "recaudacion_bs": round(recaudacion_val, 2),
                "matricula": matricula_val,
                "ticket_promedio_bs": ticket
            })

        return resultado

    def obtener_kpis_pipeline(
        self,
        gestion_filtro: Optional[int] = None,
        programa_filtro: Optional[str] = None
    ) -> Dict[str, Any]:
        prog_label = func.coalesce(func.nullif(DimModulo.programa, ""), DimModulo.nombre_modulo, "Programa General")
        docs_proc = self.db.query(func.count(DimOrigenDocumental.id_documento)).scalar() or 0

        q_aca = self.db.query(
            func.avg(FactRendimientoAcademico.nivel_confianza_ia).label("avg_conf"),
            func.count(FactRendimientoAcademico.id_hecho_aca).filter(
                FactRendimientoAcademico.requiere_revision == True
            ).label("req_rev"),
            func.count(FactRendimientoAcademico.id_hecho_aca).label("total_hechos"),
        )
        if gestion_filtro:
            q_aca = q_aca.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if programa_filtro:
            q_aca = q_aca.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{programa_filtro}%"))

        row_aca = q_aca.first()
        avg_conf = row_aca.avg_conf if row_aca and row_aca.avg_conf is not None else None
        req_rev = row_aca.req_rev if row_aca and row_aca.req_rev is not None else 0
        total_hechos = row_aca.total_hechos if row_aca and row_aca.total_hechos else 0

        stg_count = self.db.query(func.count(StagingEntidadNoResuelta.id_staging)).filter(
            StagingEntidadNoResuelta.resuelto == False
        ).scalar() or 0

        # ADW-L5 (B4): la calidad cuenta tambien las entidades pendientes en staging; antes solo se contaban los hechos y
        # la tasa salia cerca de 99,6 % con 1.413 casos esperando revision.
        universo = total_hechos + int(stg_count)
        if universo > 0:
            tasa_calidad = round(max(0.0, 100.0 - (((req_rev + int(stg_count)) / universo) * 100.0)), 2)
        else:
            tasa_calidad = None

        return {
            "total_documentos_procesados": int(docs_proc),
            "promedio_confianza_ia": round(float(avg_conf), 4) if avg_conf is not None else None,
            "registros_requieren_revision": int(req_rev),
            "entidades_no_resueltas_staging": int(stg_count),
            "tasa_calidad_nlp_pct": tasa_calidad
        }

    def obtener_consolidado_general(self) -> Dict[str, Any]:
        return {
            "status": "success",
            "fecha_calculo_iso": datetime.now().isoformat(),
            "academicos": self.obtener_kpis_academicos(),
            "financieros": self.obtener_kpis_financieros(),
            "pipeline_calidad": self.obtener_kpis_pipeline()
        }

    def obtener_perspectivas_cmi_completo(
        self,
        gestion: Optional[Union[int, str]] = None,
        programa: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Calcula las 4 Perspectivas Estratégicas Institucionales del CMI e implementa
        exactamente los 11 KPIs requeridos desde el DW, filtrables por gestión y programa.
        Si no existen datos para calcular un indicador, devuelve null (None).
        """
        gestion_filtro: Optional[int] = None
        if gestion is not None:
            g_str = str(gestion).strip()
            if g_str.isdigit():
                gestion_filtro = int(g_str)

        prog_filtro: Optional[str] = None
        if programa and str(programa).strip().upper() not in ("", "TODOS", "ALL", "GLOBAL"):
            prog_filtro = str(programa).strip()

        prog_label = func.coalesce(func.nullif(DimModulo.programa, ""), DimModulo.nombre_modulo, "Programa General")

        # ─────────────────────────────────────────────────────────────────────────
        # 1. KPI 1: TICKET PROMEDIO POR PROGRAMA (Perspectiva Financiera)
        # ticket_promedio_programa = recaudación del programa / matriculados del programa
        # Tablas: fact_situacion_financiera, fact_rendimiento_academico, dim_modulo, dim_tiempo
        # ─────────────────────────────────────────────────────────────────────────
        # ADW-L5: sin filtro de programa, la gestion es la del CMI (la pedida o la ultima), no «todas»
        gestion_filtro, cmi, fuente = self._contexto_cmi(gestion_filtro, prog_filtro)

        try:
            ticket_programas = self.calcular_ticket_promedio_por_programa(
                programa_filtro=prog_filtro,
                gestion_filtro=gestion_filtro
            )
        except Exception:
            ticket_programas = []

        total_rec_prog = sum(p.get("recaudacion_bs", 0.0) for p in ticket_programas)
        total_mat_prog = sum(p.get("matricula", 0) for p in ticket_programas)

        if total_mat_prog > 0:
            ticket_promedio_general = self.calcular_ticket_promedio(total_rec_prog, total_mat_prog)
        else:
            # Consulta agregada directa al DW
            q_rec_global = self.db.query(func.sum(FactSituacionFinanciera.monto_pagado))
            q_mat_global = self.db.query(func.count(func.distinct(FactRendimientoAcademico.id_estudiante)))
            if gestion_filtro:
                q_rec_global = q_rec_global.join(DimTiempo, FactSituacionFinanciera.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
                q_mat_global = q_mat_global.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
            if prog_filtro:
                q_rec_global = q_rec_global.join(DimModulo, FactSituacionFinanciera.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))
                q_mat_global = q_mat_global.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

            rec_g = q_rec_global.scalar()
            mat_g = q_mat_global.scalar()
            if rec_g is not None and mat_g is not None and mat_g > 0:
                ticket_promedio_general = round(float(rec_g) / float(mat_g), 2)
            else:
                ticket_promedio_general = None

        # ─────────────────────────────────────────────────────────────────────────
        # 2. KPI 2: CUMPLIMIENTO DE METAS MENSUAL (Perspectiva Financiera)
        # cumplimiento_metas_mensual = ejecutado del mes / meta del mes × 100
        # Tablas: fact_rentabilidad, dim_tiempo, dim_modulo
        # ─────────────────────────────────────────────────────────────────────────
        # FU-L6 (DA4): solo cuenta la meta MENSUAL (una meta anual no es la meta de ningún mes) y solo un mes CERRADO: el mes de corte de
        # la fuente (último mes con ejecutado de toda la tabla) es parcial, salvo diciembre. Sin meta mensual en el mes, KPI sin dato.
        from core.esquema_opcional import columnas_fu_l6
        meta_mensual_sql = (
            func.sum(case((FactRentabilidad.granularidad_meta == "ANUAL", None), else_=FactRentabilidad.monto_meta))
            if "granularidad_meta" in columnas_fu_l6(self.db, "fact_rentabilidad") else func.sum(FactRentabilidad.monto_meta)
        )
        q_rent_m = self.db.query(
            DimTiempo.periodo_mes,
            func.sum(FactRentabilidad.monto_ejecutado).label("ejecutado"),
            meta_mensual_sql.label("meta")
        ).join(DimTiempo, FactRentabilidad.id_tiempo == DimTiempo.id_tiempo)

        if gestion_filtro:
            q_rent_m = q_rent_m.filter(DimTiempo.gestion == gestion_filtro)
        if prog_filtro:
            q_rent_m = q_rent_m.join(DimModulo, FactRentabilidad.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

        corte_ejecutado = self.db.query(func.max(DimTiempo.periodo_mes)).join(
            FactRentabilidad, FactRentabilidad.id_tiempo == DimTiempo.id_tiempo).filter(FactRentabilidad.monto_ejecutado > 0).scalar()
        q_rent_m = q_rent_m.group_by(DimTiempo.periodo_mes).order_by(DimTiempo.periodo_mes.desc())
        row_rent_m = next(
            (r for r in q_rent_m.all()
             if r.ejecutado is not None and float(r.ejecutado) > 0
             and (r.periodo_mes != corte_ejecutado or str(r.periodo_mes or "").endswith("-12"))),
            None,
        )

        if row_rent_m and row_rent_m.meta and float(row_rent_m.meta) > 0:
            cumplimiento_metas_mensual = round((float(row_rent_m.ejecutado or 0.0) / float(row_rent_m.meta)) * 100.0, 2)
        else:
            cumplimiento_metas_mensual = None

        # ─────────────────────────────────────────────────────────────────────────
        # 3. KPI 3: CUMPLIMIENTO DE METAS ANUAL (Perspectiva Financiera)
        # cumplimiento_metas_anual = ejecutado de la gestión / meta de la gestión × 100
        # Tablas: fact_rentabilidad, dim_tiempo, dim_modulo
        # ─────────────────────────────────────────────────────────────────────────
        q_rent_y = self.db.query(
            func.sum(FactRentabilidad.monto_ejecutado).label("total_ejecutado"),
            func.sum(FactRentabilidad.monto_meta).label("total_meta")
        ).join(DimTiempo, FactRentabilidad.id_tiempo == DimTiempo.id_tiempo)

        if gestion_filtro:
            q_rent_y = q_rent_y.filter(DimTiempo.gestion == gestion_filtro)
        if prog_filtro:
            q_rent_y = q_rent_y.join(DimModulo, FactRentabilidad.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

        row_rent_y = q_rent_y.first()
        total_ejecutado_bs = float(row_rent_y.total_ejecutado) if row_rent_y and row_rent_y.total_ejecutado is not None else None
        total_meta_bs = float(row_rent_y.total_meta) if row_rent_y and row_rent_y.total_meta is not None else None

        if total_meta_bs and total_meta_bs > 0 and total_ejecutado_bs is not None:
            cumplimiento_metas_anual = round((total_ejecutado_bs / total_meta_bs) * 100.0, 2)
        else:
            cumplimiento_metas_anual = None

        # ─────────────────────────────────────────────────────────────────────────
        # 4. KPI 4: ESTUDIANTES CON RIESGO FINANCIERO (Perspectiva Financiera)
        # nº de estudiantes DISTINTOS en mora por la regla única DA3: cuotas_impagas ≥ 2 (services/regla_mora.py).
        # 'Previsionable' ya no cuenta: el estado de cartera de la fuente es solo descriptivo (FU-L2).
        # Tablas: fact_situacion_financiera, dim_tiempo, dim_modulo
        # ─────────────────────────────────────────────────────────────────────────
        q_fin_base = self.db.query(FactSituacionFinanciera.id_hecho_fin)
        if gestion_filtro:
            q_fin_base = q_fin_base.join(DimTiempo, FactSituacionFinanciera.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if prog_filtro:
            q_fin_base = q_fin_base.join(DimModulo, FactSituacionFinanciera.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

        has_fin_data = (q_fin_base.first() is not None)

        if not has_fin_data:
            estudiantes_riesgo_financiero = None
        else:
            q_riesgo_fin = self.db.query(
                func.count(func.distinct(FactSituacionFinanciera.id_estudiante))
            ).filter(
                FactSituacionFinanciera.cuotas_impagas >= UMBRAL_CUOTAS_MORA
            )
            if gestion_filtro:
                q_riesgo_fin = q_riesgo_fin.join(DimTiempo, FactSituacionFinanciera.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
            if prog_filtro:
                q_riesgo_fin = q_riesgo_fin.join(DimModulo, FactSituacionFinanciera.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))
            estudiantes_riesgo_financiero = q_riesgo_fin.scalar()
            if estudiantes_riesgo_financiero is not None:
                estudiantes_riesgo_financiero = int(estudiantes_riesgo_financiero)

        # ─────────────────────────────────────────────────────────────────────────
        # 5. KPI 5: ESTADO DE CARTERA (Perspectiva Financiera)
        # Desglose de estudiantes distintos por estado_cartera (Vigente, En Mora, Previsionable)
        # Tablas: fact_situacion_financiera, dim_tiempo, dim_modulo
        # ─────────────────────────────────────────────────────────────────────────
        if not has_fin_data:
            estado_cartera_desglose = None
            vigente_count = None
            mora_count = None
            prev_count = None
            mora_total_pct = None
            monto_deuda_bs = None
            drilldown_cartera = []
        else:
            q_cart = self.db.query(
                FactSituacionFinanciera.estado_cartera,
                func.count(func.distinct(FactSituacionFinanciera.id_estudiante)).label("alumnos"),
                func.sum(func.coalesce(FactSituacionFinanciera.monto_deuda, 0.0)).label("monto_deuda")
            )
            if gestion_filtro:
                q_cart = q_cart.join(DimTiempo, FactSituacionFinanciera.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
            if prog_filtro:
                q_cart = q_cart.join(DimModulo, FactSituacionFinanciera.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

            rows_cart = q_cart.group_by(FactSituacionFinanciera.estado_cartera).all()
            cart_map = {str(r[0] or "").strip(): (int(r[1] or 0), float(r[2] or 0.0)) for r in rows_cart}

            vigente_count = cart_map.get("Vigente", (0, 0.0))[0]
            mora_count = cart_map.get("Mora", cart_map.get("En Mora", (0, 0.0)))[0]
            prev_count = cart_map.get("Previsionable", (0, 0.0))[0]
            total_alumnos_cartera = vigente_count + mora_count + prev_count

            estado_cartera_desglose = {
                "Vigente": vigente_count,
                "En Mora": mora_count,
                "Previsionable": prev_count,
                "Total": total_alumnos_cartera
            }

            mora_total_pct = round(((mora_count + prev_count) / total_alumnos_cartera) * 100.0, 2) if total_alumnos_cartera > 0 else 0.0
            monto_deuda_bs = sum(v[1] for v in cart_map.values())

            drilldown_cartera = [
                {
                    "estado": "Cartera Vigente",
                    "alumnos": vigente_count,
                    "pct_total": round((vigente_count / total_alumnos_cartera) * 100.0, 1) if total_alumnos_cartera > 0 else 0.0,
                    "monto_estimado_bs": cart_map.get("Vigente", (0, 0.0))[1],
                    "riesgo": "Bajo"
                },
                {
                    "estado": f"Mora (≥ {UMBRAL_CUOTAS_MORA} cuotas impagas, DA3)",
                    "alumnos": mora_count,
                    "pct_total": round((mora_count / total_alumnos_cartera) * 100.0, 1) if total_alumnos_cartera > 0 else 0.0,
                    "monto_estimado_bs": cart_map.get("Mora", cart_map.get("En Mora", (0, 0.0)))[1],
                    "riesgo": "Medio"
                },
                {
                    "estado": "Previsionable (> 90 días)",
                    "alumnos": prev_count,
                    "pct_total": round((prev_count / total_alumnos_cartera) * 100.0, 1) if total_alumnos_cartera > 0 else 0.0,
                    "monto_estimado_bs": cart_map.get("Previsionable", (0, 0.0))[1],
                    "riesgo": "Crítico"
                }
            ]

        # ─────────────────────────────────────────────────────────────────────────
        # 6. KPI 6: TASA DE CONVERSIÓN DE ADMISIONES (Perspectiva Cliente y Mercado)
        # tasa_conversion_admisiones = total matriculados / total postulantes (o leads) × 100
        # Solo parejas explícitas de captación: las admisiones no acreditan leads.
        # Tablas: fact_marketing, dim_tiempo, dim_modulo
        # ─────────────────────────────────────────────────────────────────────────
        q_mkt = self.db.query(
            func.sum(FactMarketing.inscritos_captacion).label("total_inscritos"),
            func.sum(FactMarketing.leads_captacion).label("total_leads")
        ).filter(FactMarketing.leads_captacion > 0,
                 FactMarketing.inscritos_captacion >= 0,
                 FactMarketing.inscritos_captacion <= FactMarketing.leads_captacion)
        if gestion_filtro:
            q_mkt = q_mkt.join(DimTiempo, FactMarketing.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if prog_filtro:
            q_mkt = q_mkt.join(DimModulo, FactMarketing.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

        row_mkt = q_mkt.first()
        total_inscritos_mkt = int(row_mkt.total_inscritos) if row_mkt and row_mkt.total_inscritos is not None else None
        total_leads_mkt = int(row_mkt.total_leads) if row_mkt and row_mkt.total_leads is not None else None

        if total_leads_mkt and total_leads_mkt > 0 and total_inscritos_mkt is not None:
            tasa_conversion_admisiones = round((total_inscritos_mkt / total_leads_mkt) * 100.0, 2)
        else:
            tasa_conversion_admisiones = None

        # ─────────────────────────────────────────────────────────────────────────
        # 7. KPI 7: PROMEDIO ACUMULADO POR PROGRAMA (Perspectiva Académica)
        # promedio ponderado de notas finales de los estudiantes del programa
        # Tablas: fact_rendimiento_academico, dim_modulo, dim_tiempo
        # ─────────────────────────────────────────────────────────────────────────
        q_notas_base = self.db.query(FactRendimientoAcademico.id_hecho_aca).filter(
            FactRendimientoAcademico.nota_final.isnot(None)
        )
        if gestion_filtro:
            q_notas_base = q_notas_base.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if prog_filtro:
            q_notas_base = q_notas_base.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

        has_notas = (q_notas_base.first() is not None)

        if not has_notas:
            promedio_acumulado_general = None
            promedio_programas = []
        else:
            q_prog_notas = self.db.query(
                prog_label.label("programa"),
                func.avg(FactRendimientoAcademico.nota_final).label("promedio_notas"),
                func.count(FactRendimientoAcademico.id_hecho_aca).label("evaluados")
            ).outerjoin(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(
                FactRendimientoAcademico.nota_final.isnot(None)
            )
            if gestion_filtro:
                q_prog_notas = q_prog_notas.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
            if prog_filtro:
                q_prog_notas = q_prog_notas.filter(prog_label.ilike(f"%{prog_filtro}%"))

            rows_prog_notas = q_prog_notas.group_by(prog_label).all()
            promedio_programas = [
                {
                    "programa": r[0],
                    "promedio_notas": round(float(r[1]), 2),
                    "evaluados": int(r[2])
                }
                for r in rows_prog_notas if r[0] and r[1] is not None
            ]

            q_avg_gen = self.db.query(func.avg(FactRendimientoAcademico.nota_final)).filter(
                FactRendimientoAcademico.nota_final.isnot(None)
            )
            if gestion_filtro:
                q_avg_gen = q_avg_gen.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
            if prog_filtro:
                q_avg_gen = q_avg_gen.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

            val_avg_gen = q_avg_gen.scalar()
            promedio_acumulado_general = round(float(val_avg_gen), 2) if val_avg_gen is not None else None

        # ─────────────────────────────────────────────────────────────────────────
        # 8. KPI 8: TASA DE APROBACIÓN Y REPROBACIÓN POR MÓDULO (Perspectiva Académica)
        # aprobados / evaluados × 100 y reprobados / evaluados × 100
        # Tablas: fact_rendimiento_academico, dim_modulo, dim_tiempo
        # ─────────────────────────────────────────────────────────────────────────
        if not has_notas:
            tasa_aprobacion_global = None
            tasa_reprobacion_global = None
            desglose_modulos = []
        else:
            cond_aprobado, cond_evaluado = self._reglas_resultado()   # DA-FU2
            q_mod = self.db.query(
                DimModulo.nombre_modulo,
                func.count(FactRendimientoAcademico.id_hecho_aca).label("evaluados"),
                func.count(FactRendimientoAcademico.id_hecho_aca).filter(cond_aprobado).label("aprobados")
            ).outerjoin(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(cond_evaluado)
            if gestion_filtro:
                q_mod = q_mod.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
            if prog_filtro:
                q_mod = q_mod.filter(prog_label.ilike(f"%{prog_filtro}%"))

            rows_mod = q_mod.group_by(DimModulo.nombre_modulo).all()
            desglose_modulos = []
            tot_eval_global = 0
            tot_apr_global = 0
            for r in rows_mod:
                ev = int(r[1] or 0)
                ap = int(r[2] or 0)
                tot_eval_global += ev
                tot_apr_global += ap
                t_apr = round((ap / ev) * 100.0, 2) if ev > 0 else 0.0
                t_rep = round(100.0 - t_apr, 2)
                desglose_modulos.append({
                    "modulo": r[0] or "Módulo Desconocido",
                    "evaluados": ev,
                    "aprobados": ap,
                    "reprobados": ev - ap,
                    "tasa_aprobacion_pct": t_apr,
                    "tasa_reprobacion_pct": t_rep
                })

            if tot_eval_global > 0:
                tasa_aprobacion_global = round((tot_apr_global / tot_eval_global) * 100.0, 2)
                tasa_reprobacion_global = round(100.0 - tasa_aprobacion_global, 2)
            else:
                tasa_aprobacion_global = None
                tasa_reprobacion_global = None

        # ─────────────────────────────────────────────────────────────────────────
        # 9. KPI 9: ESTUDIANTES CON RIESGO ACADÉMICO (Perspectiva Académica)
        # nº de estudiantes DISTINTOS con promedio ≤ 70
        # Tablas: fact_rendimiento_academico, dim_tiempo, dim_modulo
        # ─────────────────────────────────────────────────────────────────────────
        if not has_notas:
            estudiantes_riesgo_academico = None
        else:
            subq_riesgo_aca = self.db.query(
                FactRendimientoAcademico.id_estudiante
            ).filter(
                FactRendimientoAcademico.nota_final.isnot(None)
            )
            if gestion_filtro:
                subq_riesgo_aca = subq_riesgo_aca.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
            if prog_filtro:
                subq_riesgo_aca = subq_riesgo_aca.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

            subq_riesgo_aca = subq_riesgo_aca.group_by(FactRendimientoAcademico.id_estudiante).having(
                func.avg(FactRendimientoAcademico.nota_final) <= 70.0
            ).subquery()

            count_riesgo_aca = self.db.query(func.count(subq_riesgo_aca.c.id_estudiante)).scalar()
            estudiantes_riesgo_academico = int(count_riesgo_aca) if count_riesgo_aca is not None else 0

        # ─────────────────────────────────────────────────────────────────────────
        # 10. KPI 10: CONFIANZA MEDIA DE EXTRACCIÓN BETO (Perspectiva Procesos Internos)
        # promedio de nivel_confianza_ia de las extracciones del modelo
        # Tablas: fact_rendimiento_academico, dim_tiempo, dim_modulo
        # ─────────────────────────────────────────────────────────────────────────
        q_conf = self.db.query(
            func.avg(FactRendimientoAcademico.nivel_confianza_ia)
        ).filter(
            FactRendimientoAcademico.nivel_confianza_ia.isnot(None)
        )
        if gestion_filtro:
            q_conf = q_conf.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if prog_filtro:
            q_conf = q_conf.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

        avg_conf_val = q_conf.scalar()
        if avg_conf_val is not None:
            confianza_media_beto = round(float(avg_conf_val), 4)
        else:
            confianza_media_beto = None

        # ─────────────────────────────────────────────────────────────────────────
        # 11. KPI 11: TASA DE AUTOMATIZACIÓN DIRECTA (Perspectiva Procesos Internos)
        # extracciones automáticas (confianza ≥ 0,85) / total extracciones × 100
        # Tablas: fact_rendimiento_academico, dim_tiempo, dim_modulo
        # ─────────────────────────────────────────────────────────────────────────
        q_auto_tot = self.db.query(
            func.count(FactRendimientoAcademico.id_hecho_aca).label("total"),
            func.count(FactRendimientoAcademico.id_hecho_aca).filter(FactRendimientoAcademico.nivel_confianza_ia >= 0.85).label("auto")
        ).filter(
            FactRendimientoAcademico.nivel_confianza_ia.isnot(None)
        )
        if gestion_filtro:
            q_auto_tot = q_auto_tot.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if prog_filtro:
            q_auto_tot = q_auto_tot.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))

        row_auto = q_auto_tot.first()
        tot_ext = int(row_auto.total or 0) if row_auto else 0
        aut_ext = int(row_auto.auto or 0) if row_auto else 0

        if tot_ext > 0:
            tasa_automatizacion_directa = round((aut_ext / tot_ext) * 100.0, 2)
        else:
            tasa_automatizacion_directa = None

        # Métricas de soporte para DataOps
        docs_proc = self.db.query(func.count(DimOrigenDocumental.id_documento)).scalar() or 0
        q_hitl = self.db.query(func.count(FactRendimientoAcademico.id_hecho_aca)).filter(
            FactRendimientoAcademico.requiere_revision == True
        )
        if gestion_filtro:
            q_hitl = q_hitl.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if prog_filtro:
            q_hitl = q_hitl.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))
        registros_hitl = q_hitl.scalar() or 0

        stg_count = self.db.query(func.count(StagingEntidadNoResuelta.id_staging)).filter(
            StagingEntidadNoResuelta.resuelto == False
        ).scalar() or 0

        # Conteo total de matrícula académica acumulada
        q_mat_tot = self.db.query(func.count(func.distinct(FactRendimientoAcademico.id_estudiante)))
        if gestion_filtro:
            q_mat_tot = q_mat_tot.join(DimTiempo, FactRendimientoAcademico.id_tiempo == DimTiempo.id_tiempo).filter(DimTiempo.gestion == gestion_filtro)
        if prog_filtro:
            q_mat_tot = q_mat_tot.join(DimModulo, FactRendimientoAcademico.id_modulo == DimModulo.id_modulo).filter(prog_label.ilike(f"%{prog_filtro}%"))
        total_matricula_acumulada = q_mat_tot.scalar()

        # ─────────────────────────────────────────────────────────────────────────
        # Estructura consolidada CMI en 4 Perspectivas Estratégicas y 11 KPIs
        # ─────────────────────────────────────────────────────────────────────────
        if cmi:
            # Cifras que el CMI tambien publica: su valor manda, tambien cuando es «sin dato» (None).
            def _v(codigo, n=2):
                return cmi_valores.redondear(cmi.get(codigo), n)

            def _entero(codigo):
                return None if cmi.get(codigo) is None else int(cmi[codigo])

            ticket_promedio_general = _v("KPI-01")
            cumplimiento_metas_mensual = _v("KPI-02")
            cumplimiento_metas_anual = _v("KPI-13")
            estudiantes_riesgo_financiero = _entero("KPI-04")
            mora_total_pct = _v("KPI-05")
            tasa_conversion_admisiones = _v("KPI-06")
            total_matricula_acumulada = _entero("KPI-21")
            promedio_acumulado_general = _v("KPI-07")
            tasa_aprobacion_global = _v("KPI-08")
            tasa_reprobacion_global = None if tasa_aprobacion_global is None else round(100.0 - tasa_aprobacion_global, 2)
            estudiantes_riesgo_academico = _entero("KPI-09")
            confianza_media_beto = None if cmi.get("KPI-10") is None else round(float(cmi["KPI-10"]) / 100.0, 4)
            tasa_automatizacion_directa = _v("KPI-11")
            stg_count = _entero("KPI-18") or 0

        perspectiva_financiera = {
            "ticket_promedio_bs": ticket_promedio_general,
            "ticket_promedio_programas": ticket_programas,
            "cumplimiento_metas_mensual_pct": cumplimiento_metas_mensual,
            "cumplimiento_metas_anual_pct": cumplimiento_metas_anual,
            "recaudacion_vs_meta_pct": cumplimiento_metas_anual,
            "monto_total_recaudado_bs": total_ejecutado_bs,
            "monto_meta_gestion_bs": total_meta_bs,
            "monto_total_deuda_bs": monto_deuda_bs,
            "mora_total_pct": mora_total_pct,
            "estudiantes_riesgo_financiero": estudiantes_riesgo_financiero,
            "estado_cartera": estado_cartera_desglose,
            "estudiantes_cartera_vigente": vigente_count,
            "estudiantes_cartera_mora": mora_count,
            "estudiantes_cartera_previsionable": prev_count,
            "drilldown_cartera": drilldown_cartera
        }

        perspectiva_cliente = {
            "tasa_conversion_admisiones_pct": tasa_conversion_admisiones,
            "total_matricula_acumulada": total_matricula_acumulada,
            "total_postulantes_leads": total_leads_mkt
        }

        perspectiva_procesos = {
            "confianza_media_beto": confianza_media_beto,
            "confianza_media_beto_pct": round(confianza_media_beto * 100.0, 2) if confianza_media_beto is not None else None,
            "tasa_automatizacion_directa": tasa_automatizacion_directa,
            "tasa_automatizacion_pct": tasa_automatizacion_directa,
            "documentos_procesados": int(docs_proc),
            "registros_derivados_hitl": int(registros_hitl),
            "entidades_no_resueltas": int(stg_count)
        }

        perspectiva_aprendizaje = {
            "promedio_general_notas": promedio_acumulado_general,
            "promedio_acumulado_programa": promedio_programas,
            "tasa_aprobacion_pct": tasa_aprobacion_global,
            "tasa_reprobacion_pct": tasa_reprobacion_global,
            "estudiantes_en_riesgo": estudiantes_riesgo_academico,
            "estudiantes_riesgo_academico": estudiantes_riesgo_academico,
            "tasas_por_modulo": desglose_modulos
        }

        kpis_exactos_11 = {
            "1_ticket_promedio_por_programa": {
                "valor": ticket_promedio_general,
                "desglose": ticket_programas
            },
            "2_cumplimiento_metas_mensual": cumplimiento_metas_mensual,
            "3_cumplimiento_metas_anual": cumplimiento_metas_anual,
            "4_estudiantes_riesgo_financiero": estudiantes_riesgo_financiero,
            "5_estado_cartera": estado_cartera_desglose,
            "6_tasa_conversion_admisiones": tasa_conversion_admisiones,
            "7_promedio_acumulado_por_programa": {
                "general": promedio_acumulado_general,
                "programas": promedio_programas
            },
            "8_tasa_aprobacion_reprobacion_por_modulo": {
                "aprobacion_global_pct": tasa_aprobacion_global,
                "reprobacion_global_pct": tasa_reprobacion_global,
                "modulos": desglose_modulos
            },
            "9_estudiantes_riesgo_academico": estudiantes_riesgo_academico,
            "10_confianza_media_extraccion_beto": confianza_media_beto,
            "11_tasa_automatizacion_directa": tasa_automatizacion_directa
        }

        return {
            "status": "success",
            "fecha_calculo_iso": datetime.now().isoformat(),
            "filtros": {
                "gestion": gestion_filtro,
                "programa": prog_filtro
            },
            "fuente": fuente,
            "kpis": kpis_exactos_11,
            "perspectivas": {
                "financiera": perspectiva_financiera,
                "cliente_mercado": perspectiva_cliente,
                "procesos_internos": perspectiva_procesos,
                "aprendizaje_crecimiento": perspectiva_aprendizaje
            }
        }


def costos_por_programa(db: Session, programa: Optional[str] = None) -> List[Dict[str, Any]]:
    """
    Egreso, ingreso y rentabilidad por programa (fact_costo_programa, BD Egresos y similares).
    Un programa reúne sus series/módulos: 'POS-5377-M01' y 'POS-5377' suman en 'POS-5377'.
    """
    from models.fact_costo_programa import FactCostoPrograma
    pos_programa = func.substring(DimModulo.pos_code, r"^(POS-\d+)")
    q = db.query(
        pos_programa.label("pos"),
        func.max(func.coalesce(func.nullif(DimModulo.programa, ""), DimModulo.nombre_modulo)).label("programa"),
        func.count(FactCostoPrograma.id_hecho_costo).label("n_series"),
        func.sum(FactCostoPrograma.ingreso).label("ingreso"),
        func.sum(FactCostoPrograma.egreso_real).label("egreso"),
        func.sum(FactCostoPrograma.rentabilidad).label("rentabilidad"),
        func.count(FactCostoPrograma.id_hecho_costo).filter(FactCostoPrograma.requiere_revision.is_(True)).label("en_revision"),
    ).join(DimModulo, DimModulo.id_modulo == FactCostoPrograma.id_modulo)
    if programa:
        q = q.filter(or_(DimModulo.pos_code.ilike(f"%{programa}%"), DimModulo.programa.ilike(f"%{programa}%")))
    filas = q.group_by(pos_programa).order_by(func.sum(FactCostoPrograma.rentabilidad).desc().nullslast()).all()

    def _f(v):
        return round(float(v), 2) if v is not None else None

    return [{
        "pos": f.pos, "programa": f.programa, "n_series": f.n_series, "ingreso_bs": _f(f.ingreso),
        "egreso_bs": _f(f.egreso), "rentabilidad_bs": _f(f.rentabilidad),
        "margen_pct": round(float(f.rentabilidad) / float(f.ingreso) * 100, 1) if f.ingreso and f.rentabilidad is not None else None,
        "en_revision": f.en_revision,
    } for f in filas]


def techos_por_institucion(db: Session, gestion: Optional[int] = None) -> List[Dict[str, Any]]:
    """Convenios (techos) por institución cliente: programas, inscritos y monto (fact_techo_convenio)."""
    from models.fact_techo_convenio import FactTechoConvenio
    q = db.query(
        FactTechoConvenio.institucion,
        func.count(FactTechoConvenio.id_hecho_techo).label("n_convenios"),
        func.count(func.distinct(FactTechoConvenio.id_modulo)).label("n_programas"),
        func.sum(FactTechoConvenio.n_inscritos).label("inscritos"),
        func.sum(FactTechoConvenio.monto_convenio).label("monto"),
        func.min(FactTechoConvenio.gestion).label("desde"),
        func.max(FactTechoConvenio.gestion).label("hasta"),
        func.count(FactTechoConvenio.id_hecho_techo).filter(FactTechoConvenio.requiere_revision.is_(True)).label("en_revision"),
    )
    if gestion:
        q = q.filter(FactTechoConvenio.gestion == gestion)
    filas = q.group_by(FactTechoConvenio.institucion).order_by(func.sum(FactTechoConvenio.monto_convenio).desc().nullslast()).all()
    return [{
        "institucion": f.institucion, "n_convenios": f.n_convenios, "n_programas": f.n_programas,
        "inscritos": int(f.inscritos or 0), "monto_bs": round(float(f.monto or 0), 2),
        "gestion_desde": f.desde, "gestion_hasta": f.hasta, "en_revision": f.en_revision,
    } for f in filas]
