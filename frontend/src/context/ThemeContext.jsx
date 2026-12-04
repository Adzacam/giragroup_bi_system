import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import '../v2/styles/v2-tema.css';

// V1.1-A8: misma clave y mismo atributo que antes; el script inline de index.html replica esta lógica.
const STORAGE_KEY = 'gira_theme';
const TRANSITION_CLASS = 'gira-theme-transition';
const TRANSITION_MS = 300;
const DARK_QUERY = '(prefers-color-scheme: dark)';

const ThemeContext = createContext({
  theme: 'light',
  isDark: false,
  toggleTheme: () => {},
  setTheme: () => {},
  canvasEnabled: false,
  toggleCanvas: () => {},
});

function leerPreferenciaGuardada() {
  try {
    const valor = localStorage.getItem(STORAGE_KEY);
    return valor === 'light' || valor === 'dark' ? valor : null;
  } catch {
    return null;
  }
}

function guardarPreferencia(tema) {
  try {
    localStorage.setItem(STORAGE_KEY, tema);
  } catch {
    /* almacenamiento no disponible: el tema sigue aplicándose en la sesión */
  }
}

function obtenerMediaQuery() {
  try {
    return typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(DARK_QUERY) : null;
  } catch {
    return null;
  }
}

function temaDelSistema() {
  const mql = obtenerMediaQuery();
  return mql && mql.matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }) {
  // null = el usuario no ha elegido; entonces manda el sistema.
  const [preferencia, setPreferencia] = useState(() => leerPreferenciaGuardada());
  const [sistema, setSistema] = useState(() => temaDelSistema());
  const theme = preferencia ?? sistema;

  const [canvasEnabled, setCanvasEnabled] = useState(() => {
    const stored = localStorage.getItem('gira_canvas_enabled');
    return stored !== null ? stored === 'true' : false;
  });

  const timerRef = useRef(null);

  // Sigue al sistema solo mientras no haya preferencia guardada.
  useEffect(() => {
    const mql = obtenerMediaQuery();
    if (!mql || preferencia !== null) return undefined;
    const onChange = (evento) => setSistema(evento.matches ? 'dark' : 'light');
    if (mql.addEventListener) {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, [preferencia]);

  useEffect(() => {
    const raiz = document.documentElement;
    raiz.setAttribute('data-theme', theme);
    raiz.style.colorScheme = theme;
  }, [theme]);

  // Limpieza de la clase de transición al desmontar.
  useEffect(() => () => {
    clearTimeout(timerRef.current);
    document.documentElement.classList.remove(TRANSITION_CLASS);
  }, []);

  // La clase solo existe durante el cambio manual; la carga inicial nunca anima.
  const iniciarTransicion = useCallback(() => {
    const raiz = document.documentElement;
    raiz.classList.add(TRANSITION_CLASS);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      raiz.classList.remove(TRANSITION_CLASS);
      timerRef.current = null;
    }, TRANSITION_MS);
  }, []);

  const setTheme = useCallback((newTheme) => {
    if (newTheme !== 'light' && newTheme !== 'dark') return;
    iniciarTransicion();
    guardarPreferencia(newTheme);
    setPreferencia(newTheme);
  }, [iniciarTransicion]);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'light' ? 'dark' : 'light');
  }, [setTheme, theme]);

  const toggleCanvas = useCallback(() => {
    setCanvasEnabled((prev) => {
      const next = !prev;
      localStorage.setItem('gira_canvas_enabled', String(next));
      return next;
    });
  }, []);

  const value = useMemo(() => ({
    theme,
    isDark: theme === 'dark',
    toggleTheme,
    setTheme,
    canvasEnabled,
    toggleCanvas,
  }), [theme, toggleTheme, setTheme, canvasEnabled, toggleCanvas]);

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);

export default ThemeContext;
