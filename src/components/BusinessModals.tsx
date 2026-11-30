import React, { useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  Plus,
  Printer,
  ShieldCheck,
  Trash2,
  Unlock,
  UserPlus,
  X,
} from 'lucide-react';
import { formatDisplayDate, formatMoney, formatQty } from '../shared/summaryCore.ts';
import type {
  SalePaymentMethod,
  VendorProfile,
  VendorRestockPurchase,
  VendorSale,
  VendorStaffMember,
  VendorStaffRole,
} from '../shared/types.ts';

export interface PosReceiptData {
  receiptNo: string;
  date: string;
  shopName: string;
  location: string;
  cashierName: string;
  paymentMethod: SalePaymentMethod;
  customerName?: string;
  cashAmount?: number;
  mpesaAmount?: number;
  tenderedCash?: number;
  total: number;
  lines: Array<{
    name: string;
    qty: number;
    unit: string;
    unitPrice: number;
    lineTotal: number;
  }>;
}

export const PosReceiptModal: React.FC<{
  receipt: PosReceiptData | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}> = ({ receipt, onClose, onNotify }) => {
  if (!receipt) return null;

  const changeDue =
    receipt.paymentMethod === 'cash' &&
    typeof receipt.tenderedCash === 'number' &&
    receipt.tenderedCash > receipt.total
      ? receipt.tenderedCash - receipt.total
      : 0;

  const buildPlainText = () => {
    const lines = [
      receipt.shopName,
      receipt.location,
      `Receipt: ${receipt.receiptNo} | Date: ${receipt.date}`,
      `Cashier: ${receipt.cashierName}`,
      `Payment: ${receipt.paymentMethod.toUpperCase()}${
        receipt.customerName ? ` (${receipt.customerName})` : ''
      }`,
      '--------------------------------',
      ...receipt.lines.map(
        (l) => `${l.name} x${formatQty(l.qty)} ${l.unit} @ ${formatMoney(l.unitPrice)} = ${formatMoney(l.lineTotal)}`
      ),
      '--------------------------------',
      `TOTAL: ${formatMoney(receipt.total)}`,
      ...(changeDue > 0 ? [`Tendered: ${formatMoney(receipt.tenderedCash || 0)} | Change: ${formatMoney(changeDue)}`] : []),
      'Thank you for shopping with us!',
    ];
    return lines.join('\n');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="POS Sale Receipt"
    >
      <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Sale Receipt</h3>
            <p className="text-xs text-slate-500 font-mono">{receipt.receiptNo}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt"
            className="p-1.5 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 text-xs font-mono bg-[#F5F7FA]">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <div className="text-center border-b border-dashed border-slate-300 pb-2.5">
              <p className="text-sm font-bold text-slate-900">{receipt.shopName}</p>
              {receipt.location && <p className="text-[11px] text-slate-500">{receipt.location}</p>}
              <p className="text-[11px] text-slate-500 mt-1">
                {formatDisplayDate(receipt.date)} · Cashier: {receipt.cashierName}
              </p>
            </div>

            <div className="space-y-1.5">
              {receipt.lines.map((line, i) => (
                <div key={`${line.name}-${i}`} className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">{line.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {formatQty(line.qty)} {line.unit} × {formatMoney(line.unitPrice)}
                    </p>
                  </div>
                  <span className="font-semibold text-slate-900 shrink-0 tabular-nums">
                    {formatMoney(line.lineTotal)}
                  </span>
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-slate-300 pt-2.5 space-y-1">
              <div className="flex justify-between text-sm font-bold text-slate-900">
                <span>TOTAL</span>
                <span className="tabular-nums">{formatMoney(receipt.total)}</span>
              </div>
              <div className="flex justify-between text-[11px] text-slate-600">
                <span>Method</span>
                <span className="uppercase font-semibold">{receipt.paymentMethod}</span>
              </div>
              {receipt.paymentMethod === 'split' && (
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Breakdown</span>
                  <span>
                    Cash {formatMoney(receipt.cashAmount || 0)} · M-Pesa{' '}
                    {formatMoney(receipt.mpesaAmount || 0)}
                  </span>
                </div>
              )}
              {receipt.customerName && (
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Customer</span>
                  <span>{receipt.customerName}</span>
                </div>
              )}
              {changeDue > 0 && (
                <div className="flex justify-between text-[11px] font-bold text-[#2EAB48]">
                  <span>Change Due</span>
                  <span>{formatMoney(changeDue)}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 bg-white">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(buildPlainText());
              onNotify('Receipt text copied');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[3px] border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[38px]"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Text
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[3px] border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[38px]"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-[3px] bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold min-h-[38px]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export const StaffManagerModal: React.FC<{
  open: boolean;
  staff: VendorStaffMember[];
  saving: boolean;
  onClose: () => void;
  onSaveStaff: (payload: {
    action: 'save' | 'delete';
    id?: string;
    name?: string;
    role?: VendorStaffRole;
    pin?: string;
    active?: boolean;
  }) => Promise<void>;
  onLockToCashier: (member: VendorStaffMember) => void;
}> = ({ open, staff, saving, onClose, onSaveStaff, onLockToCashier }) => {
  const [editId, setEditId] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<VendorStaffRole>('cashier');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  if (!open) return null;

  const resetForm = () => {
    setEditId('');
    setName('');
    setRole('cashier');
    setPin('');
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Enter staff member name');
      return;
    }
    if (!editId && !/^\d{4}$/.test(pin.trim())) {
      setError('Enter a 4-digit numeric PIN');
      return;
    }
    if (pin.trim() && !/^\d{4}$/.test(pin.trim())) {
      setError('PIN must be exactly 4 digits');
      return;
    }
    try {
      await onSaveStaff({
        action: 'save',
        ...(editId ? { id: editId } : {}),
        name: name.trim(),
        role,
        ...(pin.trim() ? { pin: pin.trim() } : {}),
        active: true,
      });
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save staff member');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Shop Staff and 4-Digit Till PINs"
    >
      <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#2EAB48]" />
              Shop Staff &amp; 4-Digit Till PINs
            </h3>
            <p className="text-xs text-slate-500">
              Add cashiers or managers. Cashiers are restricted to Quick POS &amp; receipt generation only.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close staff modal"
            className="p-1.5 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1 min-h-0">
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Configured Staff ({staff.length})
            </h4>
            {staff.length === 0 ? (
              <p className="text-xs text-slate-500 rounded-xl border border-dashed border-slate-300 p-4 text-center">
                No cashiers added yet. Add a 4-digit PIN below to lock counter devices to Cashier Mode.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {staff.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900">
                        {m.name}{' '}
                        <span className="ml-1 font-semibold text-[#2EAB48] uppercase text-[10px]">
                          {m.role}
                        </span>
                      </p>
                      <p className="text-slate-500">
                        {m.active ? 'Active PIN enabled' : 'Inactive'} · Added{' '}
                        {new Date(m.created).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {m.active && (
                        <button
                          type="button"
                          onClick={() => onLockToCashier(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[3px] bg-[#ECF9F0] border border-[#BCE6C6] text-[#248F3B] font-semibold hover:bg-[#DDF5E4]"
                        >
                          <Lock className="w-3 h-3" />
                          Switch Counter
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditId(m.id);
                          setName(m.name);
                          setRole(m.role);
                          setPin('');
                        }}
                        className="px-2.5 py-1.5 rounded-[3px] border border-slate-200 text-slate-700 hover:bg-slate-50 font-medium"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => onSaveStaff({ action: 'delete', id: m.id })}
                        aria-label={`Remove ${m.name}`}
                        className="p-1.5 rounded-[3px] border border-slate-200 text-slate-400 hover:text-[#D92B2B]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 space-y-3"
          >
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5 text-[#2EAB48]" />
              {editId ? 'Update Staff Member' : 'Add Cashier / Manager'}
            </h4>
            {error && (
              <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Staff Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Faith Wanjiku"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as VendorStaffRole)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                >
                  <option value="cashier">Cashier (Quick POS Only)</option>
                  <option value="manager">Manager (Full Access)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  4-Digit PIN {editId ? '(Optional)' : '*'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D+/g, '').slice(0, 4))}
                  placeholder="e.g. 1234"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono tracking-widest"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              {editId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3 py-2 rounded-[3px] border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                >
                  Cancel Edit
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[3px] bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold min-h-[38px]"
              >
                <Plus className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : editId ? 'Update Staff' : 'Save Staff PIN'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export const PinSwitchModal: React.FC<{
  open: boolean;
  isLocked: boolean;
  activeCashierName?: string;
  onClose: () => void;
  onVerify: (payload: { pin?: string; password?: string }) => Promise<void>;
}> = ({ open, isLocked, activeCashierName, onClose, onVerify }) => {
  const [mode, setMode] = useState<'pin' | 'password'>('pin');
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (mode === 'pin' && !/^\d{4}$/.test(pin.trim())) {
      setError('Enter a 4-digit Till PIN');
      return;
    }
    if (mode === 'password' && !password) {
      setError('Enter the shop Owner account password');
      return;
    }
    setBusy(true);
    try {
      await onVerify(mode === 'pin' ? { pin: pin.trim() } : { password });
      setPin('');
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Switch Cashier or Unlock Owner Mode"
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              {isLocked ? (
                <Unlock className="w-4 h-4 text-[#2EAB48]" />
              ) : (
                <Lock className="w-4 h-4 text-[#2EAB48]" />
              )}
              {isLocked ? 'Switch Cashier / Unlock' : 'Lock Counter with Till PIN'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isLocked
                ? `Active till operator: ${activeCashierName}. Enter a Manager PIN or Owner password to restore full access, or another Cashier PIN to switch shift.`
                : 'Enter a Cashier 4-digit PIN (e.g. 1234) to lock this device strictly to the Quick POS counter.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PIN modal"
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setMode('pin');
              setError('');
            }}
            className={`py-2 px-3 rounded-[3px] border text-xs font-semibold ${
              mode === 'pin'
                ? 'bg-[#2EAB48] border-[#2EAB48] text-white'
                : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            4-Digit Till PIN
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('password');
              setError('');
            }}
            className={`py-2 px-3 rounded-[3px] border text-xs font-semibold ${
              mode === 'password'
                ? 'bg-[#2EAB48] border-[#2EAB48] text-white'
                : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            Owner Password
          </button>
        </div>

        {error && (
          <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        {mode === 'pin' ? (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              4-Digit Staff PIN
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D+/g, '').slice(0, 4))}
              placeholder="••••"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-center font-mono text-lg tracking-widest"
            />
          </div>
        ) : (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Shop Owner Account Password
            </label>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter account password"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-[3px] border border-slate-300 text-xs font-semibold text-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[3px] bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {busy ? 'Checking...' : isLocked ? 'Verify & Switch' : 'Lock Counter'}
          </button>
        </div>
      </form>
    </div>
  );
};

export const EditSaleModal: React.FC<{
  sale: VendorSale | null;
  saving: boolean;
  onClose: () => void;
  onSave: (payload: {
    action: 'update';
    id: string;
    qty: number;
    unit_price: number;
    date: string;
    note: string;
    payment_method: SalePaymentMethod;
    cash_amount?: number;
    mpesa_amount?: number;
    customer_name?: string;
    paid: boolean;
  }) => Promise<void>;
}> = ({ sale, saving, onClose, onSave }) => {
  const [qty, setQty] = useState(sale ? String(sale.qty) : '1');
  const [unitPrice, setUnitPrice] = useState(sale ? String(sale.unit_price) : '0');
  const [date, setDate] = useState(sale?.date || '');
  const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod>(
    sale?.payment_method || 'cash'
  );
  const [customerName, setCustomerName] = useState(sale?.customer_name || '');
  const [note, setNote] = useState(sale?.note || '');
  const [paid, setPaid] = useState(sale?.paid !== false);

  React.useEffect(() => {
    if (sale) {
      setQty(String(sale.qty));
      setUnitPrice(String(sale.unit_price));
      setDate(sale.date);
      setPaymentMethod(sale.payment_method || 'cash');
      setCustomerName(sale.customer_name || '');
      setNote(sale.note || '');
      setPaid(sale.paid !== false);
    }
  }, [sale]);

  if (!sale) return null;

  const total = Math.max(0, Number(qty || 0)) * Math.max(0, Number(unitPrice || 0));

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit Sale Entry"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await onSave({
            action: 'update',
            id: sale.id,
            qty: Math.max(0.01, Number(qty || 1)),
            unit_price: Math.max(0, Number(unitPrice || 0)),
            date,
            note: note.trim(),
            payment_method: paymentMethod,
            customer_name: customerName.trim() || undefined,
            paid: paymentMethod === 'credit' ? paid : true,
          });
        }}
        className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Edit Sale Record</h3>
            <p className="text-xs text-slate-500">{sale.sku_name} (Stock reconciles automatically)</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit sale"
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
            <input
              type="number"
              min="0.01"
              step="any"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Unit Price (KES)
            </label>
            <input
              type="number"
              min="0"
              step="any"
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Payment</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as SalePaymentMethod)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs bg-white"
            >
              <option value="cash">Cash</option>
              <option value="mpesa">M-Pesa</option>
              <option value="split">Split</option>
              <option value="credit">Credit</option>
            </select>
          </div>
        </div>

        {paymentMethod === 'credit' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Customer name"
              className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs"
            />
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={paid}
                onChange={(e) => setPaid(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#2EAB48]"
              />
              Credit Settled / Paid
            </label>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Note</label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs"
          />
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-200">
          <span className="text-xs font-bold text-slate-900 font-mono">
            Total: {formatMoney(total)}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-[3px] border border-slate-300 text-xs font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1 px-4 py-2 rounded-[3px] bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
            >
              <Check className="w-3.5 h-3.5" />
              Save Changes
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

export const EditRestockModal: React.FC<{
  restock: VendorRestockPurchase | null;
  saving: boolean;
  onClose: () => void;
  onSave: (payload: {
    action: 'update';
    id: string;
    qty: number;
    unit_cost: number;
    supplier: string;
    date: string;
    note: string;
    payment_status: 'paid' | 'credit';
    paid: boolean;
  }) => Promise<void>;
}> = ({ restock, saving, onClose, onSave }) => {
  const [qty, setQty] = useState('1');
  const [unitCost, setUnitCost] = useState('0');
  const [supplier, setSupplier] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [payStatus, setPayStatus] = useState<'paid' | 'credit'>('paid');

  React.useEffect(() => {
    if (restock) {
      setQty(String(restock.qty));
      setUnitCost(String(restock.unit_cost));
      setSupplier(restock.supplier || '');
      setDate(restock.date || '');
      setNote(restock.note || '');
      setPayStatus(restock.payment_status === 'credit' && !restock.paid ? 'credit' : 'paid');
    }
  }, [restock]);

  if (!restock) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit Restock Entry"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await onSave({
            action: 'update',
            id: restock.id,
            qty: Math.max(0.01, Number(qty || 1)),
            unit_cost: Math.max(0, Number(unitCost || 0)),
            supplier: supplier.trim() || 'Direct Supplier',
            date,
            note: note.trim(),
            payment_status: payStatus,
            paid: payStatus === 'paid',
          });
        }}
        className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Edit Restock Entry</h3>
            <p className="text-xs text-slate-500">{restock.item_name} (Adjusts SKU stock automatically)</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit restock"
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
            <input
              type="number"
              min="0.01"
              step="any"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Unit Cost (KES)</label>
            <input
              type="number"
              min="0"
              step="any"
              value={unitCost}
              onChange={(e) => setUnitCost(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Supplier</label>
            <input
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Status</label>
            <select
              value={payStatus}
              onChange={(e) => setPayStatus(e.target.value as 'paid' | 'credit')}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs bg-white"
            >
              <option value="paid">Paid</option>
              <option value="credit">Supplier Credit</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Date &amp; Note</label>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs font-mono"
            />
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note"
              className="min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-[3px] border border-slate-300 text-xs font-semibold text-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1 px-4 py-2 rounded-[3px] bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
          >
            <Check className="w-3.5 h-3.5" />
            Save Changes
          </button>
        </div>
      </form>
    </div>
  );
};
