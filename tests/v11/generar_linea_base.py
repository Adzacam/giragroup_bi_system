"""V1.1-B1: guarda la línea base del contrato del CMI (scorecard por gestión, resumen e historial de los 23 KPI).

    python tests/v11/generar_linea_base.py      (en el contenedor api, con TEST_DATABASE_URL a la copia)

Se corre UNA vez antes de tocar routers/cmi.py; test_v11_contrato_cmi.py compara contra estos JSON.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, "/app")

from tests.v11._cmi_cliente import cliente, copia_disponible  # noqa: E402

DESTINO = Path(__file__).resolve().parent / "linea_base"


def main():
    if not copia_disponible():
        sys.exit("TEST_DATABASE_URL no apunta a una copia válida.")
    DESTINO.mkdir(exist_ok=True)
    c = cliente()
    sc = c.get("/api/v1/cmi/scorecard").json()
    gestiones = sc["gestiones"]
    for g in gestiones:
        r = c.get(f"/api/v1/cmi/scorecard?gestion={g}")
        r.raise_for_status()
        (DESTINO / f"scorecard_{g}.json").write_text(json.dumps(r.json(), ensure_ascii=False, indent=1), "utf-8")
    r = c.get("/api/v1/cmi/resumen")
    r.raise_for_status()
    (DESTINO / "resumen.json").write_text(json.dumps(r.json(), ensure_ascii=False, indent=1), "utf-8")
    codigos = sorted({k["codigo"] for p in sc["perspectivas"] for k in p["kpis"]})
    hist = {}
    for cod in codigos:
        r = c.get(f"/api/v1/cmi/kpis/{cod}/historial")
        r.raise_for_status()
        hist[cod] = r.json()
    (DESTINO / "historial.json").write_text(json.dumps(hist, ensure_ascii=False, indent=1), "utf-8")
    print(f"gestiones={gestiones} kpis={len(codigos)}")


if __name__ == "__main__":
    main()
