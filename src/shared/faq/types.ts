export type FaqPortal =
  | 'consumer'
  | 'business-general'
  | 'pos'
  | 'inventory'
  | 'accounting-tax'
  | 'payroll'
  | 'ads-events'
  | 'builders';

export interface FaqEntry {
  id: string;
  portal: FaqPortal;
  topic: string;
  /** Several phrasings a person might use. The first is the canonical title. */
  questions: string[];
  answer: string;
  answerSw: string;
  /** Ids of other FAQ entries. */
  related: string[];
  /** Navigation targets, e.g. `business:sales` or `business:erp:payroll`. */
  links: string[];
}
