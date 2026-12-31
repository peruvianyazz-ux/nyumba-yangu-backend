// Contract end dates for staff. Pure rules shared by the Worker and the staff screen.

/** Today in East Africa Time (UTC+3): the contract's last day is still a working day. */
export function contractToday(nowMs: number = Date.now()): string {
  return new Date(nowMs + 3 * 3600 * 1000).toISOString().slice(0, 10);
}

export function contractEnded(contractEnd: string | null | undefined, nowMs?: number): boolean {
  return Boolean(contractEnd) && String(contractEnd) < contractToday(nowMs);
}

/** YYYY-MM-DD for a real calendar date, null to clear, undefined when the value is not acceptable. */
export function parseContractEnd(value: unknown): string | null | undefined {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : undefined;
}
