import { ACCOUNTING_TAX_FAQ } from './accounting-tax.ts';
import { ADS_EVENTS_FAQ } from './ads-events.ts';
import { BUILDERS_FAQ } from './builders.ts';
import { BUSINESS_GENERAL_FAQ } from './business-general.ts';
import { CONSUMER_FAQ } from './consumer.ts';
import { INVENTORY_FAQ } from './inventory.ts';
import { PAYROLL_FAQ } from './payroll.ts';
import { POS_FAQ } from './pos.ts';
import type { FaqEntry, FaqPortal } from './types.ts';

export type { FaqEntry, FaqPortal } from './types.ts';

export const FAQ_ENTRIES: readonly FaqEntry[] = [
  ...CONSUMER_FAQ,
  ...BUSINESS_GENERAL_FAQ,
  ...POS_FAQ,
  ...INVENTORY_FAQ,
  ...ACCOUNTING_TAX_FAQ,
  ...PAYROLL_FAQ,
  ...ADS_EVENTS_FAQ,
  ...BUILDERS_FAQ,
];

export const FAQ_PORTAL_LABELS: Record<FaqPortal, { en: string; sw: string }> = {
  consumer: { en: 'Household', sw: 'Nyumbani' },
  'business-general': { en: 'Business', sw: 'Biashara' },
  pos: { en: 'Point of sale', sw: 'Kaunta ya mauzo' },
  inventory: { en: 'Inventory', sw: 'Hisa' },
  'accounting-tax': { en: 'Accounting and tax', sw: 'Uhasibu na kodi' },
  payroll: { en: 'Payroll', sw: 'Mishahara' },
  'ads-events': { en: 'Ads and events', sw: 'Matangazo na matukio' },
  builders: { en: 'Building and hardware', sw: 'Ujenzi na vifaa' },
};

export function getFaqEntry(id: string): FaqEntry | undefined {
  return FAQ_ENTRIES.find((entry) => entry.id === id);
}
