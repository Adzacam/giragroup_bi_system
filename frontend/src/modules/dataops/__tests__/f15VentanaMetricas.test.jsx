// F15-7: ventana «Métricas del Modelo BETO» con datos vivos del registro de versiones.
// C7.1 sin import del JSON en el modal · C7.2 seis estados · C7.3 «Versión de la tesis» · C7.4 sin matriz, curva ni ablación.
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../../../context/AuthContext', () => ({
  useAuth: () => ({ role: 'ADMIN', user: { role: 'ADMIN' }, isAuthenticated: true }),
}));
vi.mock('../../../api/dataopsApi', () => ({ dataopsApi: {} }));

import { BetoMetricasContenido } from '../components/BetoMetricasModal';
import { filasPorTipo } from '../components/BetoMetricasTablas';
import { intervaloSondeo, SONDEO_CON_TAREA_MS, SONDEO_SIN_TAREA_MS } from '../hooks/useBetoModelo';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TESIS = {
  version: 'beto-v2', estado: 'PROMOVIDA', activo: true, es_version_tesis: true, n_ejemplos_hitl: 0, f1_gold_estricto: 0.9796,
  puerta: { pasa: true, motivos: ['version de la tesis (semilla)'] }, creado_en: '2026-11-10T10:00:00',
};
const METRICAS_TESIS = {
  version: 'beto-v2', modelo_base: 'dccuchile/bert-base-spanish-wwm-cased', best_epoch: 2, best_dev_f1: 0.9979, f1_gold_estricto: 0.9796,
  metricas: { por_tipo_estricto: {
    PROGRAMA: { support: 180, precision: 0.930481, recall: 0.966667, f1: 0.948229 },
    MODULO: { support: 150, precision: 1, recall: 1, f1: 1 },
  } },
};
const estadoBase = (extra = {}) => ({
  activa: { version: 'beto-v2', f1_gold_estricto: 0.9796 }, version_tesis: 'beto-v2',
  ejemplos_nuevos: { n: 12, minimo: 50, disponible: true }, puede_entrenar: false, razon: '12 de 50 ejemplos para poder entrenar.',
  entrenamiento: null, ultimo_candidato: null, ...extra,
});
const render = (props) => renderToStaticMarkup(
  <BetoMetricasContenido estado={estadoBase()} versiones={[TESIS]} metricas={METRICAS_TESIS} error={null} accion={{}} esAdmin {...props} />,
);

describe('F15-7 C7.2: seis estados de la ventana', () => {
  it('1. sin aviso de ejemplos suficientes: N de 50 y sin botón Entrenar', () => {
    const html = render();
    expect(html).toContain('12 de 50 ejemplos para poder entrenar.');
    expect(html).not.toContain('>Entrenar<');
  });

  it('2. aviso con N y botón Entrenar para ADMIN', () => {
    const e = estadoBase({ ejemplos_nuevos: { n: 63, minimo: 50, disponible: true }, puede_entrenar: true, razon: 'Hay ejemplos nuevos suficientes.' });
    const html = render({ estado: e });
    expect(html).toContain('Hay 63 ejemplos nuevos de la bandeja de revisión.');
    expect(html).toContain('>Entrenar<');
  });

  it('3. aviso con N sin botón para quien no es ADMIN', () => {
    const e = estadoBase({ ejemplos_nuevos: { n: 63, minimo: 50, disponible: true }, puede_entrenar: true });
    const html = render({ estado: e, esAdmin: false });
    expect(html).toContain('Hay 63 ejemplos nuevos de la bandeja de revisión.');
    expect(html).not.toContain('>Entrenar<');
    expect(html).not.toContain('>Activar<');
  });

  it('4. entrenamiento en curso: fase, Época e de 3, barra, tiempo restante, línea por época y Cancelar', () => {
    const e = estadoBase({
      entrenamiento: {
        id_tarea: 7, version: 'beto-r1', fase: 'entrenando', epoch: 2, epochs: 3, procesados: 120, total: 301, eta_s: 1800,
        eventos: [{ n: 1, tipo: 'epoca', epoch: 1, epochs: 3, dev_f1: 0.9312 }],
      },
    });
    const html = render({ estado: e });
    expect(html).toContain('Época 2 de 3');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="40"');
    expect(html).toContain('unos 30 min');
    expect(html).toContain('Época 1 de 3: F1 en validación 0,9312');
    expect(html).toContain('>Cancelar<');
    expect(html).not.toContain('Hay 63 ejemplos');
    expect(render({ estado: e, esAdmin: false })).not.toContain('>Cancelar<');
  });

  it('5. candidato no promovido: lo dice, con motivo y sin botón Activar', () => {
    const cand = {
      version: 'beto-r1', estado: 'NO_PROMOVIDA', activo: false, es_version_tesis: false, n_ejemplos_hitl: 58, f1_gold_estricto: 0.9701,
      puerta: { pasa: false, motivos: ['f1_cand 0.970100 < f1_ref 0.979600'] }, creado_en: '2026-11-30T09:00:00',
    };
    const e = estadoBase({
      ejemplos_nuevos: { n: 58, minimo: 50, disponible: true },
      razon: 'El conjunto de ejemplos ya dio un candidato no promovido (beto-r1).', ultimo_candidato: cand,
    });
    const html = render({ estado: e, versiones: [cand, TESIS] });
    expect(html).toContain('ya dio un candidato no promovido');
    expect(html).toContain('No promovida');
    expect(html).toContain('Motivo: f1_cand 0.970100 &lt; f1_ref 0.979600');
    expect(html).not.toContain('>Activar<');
  });

  it('6. error de API: aviso visible y sin cifras inventadas', () => {
    const html = render({ estado: null, versiones: null, metricas: null, error: 'No se pudo consultar el estado del modelo.' });
    expect(html).toContain('No se pudo consultar el estado del modelo.');
    expect(html).not.toContain('Versión activa');
    expect(html).not.toContain('Precisión por tipo de dato');
  });
});

