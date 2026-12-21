/**
 * Blind till close.
 *
 * A cashier submits and locks the counted cash. Expected cash, the variance and the sensitive Z-report
 * figures are never returned to a submitter and never stored in the synced vendor state. They live only in
 * register_shifts and are read through GET /api/business/shifts/variance, which requires till.variance_view.
 */

/** Fields a submitter must not receive, and must not find in the synced vendor state. */
export const BLIND_SHIFT_HIDDEN_FIELDS = [
  'expected_cash_kes',
  'cash_variance_kes',
  'net_revenue_kes',
  'sale_count',
  'z_report_snapshot_json',
  'z_report_snapshot',
] as const;

type ShiftLike = Record<string, unknown>;

function asRecord(value: object): ShiftLike {
  return value as ShiftLike;
}

/** The shift without any expected, variance or Z-report figures. Never mutates its input. */
export function blindShiftView<T extends object>(shift: T): Omit<T, (typeof BLIND_SHIFT_HIDDEN_FIELDS)[number]> {
  const copy: ShiftLike = { ...asRecord(shift) };
  for (const key of BLIND_SHIFT_HIDDEN_FIELDS) delete copy[key];
  return copy as Omit<T, (typeof BLIND_SHIFT_HIDDEN_FIELDS)[number]>;
}

/** What the submitter receives after a close: a locked receipt of their own counted cash. */
export function blindCloseReceipt(shiftValue: object): {
  shift_id: string;
  z_report_seq: string;
  register_name: string;
  status: 'CLOSED';
  locked: true;
  opened_at: string;
  closed_at: string | null;
  closed_by_name: string | null;
  declared_cash_kes: number | null;
} {
  const shift = asRecord(shiftValue);
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    shift_id: str(shift.id),
    z_report_seq: str(shift.z_report_seq),
    register_name: str(shift.register_name),
    status: 'CLOSED',
    locked: true,
    opened_at: str(shift.opened_at),
    closed_at: str(shift.closed_at) || null,
    closed_by_name: str(shift.closed_by_name) || null,
    declared_cash_kes: num(shift.declared_cash_kes),
  };
}
