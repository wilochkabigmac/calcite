import type { Theme } from './types';

// Theme per PLAN.md §R: dark | light | system, persisted to app config.
// `system` follows the OS preference live via matchMedia.

const mql = window.matchMedia('(prefers-color-scheme: dark)');

export function resolvedTheme(theme: Theme): 'dark' | 'light' {
  if (theme === 'system') return mql.matches ? 'dark' : 'light';
  return theme;
}

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = resolvedTheme(theme);
}

export function watchSystemTheme(onChange: () => void): () => void {
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}