describe('F15-7 C7.3: versión activa y marca de la tesis', () => {
  it('la cabecera dice la versión activa y el historial marca beto-v2 como Versión de la tesis', () => {
    const html = render();
    expect(html).toContain('Versión activa: <strong>beto-v2</strong>');
    expect(html.match(/Versión de la tesis/g).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('Resultados medidos con beto-v2.');
  });

  it('con una versión rK activa no se rotula la cabecera como tesis y se ofrece Activar la tesis', () => {
    const r1 = { ...TESIS, version: 'beto-r1', es_version_tesis: false, activo: true, f1_gold_estricto: 0.981, n_ejemplos_hitl: 60 };
    const v2 = { ...TESIS, activo: false, estado: 'PROMOVIDA' };
    const html = render({ estado: estadoBase({ activa: { version: 'beto-r1', f1_gold_estricto: 0.981 } }), versiones: [r1, v2],
      metricas: { ...METRICAS_TESIS, version: 'beto-r1', f1_gold_estricto: 0.981 } });
    expect(html).toContain('Versión activa: <strong>beto-r1</strong>');
    expect(html).toContain('>Activar<');
    expect(html).toContain('F1 estricto: activa 98,10 % · tesis (beto-v2) 97,96 %');
  });

  it('la tabla por tipo sale de GET /metricas y se ordena por tipo', () => {
    const filas = filasPorTipo(METRICAS_TESIS);
    expect(filas.map((f) => f.clase)).toEqual(['MODULO', 'PROGRAMA']);
    const cand = filasPorTipo({ metricas: { gold_510: { por_clase: { MODULO: { precision: 1, recall: 1, 'f1-score': 1, support: 150 } } } } });
    expect(cand[0].f1_estricto).toBe(1);
  });
});

describe('F15-7 C7.4: nada de matriz, curva ni ablación', () => {
  it('ningún estado reintroduce la matriz de confusión, la curva por época ni la ablación', () => {
    const estados = [
      render(),
      render({ estado: estadoBase({ entrenamiento: { id_tarea: 1, version: 'beto-r1', fase: 'evaluando', epoch: 3, epochs: 3, procesados: 300, total: 301, eta_s: 40, eventos: [] } }) }),
      render({ estado: null, versiones: null, metricas: null, error: 'x' }),
    ];
    for (const html of estados) {
      expect(html).not.toMatch(/Matriz de confusi/i);
      expect(html).not.toMatch(/Entrenamiento por época/i);
      expect(html).not.toMatch(/Estudio de ablaci/i);
      expect(html).not.toMatch(/<canvas/i);
    }
    for (const f of ['BetoMetricasModal.jsx', 'BetoMetricasTablas.jsx', 'BetoModeloPanel.jsx']) {
      const codigo = fs.readFileSync(path.join(SRC, 'modules/dataops/components', f), 'utf-8');
      expect(codigo, f).not.toMatch(/matriz_confusion|ablaci[oó]n_|epocas\b.*betoMetricas/i);
    }
  });
});

describe('F15-7 C7.1: sin el JSON de la tesis en el modal', () => {
  it('ni el modal ni sus tablas ni el panel importan betoMetricas.json', () => {
    for (const f of ['BetoMetricasModal.jsx', 'BetoMetricasTablas.jsx', 'BetoModeloPanel.jsx']) {
      const codigo = fs.readFileSync(path.join(SRC, 'modules/dataops/components', f), 'utf-8');
      expect(codigo, f).not.toMatch(/betoMetricas(\.json)?['"]/);
    }
    const hook = fs.readFileSync(path.join(SRC, 'modules/dataops/hooks/useBetoModelo.js'), 'utf-8');
    expect(hook).not.toMatch(/betoMetricas/);
  });

  it('el cuadro BetoAporteMedido sigue usando el JSON vía aporteSelectores.js', () => {
    const sel = fs.readFileSync(path.join(SRC, 'constants/aporteSelectores.js'), 'utf-8');
    expect(sel).toMatch(/betoMetricas/);
  });
});

describe('F15-7: sondeo', () => {
  it('3 s con tarea en curso y 60 s sin ella', () => {
    expect(intervaloSondeo({ entrenamiento: { id_tarea: 1 } })).toBe(SONDEO_CON_TAREA_MS);
    expect(intervaloSondeo({ entrenamiento: null })).toBe(SONDEO_SIN_TAREA_MS);
    expect(intervaloSondeo(null)).toBe(60000);
    expect(SONDEO_CON_TAREA_MS).toBe(3000);
  });

  it('el hook solo consulta con la ventana abierta', () => {
    const hook = fs.readFileSync(path.join(SRC, 'modules/dataops/hooks/useBetoModelo.js'), 'utf-8');
    expect(hook).toMatch(/if \(!abierto\) return undefined/);
    expect(hook).toMatch(/clearTimeout/);
  });
});
