import {
  loadPairedPosPeripherals,
  upsertPairedPosPeripheral,
  type PairedPosPeripheral,
} from './hardwareDevices.ts';
import {
  parseBleWeightMeasurementBytes,
  parseWeightScaleFrame,
} from '../shared/produce/engine.ts';
import type { ScaleWeightReading } from '../shared/produce/types.ts';

export interface ActiveScaleConnection {
  device: PairedPosPeripheral;
  disconnect: () => Promise<void>;
}

interface SerialPortStreamLike {
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
  open: (opts: { baudRate: number; dataBits?: number; stopBits?: number; parity?: string }) => Promise<void>;
  close?: () => Promise<void>;
  readable?: {
    getReader(): {
      read(): Promise<{ value?: Uint8Array; done: boolean }>;
      releaseLock(): void;
      cancel?: () => Promise<void>;
    };
  };
}

interface BluetoothGattCharacteristicLike {
  startNotifications(): Promise<unknown>;
  stopNotifications?: () => Promise<unknown>;
  addEventListener(
    event: 'characteristicvaluechanged',
    listener: (ev: { target?: { value?: DataView } }) => void
  ): void;
}

interface BluetoothGattServiceLike {
  getCharacteristic(uuid: string | number): Promise<BluetoothGattCharacteristicLike>;
}

interface BluetoothDeviceLike {
  id?: string;
  name?: string;
  gatt?: {
    connected?: boolean;
    connect(): Promise<{
      getPrimaryService(uuid: string | number): Promise<BluetoothGattServiceLike>;
      disconnect?: () => void;
    }>;
    disconnect?: () => void;
  };
}

export function listPairedScaleDevices(uid: string): PairedPosPeripheral[] {
  return loadPairedPosPeripherals(uid).filter((d) => d.kind === 'scale_display');
}

export async function connectSerialWeighingScale(opts: {
  uid: string;
  baudRate?: number;
  onReading: (reading: ScaleWeightReading) => void;
  onError?: (message: string) => void;
}): Promise<ActiveScaleConnection> {
  const serial = (
    navigator as unknown as {
      serial?: { requestPort(): Promise<SerialPortStreamLike> };
    }
  ).serial;

  if (!serial || typeof serial.requestPort !== 'function') {
    throw new Error(
      'WebSerial is unavailable here. Use Chrome/Edge Desktop or Maze Windows Desktop for RS-232/USB-Serial scales.'
    );
  }

  const port = await serial.requestPort();
  await port.open({ baudRate: opts.baudRate || 9600, dataBits: 8, stopBits: 1, parity: 'none' });
  const info = port.getInfo?.() || {};

  const record: PairedPosPeripheral = {
    id: `serial_scale_${info.usbVendorId ?? 'port'}_${info.usbProductId ?? Date.now()}`,
    name: 'Serial Weighing Scale',
    kind: 'scale_display',
    transport: 'serial',
    vendorId: info.usbVendorId,
    productId: info.usbProductId,
    lastConnectedAt: new Date().toISOString(),
  };
  upsertPairedPosPeripheral(opts.uid, record);

  let closed = false;
  const reader = port.readable?.getReader();

  if (reader) {
    const decoder = new TextDecoder();
    let buffer = '';
    void (async () => {
      try {
        while (!closed) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/[\r\n]+/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const parsed = parseWeightScaleFrame(line);
            if (parsed) opts.onReading(parsed);
          }
        }
      } catch (err) {
        if (!closed && opts.onError) {
          opts.onError(err instanceof Error ? err.message : 'Serial scale stream interrupted.');
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore release errors
        }
      }
    })();
  }

  return {
    device: record,
    disconnect: async () => {
      closed = true;
      try {
        await reader?.cancel?.();
      } catch {
        // ignore cancel errors
      }
      try {
        await port.close?.();
      } catch {
        // ignore close errors
      }
    },
  };
}

