// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../../../../api/glosarioApi', () => ({ default: { obtener: vi.fn() } }));
import glosarioApi from '../../../../api/glosarioApi';
import GlosarioContextual, { TerminoGlosario } from '../GlosarioContextual.jsx';
import { filtrar, indexar, combinarTerminos } from '../glosarioUtils.js';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const envolver = (ui) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};
const locales = [
  { termino: 'Matrícula', definicion: 'Inscripción de un estudiante', formula: 'n inscritos' },
  { termino: 'Deserción', definicion: 'Abandono', categoria: 'Clientes' },
];

describe('A4 glosario', () => {
  it('A4.1 filtra 100 términos en < 50 ms e ignora acentos y mayúsculas', () => {
    const t = Array.from({ length: 100 }, (_, i) => ({ termino: `Término ${i}`, definicion: `Definición número ${i}`, formula: 'a ÷ b' }));
    t.push({ termino: 'Matrícula', definicion: 'x' });
    const idx = indexar(combinarTerminos(t));
    const t0 = performance.now();
    const r = filtrar(idx, 'MATRICULA');
    const dt = performance.now() - t0;
    expect(dt).toBeLessThan(50);
    expect(r.map((x) => x.termino)).toEqual(['Matrícula']);
    expect(filtrar(idx, 'definicion numero 7').length).toBeGreaterThan(0);
  });

  it('botón accesible, Esc cierra y devuelve el foco', async () => {
    envolver(<GlosarioContextual titulo="Ingresos" terminos={locales} />);
    const btn = screen.getByRole('button', { name: 'Glosario de Ingresos' });
    btn.focus();
    fireEvent.click(btn);
    const dlg = screen.getByRole('dialog');
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it('Tab no sale del diálogo', () => {
    envolver(<GlosarioContextual titulo="X" terminos={locales} />);
    fireEvent.click(screen.getByRole('button', { name: 'Glosario de X' }));
    const dlg = screen.getByRole('dialog');
    const foc = [...dlg.querySelectorAll('button,input')];
    const last = foc[foc.length - 1];
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(dlg.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(foc[0]);
    foc[0].focus();
    fireEvent.keyDown(foc[0], { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('combina local + backend sin duplicar y oculta KPI- salvo mostrarIdentificador', async () => {
    glosarioApi.obtener.mockResolvedValue({
      seccion: 'kpis', titulo: 'KPI', terminos: [],
      kpis: [
        { codigo: 'KPI-01', termino: 'matricula', definicion: 'dup', perspectiva: 'FINANCIERA' },
        { codigo: 'KPI-02', termino: 'Ticket promedio', definicion: 'Pago medio', formula: 'Σ ÷ n', fuente: 'Cobranzas', como_leerlo: 'Sube si cobra más', perspectiva: 'FINANCIERA' },
      ],
    });
    const { unmount } = envolver(<GlosarioContextual seccion="kpis" titulo="KPI" terminos={locales} />);
    fireEvent.click(screen.getByRole('button', { name: 'Glosario de KPI' }));
    await screen.findByText('Ticket promedio');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Matrícula', 'Deserción', 'Ticket promedio']);
    expect(document.body.textContent).not.toMatch(/KPI-/);
    expect(screen.getByText('Cómo leerlo')).toBeTruthy();
    unmount();
    envolver(<GlosarioContextual seccion="kpis" titulo="KPI" mostrarIdentificador />);
    fireEvent.click(screen.getByRole('button', { name: 'Glosario de KPI' }));
    await screen.findByText('KPI-02');
  });

  it('muestra error claro si el backend falla y conserva locales', async () => {
    glosarioApi.obtener.mockRejectedValue(new Error('x'));
    envolver(<GlosarioContextual seccion="s" titulo="S" terminos={locales} />);
    fireEvent.click(screen.getByRole('button', { name: 'Glosario de S' }));
    await screen.findByRole('alert');
    expect(screen.getByText('Matrícula')).toBeTruthy();
  });

  it('TerminoGlosario abre enfocado en el término', () => {
    envolver(<p><TerminoGlosario termino="Deserción" terminos={locales}>abandono</TerminoGlosario></p>);
    fireEvent.click(screen.getByRole('button', { name: 'abandono' }));
    expect(document.querySelector('[aria-current="true"] h3').textContent).toBe('Deserción');
  });

  it('sin colores hex/rgb en la carpeta', () => {
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    for (const f of fs.readdirSync(dir).filter((x) => /\.(css|jsx?|)$/.test(x) && fs.statSync(path.join(dir, x)).isFile())) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    }
  });
});
