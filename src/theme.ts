// Light / dark / follow the device. Saved in this browser only; applied before the first render.
export type ThemeMode = 'system' | 'light' | 'dark';
const KEY = 'folio-theme';

export function savedTheme(): ThemeMode {
  try { const value = localStorage.getItem(KEY); return value === 'light' || value === 'dark' ? value : 'system'; } catch { return 'system'; }
}

export function applyTheme(mode: ThemeMode) {
  if (mode === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
  try { if (mode === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, mode); } catch { /* private mode: still applies for this visit */ }
}
