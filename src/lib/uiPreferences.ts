import { useEffect, useState } from 'react';

export type MazeThemePreference = 'light' | 'dark' | 'system';
export type MazeLanguagePreference = 'en' | 'sw';

export interface MazeUiPreferences {
  theme: MazeThemePreference;
  language: MazeLanguagePreference;
}

const STORAGE_KEY = 'maze_ui_preferences_v1';
const DEFAULT_PREFERENCES: MazeUiPreferences = { theme: 'light', language: 'en' };
const listeners = new Set<() => void>();
let cachedPreferences: MazeUiPreferences | null = null;
let mediaQuery: MediaQueryList | null = null;
let mediaQueryListener: ((event: MediaQueryListEvent) => void) | null = null;
let storageListenerAttached = false;

function isTheme(value: unknown): value is MazeThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

function isLanguage(value: unknown): value is MazeLanguagePreference {
  return value === 'en' || value === 'sw';
}

function getSystemThemeQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  try {
    return window.matchMedia('(prefers-color-scheme: dark)');
  } catch {
    return null;
  }
}

function ensureSystemThemeListener(): void {
  if (mediaQuery && mediaQueryListener) return;
  mediaQuery = getSystemThemeQuery();
  if (!mediaQuery) return;
  mediaQueryListener = () => {
    if (readMazeUiPreferences().theme === 'system') {
      applyPreferences(readMazeUiPreferences());
    }
  };
  if (typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', mediaQueryListener);
  } else {
    mediaQuery.addListener?.(mediaQueryListener);
  }
}

export function readMazeUiPreferences(): MazeUiPreferences {
  if (cachedPreferences) return cachedPreferences;
  if (typeof window === 'undefined') return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const value = parsed as Record<string, unknown>;
        cachedPreferences = {
          theme: isTheme(value.theme) ? value.theme : DEFAULT_PREFERENCES.theme,
          language: isLanguage(value.language) ? value.language : DEFAULT_PREFERENCES.language,
        };
        return cachedPreferences;
      }
    }
  } catch {
    // Storage can be unavailable in private browsing or restricted webviews.
  }
  cachedPreferences = DEFAULT_PREFERENCES;
  return cachedPreferences;
}

function applyPreferences(preferences: MazeUiPreferences): void {
  if (typeof document === 'undefined') return;
  const resolvedTheme =
    preferences.theme === 'system'
      ? (mediaQuery?.matches ? 'dark' : 'light')
      : preferences.theme;
  document.documentElement.dataset.mazeTheme = resolvedTheme;
  document.documentElement.dataset.theme = resolvedTheme;
  document.documentElement.lang = preferences.language;
  document.documentElement.style.colorScheme = resolvedTheme;
}

function notify(): void {
  listeners.forEach((listener) => listener());
}

function handleStorageChange(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  cachedPreferences = null;
  const preferences = readMazeUiPreferences();
  applyPreferences(preferences);
  notify();
}

function attachStorageListener(): void {
  if (storageListenerAttached || typeof window === 'undefined') return;
  try {
    window.addEventListener('storage', handleStorageChange);
    storageListenerAttached = true;
  } catch {
    // Cross-tab sync is optional when the host blocks event registration.
  }
}

export function initializeMazeUiPreferences(): void {
  if (typeof window === 'undefined') return;
  ensureSystemThemeListener();
  attachStorageListener();
  applyPreferences(readMazeUiPreferences());
}

export function saveMazeUiPreferences(
  update: Partial<MazeUiPreferences>
): MazeUiPreferences {
  const next = { ...readMazeUiPreferences(), ...update };
  cachedPreferences = next;
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Preferences still apply for this session when storage is unavailable.
  }
  applyPreferences(next);
  notify();
  return next;
}

export function subscribeMazeUiPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMazeUiPreferences(): [
  MazeUiPreferences,
  (update: Partial<MazeUiPreferences>) => void,
] {
  const [preferences, setPreferences] = useState(readMazeUiPreferences);

  useEffect(() => {
    const refresh = () => setPreferences(readMazeUiPreferences());
    const unsubscribe = subscribeMazeUiPreferences(refresh);
    if (typeof window !== 'undefined') {
      ensureSystemThemeListener();
      attachStorageListener();
      applyPreferences(readMazeUiPreferences());
    }
    return unsubscribe;
  }, []);

  return [preferences, saveMazeUiPreferences];
}
