import { MazeSelect } from './MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Bluetooth,
  Camera,
  CheckCircle2,
  MapPin,
  Printer,
  RefreshCw,
  ScanBarcode,
  ShieldCheck,
  Trash2,
  Usb,
  X,
} from 'lucide-react';
import {
  inspectAppPermissions,
  requestCameraPermissionExplicit,
  requestLocationPermissionExplicit,
  requestNotificationsPermissionExplicit,
  type AppPermissionsSnapshot,
  type AppPermissionStatus,
} from '../lib/permissions.ts';
import {
  connectBluetoothPosDevice,
  connectSerialPosDevice,
  connectUsbPosDevice,
  loadPairedPosPeripherals,
  removePairedPosPeripheral,
  type PairedPosPeripheral,
  type PosPeripheralKind,
} from '../lib/hardwareDevices.ts';

interface PermissionsHardwareModalProps {
  open: boolean;
  uid: string;
  accent?: 'blue' | 'green';
  mode?: 'consumer' | 'business';
  onClose: () => void;
  onLocationDetected?: (loc: { county: string; town: string }) => void;
}

const STATUS_BADGE: Record<AppPermissionStatus, { label: string; cls: string }> = {
  granted: { label: 'Allowed', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  prompt: { label: 'Ask on Use', cls: 'bg-sky-100 text-sky-800 border-sky-200' },
  denied: { label: 'Blocked', cls: 'bg-rose-100 text-rose-800 border-rose-200' },
  unsupported: { label: 'Use Browser / HID', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export const PermissionsHardwareModal: React.FC<PermissionsHardwareModalProps> = ({
  open,
  uid,
  accent = 'green',
  mode = 'business',
  onClose,
  onLocationDetected,
}) => {
  const [perms, setPerms] = useState<AppPermissionsSnapshot | null>(null);
  const [paired, setPaired] = useState<PairedPosPeripheral[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [selectedKind, setSelectedKind] = useState<PosPeripheralKind>('barcode_scanner');

  const refreshState = useCallback(async () => {
    const snap = await inspectAppPermissions();
    setPerms(snap);
    if (uid) setPaired(loadPairedPosPeripherals(uid));
  }, [uid]);

  useEffect(() => {
    if (open) {
      setFeedback(null);
      void refreshState();
    }
  }, [open, refreshState]);

  if (!open) return null;

  const isGreen = accent === 'green';
  const primaryBtnCls = isGreen
    ? 'bg-[#2EAB48] hover:bg-[#248F3B] text-white'
    : 'bg-[#1F5FCF] hover:bg-[#194EB0] text-white';

  const handleRequestCamera = async () => {
    setBusyKey('camera');
    setFeedback(null);
    const res = await requestCameraPermissionExplicit();
    setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    await refreshState();
    setBusyKey(null);
  };

  const handleRequestLocation = async () => {
    setBusyKey('location');
    setFeedback(null);
    const res = await requestLocationPermissionExplicit();
    setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    if (res.ok && res.county && res.town && onLocationDetected) {
      onLocationDetected({ county: res.county, town: res.town });
    }
    await refreshState();
    setBusyKey(null);
  };

  const handleRequestNotifications = async () => {
    setBusyKey('notifications');
    setFeedback(null);
    const res = await requestNotificationsPermissionExplicit();
    setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    await refreshState();
    setBusyKey(null);
  };

  const handlePairDevice = async (transport: 'bluetooth' | 'usb' | 'serial') => {
    setBusyKey(transport);
    setFeedback(null);
    try {
      const device =
        transport === 'bluetooth'
          ? await connectBluetoothPosDevice(uid || 'guest', selectedKind)
          : transport === 'usb'
            ? await connectUsbPosDevice(uid || 'guest', selectedKind)
            : await connectSerialPosDevice(uid || 'guest', selectedKind);
      setPaired(loadPairedPosPeripherals(uid || 'guest'));
      setFeedback({
        type: 'ok',
        text: `Connected "${device.name}" (${device.transport.toUpperCase()}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Device pairing cancelled or unsupported.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full flex flex-col bg-[#F8F8F8] dark:bg-black"
      role="dialog"
      aria-modal="true"
      aria-label="App Permissions and POS Hardware Devices"
    >
      <div className="bg-white dark:bg-[#0A0A0A] w-full max-w-3xl mx-auto flex-1 flex flex-col overflow-hidden border-x border-slate-200 dark:border-neutral-800">
        <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0 ${
                isGreen ? 'bg-[#2EAB48]' : 'bg-[#1F5FCF]'
              }`}
            >
              <ShieldCheck className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                {mode === 'business' ? 'Permissions & POS Hardware' : 'App Permissions & Sensors'}
              </h3>
              <p className="text-[11px] text-slate-600 truncate">
                Allow Camera, Location, Notifications &amp; pair Bluetooth/USB barcode scanners or printers.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void refreshState()}
              title="Refresh permission status"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close permissions panel"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {feedback && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                  : 'bg-rose-50 text-rose-900 border-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Core OS / Browser Permissions */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Device Permissions
            </h4>

            <div className="rounded-2xl border border-slate-200/90 bg-white/85 divide-y divide-slate-100">
              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Camera className="w-4 h-4 text-slate-700 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900">Camera (Barcode Scanning)</span>
                      {perms && (
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${STATUS_BADGE[perms.camera].cls}`}>
                          {STATUS_BADGE[perms.camera].label}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Decodes Kenyan EAN-13, UPC &amp; Code-128 barcodes on-device; video frames are never uploaded.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyKey === 'camera'}
                  onClick={() => void handleRequestCamera()}
                  className={`px-3 py-2 rounded-xl text-xs font-bold shrink-0 min-h-[38px] ${primaryBtnCls} disabled:opacity-60`}
                >
                  {busyKey === 'camera' ? 'Checking...' : perms?.camera === 'granted' ? 'Re-test' : 'Allow'}
                </button>
              </div>

              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <MapPin className="w-4 h-4 text-slate-700 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900">Location (GPS County &amp; Town)</span>
                      {perms && (
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${STATUS_BADGE[perms.location].cls}`}>
                          {STATUS_BADGE[perms.location].label}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Matches nearest Kenyan County &amp; Town for nearby prices, basket routing, and storefront pin.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyKey === 'location'}
                  onClick={() => void handleRequestLocation()}
                  className={`px-3 py-2 rounded-xl text-xs font-bold shrink-0 min-h-[38px] ${primaryBtnCls} disabled:opacity-60`}
                >
                  {busyKey === 'location' ? 'Locating...' : perms?.location === 'granted' ? 'Update GPS' : 'Allow'}
                </button>
              </div>

              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Bell className="w-4 h-4 text-slate-700 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900">Notifications</span>
                      {perms && (
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${STATUS_BADGE[perms.notifications].cls}`}>
                          {STATUS_BADGE[perms.notifications].label}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Alerts for low stock, subscription renewals, queued eTIMS sync, and customer messages.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyKey === 'notifications'}
                  onClick={() => void handleRequestNotifications()}
                  className={`px-3 py-2 rounded-xl text-xs font-bold shrink-0 min-h-[38px] ${primaryBtnCls} disabled:opacity-60`}
                >
                  {busyKey === 'notifications' ? 'Requesting...' : perms?.notifications === 'granted' ? 'Allowed' : 'Allow'}
                </button>
              </div>
            </div>
          </div>

          {/* POS Hardware Pairing */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                POS Hardware Devices (Bluetooth, USB &amp; Serial)
              </h4>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" />
                USB/BT HID Scanners Always Active
              </span>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white/85 p-3.5 space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <label className="text-xs font-semibold text-slate-700">Device Type:</label>
                <MazeSelect
                  value={selectedKind}
                  onChange={(e) => setSelectedKind(e.target.value as PosPeripheralKind)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900"
                >
                  <option value="barcode_scanner">Bluetooth / USB Barcode Scanner</option>
                  <option value="thermal_printer">58mm / 80mm Thermal Receipt Printer</option>
                  <option value="scale_display">Weighing Scale / Pole Display</option>
                </MazeSelect>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={busyKey === 'bluetooth'}
                  onClick={() => void handlePairDevice('bluetooth')}
                  className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 min-h-[42px]"
                >
                  <Bluetooth className="w-4 h-4 text-sky-600" />
                  <span>{busyKey === 'bluetooth' ? 'Pairing...' : 'Pair Bluetooth'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'usb'}
                  onClick={() => void handlePairDevice('usb')}
                  className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 min-h-[42px]"
                >
                  <Usb className="w-4 h-4 text-emerald-700" />
                  <span>{busyKey === 'usb' ? 'Connecting...' : 'Connect USB'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'serial'}
                  onClick={() => void handlePairDevice('serial')}
                  className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 min-h-[42px]"
                >
                  <Printer className="w-4 h-4 text-slate-700" />
                  <span>{busyKey === 'serial' ? 'Opening...' : 'Serial / COM'}</span>
                </button>
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed">
                External USB &amp; Bluetooth handheld barcode guns running in keyboard-wedge (HID) mode automatically add matching items straight to the POS customer cart anywhere in the POS workspace.
              </p>

              {paired.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <p className="text-[11px] font-bold text-slate-700">Saved POS Peripherals ({paired.length})</p>
                  {paired.map((dev) => (
                    <div
                      key={dev.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200/70"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {dev.kind === 'thermal_printer' ? (
                          <Printer className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                        ) : (
                          <ScanBarcode className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">{dev.name}</p>
                          <p className="text-[10px] text-slate-500 uppercase">
                            {dev.transport} · {dev.kind.replace('_', ' ')}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPaired(removePairedPosPeripheral(uid || 'guest', dev.id));
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        aria-label={`Remove ${dev.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
