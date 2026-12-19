import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

export const THEME_STORAGE_KEY = 'bdv-theme';
export const THEME_MODES = ['light', 'dark', 'system'];

function readStoredMode() {
  try {
    const saved = window.localStorage?.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      return saved;
    }
  } catch {
    // Storage access unavailable
  }
  return 'system';
}

function getSystemTheme() {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
  } catch {
    // matchMedia unavailable
  }
  return 'light';
}

function resolveTheme(mode) {
  return mode === 'system' ? getSystemTheme() : mode;
}

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const [mode, setModeState] = useState(readStoredMode);
  const [resolvedTheme, setResolvedTheme] = useState(() => resolveTheme(readStoredMode()));
  const transitionTimerRef = useRef(null);
  const isFirstRenderRef = useRef(true);

  const applyThemeAttribute = useCallback((nextResolved, animate) => {
    const root = document.documentElement;
    if (animate) {
      if (transitionTimerRef.current) {
        clearTimeout(transitionTimerRef.current);
      }
      root.setAttribute('data-theme-transition', 'true');
      transitionTimerRef.current = setTimeout(() => {
        root.removeAttribute('data-theme-transition');
      }, 180);
    }
    root.setAttribute('data-theme', nextResolved);
  }, []);

  useEffect(() => {
    const nextResolved = resolveTheme(mode);
    setResolvedTheme(nextResolved);
    applyThemeAttribute(nextResolved, !isFirstRenderRef.current);
    isFirstRenderRef.current = false;
  }, [mode, applyThemeAttribute]);

  useEffect(() => {
    if (mode !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event) => {
      const nextResolved = event.matches ? 'dark' : 'light';
      setResolvedTheme(nextResolved);
      applyThemeAttribute(nextResolved, true);
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [mode, applyThemeAttribute]);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) {
        clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  const setMode = useCallback((nextMode) => {
    if (!THEME_MODES.includes(nextMode)) return;
    try {
      window.localStorage?.setItem(THEME_STORAGE_KEY, nextMode);
    } catch {
      // Storage access unavailable
    }
    setModeState(nextMode);
  }, []);

  return (
    <ThemeContext.Provider value={{ mode, resolvedTheme, setMode }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