const BLE_WEIGHT_SCALE_SERVICE = 0x181d;
const BLE_WEIGHT_MEASUREMENT_CHAR = 0x2a9d;
const BLE_SERIAL_SERVICE_FFE0 = '0000ffe0-0000-1000-8000-00805f9b34fb';
const BLE_SERIAL_CHAR_FFE1 = '0000ffe1-0000-1000-8000-00805f9b34fb';
const BLE_NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const BLE_NUS_TX_CHAR = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

export async function connectBluetoothWeighingScale(opts: {
  uid: string;
  onReading: (reading: ScaleWeightReading) => void;
  onError?: (message: string) => void;
}): Promise<ActiveScaleConnection> {
  const bt = (
    navigator as unknown as {
      bluetooth?: {
        requestDevice(cfg: {
          acceptAllDevices?: boolean;
          optionalServices?: Array<string | number>;
        }): Promise<BluetoothDeviceLike>;
      };
    }
  ).bluetooth;

  if (!bt || typeof bt.requestDevice !== 'function') {
    throw new Error(
      'Web Bluetooth is unavailable here. Use Chrome/Edge on Android or Windows to stream BLE weighing scales.'
    );
  }

  const device = await bt.requestDevice({
    acceptAllDevices: true,
    optionalServices: [
      BLE_WEIGHT_SCALE_SERVICE,
      BLE_SERIAL_SERVICE_FFE0,
      BLE_NUS_SERVICE,
      'generic_access',
    ],
  });

  const record: PairedPosPeripheral = {
    id: `bt_scale_${device.id || Date.now()}`,
    name: device.name || 'Bluetooth Weighing Scale',
    kind: 'scale_display',
    transport: 'bluetooth',
    lastConnectedAt: new Date().toISOString(),
  };
  upsertPairedPosPeripheral(opts.uid, record);

  const server = await device.gatt?.connect();
  let activeChar: BluetoothGattCharacteristicLike | null = null;

  if (server) {
    // Try standard GATT Weight Scale Service (0x181D / 0x2A9D) first, then BLE UART (FFE0 / NUS)
    try {
      const svc = await server.getPrimaryService(BLE_WEIGHT_SCALE_SERVICE);
      const ch = await svc.getCharacteristic(BLE_WEIGHT_MEASUREMENT_CHAR);
      activeChar = ch;
      ch.addEventListener('characteristicvaluechanged', (ev) => {
        const view = ev.target?.value;
        if (!view) return;
        const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        const parsed = parseBleWeightMeasurementBytes(bytes);
        if (parsed) opts.onReading(parsed);
      });
      await ch.startNotifications();
    } catch {
      const decoder = new TextDecoder();
      let buffer = '';
      const attachAsciiNotifications = async (svcUuid: string, charUuid: string) => {
        const svc = await server.getPrimaryService(svcUuid);
        const ch = await svc.getCharacteristic(charUuid);
        activeChar = ch;
        ch.addEventListener('characteristicvaluechanged', (ev) => {
          const view = ev.target?.value;
          if (!view) return;
          const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
          buffer += decoder.decode(bytes, { stream: true });
          const lines = buffer.split(/[\r\n]+/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const parsed = parseWeightScaleFrame(line);
            if (parsed) opts.onReading(parsed);
          }
        });
        await ch.startNotifications();
      };

      try {
        await attachAsciiNotifications(BLE_SERIAL_SERVICE_FFE0, BLE_SERIAL_CHAR_FFE1);
      } catch {
        try {
          await attachAsciiNotifications(BLE_NUS_SERVICE, BLE_NUS_TX_CHAR);
        } catch {
          opts.onError?.(
            'Bluetooth device paired, but no standard Weight Scale (0x181D) or BLE UART stream was exposed.'
          );
        }
      }
    }
  }

  return {
    device: record,
    disconnect: async () => {
      try {
        await activeChar?.stopNotifications?.();
      } catch {
        // ignore stop error
      }
      try {
        device.gatt?.disconnect?.();
      } catch {
        // ignore disconnect error
      }
    },
  };
}
