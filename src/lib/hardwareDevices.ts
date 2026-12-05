export type PosPeripheralKind = 'barcode_scanner' | 'thermal_printer' | 'scale_display';
export type PosPeripheralTransport = 'bluetooth' | 'usb' | 'serial' | 'hid_wedge';

export interface PairedPosPeripheral {
  id: string;
  name: string;
  kind: PosPeripheralKind;
  transport: PosPeripheralTransport;
  vendorId?: number;
  productId?: number;
  lastConnectedAt: string;
}

const HARDWARE_STORAGE_PREFIX = 'maze_pos_hardware_v1:';

interface NavigatorBluetoothLike {
  requestDevice(opts: {
    acceptAllDevices?: boolean;
    optionalServices?: string[];
  }): Promise<{
    id?: string;
    name?: string;
    gatt?: { connect(): Promise<unknown> };
  }>;
}

interface NavigatorSerialLike {
  requestPort(): Promise<{
    getInfo?: () => { usbVendorId?: number; usbProductId?: number };
    open?: (opts: { baudRate: number }) => Promise<void>;
    close?: () => Promise<void>;
  }>;
}

interface NavigatorUsbLike {
  requestDevice(opts: { filters: unknown[] }): Promise<{
    productName?: string;
    manufacturerName?: string;
    serialNumber?: string;
    vendorId?: number;
    productId?: number;
  }>;
}

export function loadPairedPosPeripherals(uid: string): PairedPosPeripheral[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HARDWARE_STORAGE_PREFIX + uid);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PairedPosPeripheral[]) : [];
  } catch {
    return [];
  }
}

export function savePairedPosPeripherals(uid: string, items: PairedPosPeripheral[]): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HARDWARE_STORAGE_PREFIX + uid, JSON.stringify(items.slice(0, 20)));
  } catch {
    // ignore storage quota errors
  }
}

export function upsertPairedPosPeripheral(
  uid: string,
  next: PairedPosPeripheral
): PairedPosPeripheral[] {
  const existing = loadPairedPosPeripherals(uid);
  const filtered = existing.filter((d) => d.id !== next.id);
  const updated = [next, ...filtered];
  savePairedPosPeripherals(uid, updated);
  return updated;
}

export function removePairedPosPeripheral(uid: string, id: string): PairedPosPeripheral[] {
  const updated = loadPairedPosPeripherals(uid).filter((d) => d.id !== id);
  savePairedPosPeripherals(uid, updated);
  return updated;
}

export async function connectBluetoothPosDevice(
  uid: string,
  kind: PosPeripheralKind
): Promise<PairedPosPeripheral> {
  const bt = (navigator as unknown as { bluetooth?: NavigatorBluetoothLike }).bluetooth;
  if (!bt || typeof bt.requestDevice !== 'function') {
    throw new Error(
      'Web Bluetooth is unavailable here. Use Chrome/Edge on Android or Windows, or pair a Bluetooth HID scanner via OS Bluetooth Settings (works automatically in POS!).'
    );
  }
  const device = await bt.requestDevice({
    acceptAllDevices: true,
    optionalServices: [
      '000018f0-0000-1000-8000-00805f9b34fb', // Common BLE thermal printer GATT
      '0000ffe0-0000-1000-8000-00805f9b34fb', // Common BLE serial barcode scanner
      'generic_access',
      'battery_service',
    ],
  });
  if (device.gatt?.connect) {
    try {
      await device.gatt.connect();
    } catch {
      // Allow saving device metadata even if OS manages HID/Classic bonding
    }
  }
  const record: PairedPosPeripheral = {
    id: `bt_${device.id || Date.now()}`,
    name:
      device.name ||
      (kind === 'thermal_printer'
        ? 'Bluetooth Thermal Printer'
        : kind === 'barcode_scanner'
          ? 'Bluetooth Barcode Scanner'
          : 'Bluetooth POS Peripheral'),
    kind,
    transport: 'bluetooth',
    lastConnectedAt: new Date().toISOString(),
  };
  upsertPairedPosPeripheral(uid, record);
  return record;
}

export async function connectUsbPosDevice(
  uid: string,
  kind: PosPeripheralKind
): Promise<PairedPosPeripheral> {
  const usb = (navigator as unknown as { usb?: NavigatorUsbLike }).usb;
  if (!usb || typeof usb.requestDevice !== 'function') {
    throw new Error(
      'WebUSB is unavailable in this browser. Plug-and-play USB HID barcode scanners still work immediately when you scan into POS!'
    );
  }
  const device = await usb.requestDevice({ filters: [] });
  const label = [device.manufacturerName, device.productName].filter(Boolean).join(' ').trim();
  const record: PairedPosPeripheral = {
    id: `usb_${device.vendorId ?? 0}_${device.productId ?? 0}_${device.serialNumber || Date.now()}`,
    name:
      label ||
      (kind === 'thermal_printer'
        ? 'USB Thermal Receipt Printer'
        : kind === 'barcode_scanner'
          ? 'USB Barcode Scanner'
          : 'USB POS Peripheral'),
    kind,
    transport: 'usb',
    vendorId: device.vendorId,
    productId: device.productId,
    lastConnectedAt: new Date().toISOString(),
  };
  upsertPairedPosPeripheral(uid, record);
  return record;
}

export async function connectSerialPosDevice(
  uid: string,
  kind: PosPeripheralKind
): Promise<PairedPosPeripheral> {
  const serial = (navigator as unknown as { serial?: NavigatorSerialLike }).serial;
  if (!serial || typeof serial.requestPort !== 'function') {
    throw new Error(
      'WebSerial is unavailable here. Use Chrome or Edge Desktop (or Maze® Windows Desktop) for COM/Serial printers and scales.'
    );
  }
  const port = await serial.requestPort();
  const info = port.getInfo?.() || {};
  const record: PairedPosPeripheral = {
    id: `serial_${info.usbVendorId ?? 'port'}_${info.usbProductId ?? Date.now()}`,
    name:
      kind === 'thermal_printer'
        ? 'Serial ESC/POS Printer'
        : kind === 'scale_display'
          ? 'Serial Weighing Scale / Pole Display'
          : 'Serial Barcode Scanner',
    kind,
    transport: 'serial',
    vendorId: info.usbVendorId,
    productId: info.usbProductId,
    lastConnectedAt: new Date().toISOString(),
  };
  upsertPairedPosPeripheral(uid, record);
  return record;
}
