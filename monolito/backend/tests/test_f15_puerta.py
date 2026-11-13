"""F15-4 / C4.2: tabla de casos de la puerta de promocion."""
import pytest

from pipeline.semantic.reentrenamiento.puerta import aplicar_puerta, evaluar_modo_c, unidades_evaluacion


@pytest.mark.parametrize("cand,ref,error,pasa", [
    (0.979552, 0.979552, None, True),    # igual
    (0.980000, 0.979552, None, True),    # mejora
    (0.979551, 0.979552, None, False),   # baja 0.000001
    (0.849000, 0.800000, None, False),   # mejora a ref pero < 0.85
    (0.850000, 0.850000, None, True),    # empate en el umbral
    (None, 0.979552, "boom", False),     # error de evaluacion
])
def test_puerta(cand, ref, error, pasa):
    r = aplicar_puerta(cand, ref, error)
    assert r["pasa"] is pasa
    assert bool(r["motivos"]) is (not pasa)


def test_c3_2_al_lote_no_cambia_el_resultado_y_cuenta_lineas():
    pytest.importorskip("transformers"); pytest.importorskip("seqeval")
    from pipeline.semantic.reentrenamiento import puerta as P
    modelo = P.ROOT_DIR / "pipeline" / "semantic" / "beto_local"
    if not (modelo / "model.safetensors").exists():
        pytest.skip("beto_local no esta disponible")
    cargado = P.cargar_modelo(str(modelo), False)
    llamadas = []
    sin = evaluar_modo_c(str(modelo), P.GOLD_510, False, cargado)
    con = evaluar_modo_c(str(modelo), P.GOLD_510, False, cargado, lambda i, n: llamadas.append((i, n)))
    assert sin == con and (sin["tp"], sin["fp"], sin["fn"], sin["f1"]) == (503, 14, 7, 0.979552)
    assert llamadas[0] == (1, 180) and llamadas[-1] == (180, 180) and len(llamadas) == 180
    assert unidades_evaluacion(False, False) == 180
