/** Theme preference lives on this device. `null` means "follow the operating system". */
export const THEME_KEY = 'naijapages_theme_dark';

export function readStoredTheme(): boolean | null {
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    return raw === null ? null : JSON.parse(raw) === true;
  } catch {
    return null;
  }
}

export function writeStoredTheme(dark: boolean): void {
  try {
    window.localStorage.setItem(THEME_KEY, JSON.stringify(dark));
  } catch {
    /* private mode: the preference just won't persist */
  }
}

export function systemPrefersDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function applyTheme(dark: boolean): void {
  document.documentElement.classList.toggle('dark', dark);
}
