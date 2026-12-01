import { createContext, useContext, useEffect, useMemo, useState } from 'react';

const ThemeContext = createContext(null);
const CHAVE = 'techbistro-theme';

export function ThemeProvider({ children }) {
  const [tema, setTema] = useState(() => localStorage.getItem(CHAVE) || 'dark');

  useEffect(() => {
    const raiz = document.documentElement;
    raiz.classList.toggle('theme-light', tema === 'light');
    localStorage.setItem(CHAVE, tema);
  }, [tema]);

  const valor = useMemo(
    () => ({
      tema,
      alternarTema: () => setTema((atual) => (atual === 'dark' ? 'light' : 'dark')),
    }),
    [tema],
  );

  return <ThemeContext.Provider value={valor}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme deve ser usado dentro de ThemeProvider.');
  return ctx;
}
