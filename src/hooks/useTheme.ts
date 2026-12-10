import { useCallback, useEffect, useState } from 'react';
import { applyTheme, readStoredTheme, writeStoredTheme } from '../lib/theme';
import { useMediaQuery } from './useMediaQuery';

/**
 * Light or dark: the visitor's explicit choice if they have made one, otherwise their operating-system setting.
 * (The `dark` class on <html> is what Tailwind keys off, see `@custom-variant dark` in styles/theme.css.)
 */
export function useTheme() {
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  const [stored, setStored] = useState<boolean | null>(readStoredTheme);
  const isDarkMode = stored ?? systemDark;

  useEffect(() => applyTheme(isDarkMode), [isDarkMode]);

  const toggleDarkMode = useCallback(() => {
    const next = !isDarkMode;
    writeStoredTheme(next);
    setStored(next);
  }, [isDarkMode]);

  return { isDarkMode, toggleDarkMode };
}
