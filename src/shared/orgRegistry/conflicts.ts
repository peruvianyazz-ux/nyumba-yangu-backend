// Separation-of-duty pairs. A role (or a merged role) may not hold both sides unless it is a sole authority (owner).
export interface DutyConflict { a: string; b: string; reason: string }

export const DUTY_CONFLICTS: readonly DutyConflict[] = [
  { a: 'purchase.po_create', b: 'stock.receive_goods', reason: 'Creating a PO and receiving the goods enables phantom purchases.' },
  { a: 'purchase.po_create', b: 'purchase.supplier_pay', reason: 'Ordering and paying the same supplier.' },
  { a: 'purchase.po_create', b: 'purchase.invoice_match', reason: 'Three-way match must be done by a third person.' },
  { a: 'stock.receive_goods', b: 'purchase.invoice_match', reason: 'Three-way match must be done by a third person.' },
  { a: 'stock.writeoff_request', b: 'stock.writeoff_approve', reason: 'Nobody approves their own write-off.' },
  { a: 'sell.take_payment', b: 'finance.reconcile', reason: 'Cash handling and reconciliation must be separate.' },
  { a: 'sell.take_payment', b: 'finance.journal_write', reason: 'Operating a till and writing journals.' },
  { a: 'till.blind_close', b: 'till.variance_view', reason: 'The cashier must not see the expected total before the blind close.' },
  { a: 'devices.pin_reset', b: 'finance.capex_approve', reason: 'Credential reset and financial approval.' },
  { a: 'people.credential_reset', b: 'finance.capex_approve', reason: 'Credential reset and financial approval.' },
  { a: 'devices.pin_reset', b: 'finance.journal_write', reason: 'Credential reset and ledger write access.' },
  { a: 'pharmacy.dispense', b: 'sell.take_payment', reason: 'Dispensing authority and cashier duties stay separate.' },
  { a: 'stock.count_blind', b: 'stock.cost_view', reason: 'Counters must not see valuation or expected quantities of what they count.' },
];

export function findConflicts(perms: Iterable<string>): DutyConflict[] {
  const set = new Set(perms);
  return DUTY_CONFLICTS.filter((c) => set.has(c.a) && set.has(c.b));
}
