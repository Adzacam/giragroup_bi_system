/**
 * Forma gramatical según cantidad (español).
 * plural(1, 'archivo', 'archivos') -> 'archivo'
 * plural(0, 'archivo', 'archivos') -> 'archivos'
 * Uso típico: `${n} ${plural(n, 'archivo', 'archivos')}`.
 * Un valor no numérico cuenta como 0.
 */
export function plural(n, singular, pluralForm) {
  const cantidad = Number(n);
  return cantidad === 1 ? singular : pluralForm;
}

export default plural;
