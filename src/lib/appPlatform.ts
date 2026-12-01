import type { AppPlatform } from '../shared/types.ts';

export function getAppPlatform(): AppPlatform {
  if (typeof window === 'undefined') return 'web';

  try {
    const search = new URLSearchParams(window.location.search);
    const qPlatform = (search.get('platform') || '').toLowerCase();
    const isTwaParam = search.get('twa') === '1' || qPlatform === 'play' || qPlatform === 'android_twa';
    if (isTwaParam) return 'android_twa';
    if (qPlatform === 'windows' || qPlatform === 'desktop') return 'windows';

    // Trusted Web Activity (Play Store Android shell) sets document.referrer = android-app://...
    if (typeof document !== 'undefined' && /^android-app:\/\//i.test(document.referrer || '')) {
      return 'android_twa';
    }

    // Native Capacitor Android shell
    const cap = (window as unknown as {
      Capacitor?: { getPlatform?: () => string; isNativePlatform?: () => boolean };
    }).Capacitor;
    if (cap?.getPlatform?.() === 'android' || cap?.isNativePlatform?.()) {
      return 'android_twa';
    }

    // Electron / Windows desktop build
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (
      /Electron/i.test(ua) ||
      Boolean((window as unknown as { mazeDesktop?: unknown; electronAPI?: unknown }).mazeDesktop) ||
      Boolean((window as unknown as { electronAPI?: unknown }).electronAPI)
    ) {
      return 'windows';
    }
  } catch {
    // fallback safely to web
  }

  return 'web';
}
