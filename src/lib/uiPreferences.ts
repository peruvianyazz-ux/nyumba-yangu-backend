export type UiThemePreference = 'light' | 'dark';

const THEME_STORAGE_KEY = 'maze.ui.theme';

export function getUiThemePreference(): UiThemePreference {
  if (typeof window === 'undefined') return 'light';
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyUiThemePreference(theme: UiThemePreference): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.mazeTheme = theme;
}

export function setUiThemePreference(theme: UiThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Keep the selected theme for this session even when storage is unavailable.
  }
  applyUiThemePreference(theme);
}
