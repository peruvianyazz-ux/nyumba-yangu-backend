import { detectBrowserKenyanLocation } from '../shared/kenyaLocations.ts';

export type AppPermissionKey = 'camera' | 'location' | 'notifications' | 'bluetooth' | 'usb' | 'serial';
export type AppPermissionStatus = 'granted' | 'prompt' | 'denied' | 'unsupported';

export interface AppPermissionsSnapshot {
  camera: AppPermissionStatus;
  location: AppPermissionStatus;
  notifications: AppPermissionStatus;
  bluetooth: AppPermissionStatus;
  usb: AppPermissionStatus;
  serial: AppPermissionStatus;
}

async function queryBrowserPermission(name: string): Promise<AppPermissionStatus | null> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) return null;
  try {
    const status = await navigator.permissions.query({ name: name as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'prompt';
  } catch {
    return null;
  }
}

export async function inspectAppPermissions(): Promise<AppPermissionsSnapshot> {
  const hasMedia = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
  const hasGeo = typeof navigator !== 'undefined' && Boolean(navigator.geolocation);
  const hasNotif = typeof window !== 'undefined' && 'Notification' in window;
  const hasBt = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  const hasUsb = typeof navigator !== 'undefined' && 'usb' in navigator;
  const hasSerial = typeof navigator !== 'undefined' && 'serial' in navigator;

  const [camPerm, geoPerm, notifPerm] = await Promise.all([
    hasMedia ? queryBrowserPermission('camera') : Promise.resolve<AppPermissionStatus>('unsupported'),
    hasGeo ? queryBrowserPermission('geolocation') : Promise.resolve<AppPermissionStatus>('unsupported'),
    hasNotif ? queryBrowserPermission('notifications') : Promise.resolve<AppPermissionStatus>('unsupported'),
  ]);

  let notificationsStatus: AppPermissionStatus = notifPerm || (hasNotif ? 'prompt' : 'unsupported');
  if (hasNotif && typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') notificationsStatus = 'granted';
    else if (Notification.permission === 'denied') notificationsStatus = 'denied';
    else notificationsStatus = 'prompt';
  }

  return {
    camera: hasMedia ? camPerm || 'prompt' : 'unsupported',
    location: hasGeo ? geoPerm || 'prompt' : 'unsupported',
    notifications: notificationsStatus,
    bluetooth: hasBt ? 'prompt' : 'unsupported',
    usb: hasUsb ? 'prompt' : 'unsupported',
    serial: hasSerial ? 'prompt' : 'unsupported',
  };
}

export async function requestCameraPermissionExplicit(): Promise<{
  ok: boolean;
  status: AppPermissionStatus;
  message: string;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      status: 'unsupported',
      message: 'Camera access requires Chrome, Edge, Safari, or the Maze® Android app over HTTPS.',
    };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    for (const t of stream.getTracks()) {
      try {
        t.stop();
      } catch {
        // ignore
      }
    }
    return { ok: true, status: 'granted', message: 'Camera permission granted for Barcode Scanner.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    const denied = /denied|notallowed|permission/i.test(msg);
    return {
      ok: false,
      status: denied ? 'denied' : 'prompt',
      message: denied
        ? 'Camera access blocked. Allow Camera in browser/app site settings and tap Allow again.'
        : msg || 'Could not initialize camera.',
    };
  }
}

export async function requestLocationPermissionExplicit(): Promise<{
  ok: boolean;
  status: AppPermissionStatus;
  county?: string;
  town?: string;
  message: string;
}> {
  try {
    const loc = await detectBrowserKenyanLocation();
    return {
      ok: true,
      status: 'granted',
      county: loc.county,
      town: loc.town,
      message: `Location granted · Matched ${loc.town}, ${loc.county}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Location permission denied.';
    return {
      ok: false,
      status: /denied|blocked/i.test(msg) ? 'denied' : 'prompt',
      message: msg,
    };
  }
}

export async function requestNotificationsPermissionExplicit(): Promise<{
  ok: boolean;
  status: AppPermissionStatus;
  message: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      status: 'unsupported',
      message: 'System notifications are not supported in this browser.',
    };
  }
  try {
    const res = await Notification.requestPermission();
    if (res === 'granted') {
      return {
        ok: true,
        status: 'granted',
        message: 'Notifications enabled for low-stock alerts and order updates.',
      };
    }
    return {
      ok: false,
      status: res === 'denied' ? 'denied' : 'prompt',
      message:
        res === 'denied'
          ? 'Notifications are blocked in browser/app settings.'
          : 'Notification prompt dismissed.',
    };
  } catch (err) {
    return {
      ok: false,
      status: 'denied',
      message: err instanceof Error ? err.message : 'Notification permission request failed.',
    };
  }
}
