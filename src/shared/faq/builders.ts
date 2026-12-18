import type { FaqEntry } from './types.ts';

export const BUILDERS_FAQ: FaqEntry[] = [
  {
    id: 'builders-overview',
    portal: 'builders',
    topic: 'Building and hardware tools',
    questions: [
      'What can I do in the hardware workspace?',
      'Where are the tools for a hardware or building materials yard?',
      'How do I price timber or steel by length?',
    ],
    answer:
      'Open Building, Hardware and Contractors in ERP. Its tabs are Units and Pricing, Cutting and Offcuts, Contractors and BOQ, Quotes and Delivery, Supplier Compare, and Billing and Margin.',
    answerSw:
      'Fungua Ujenzi, Vifaa vya Ujenzi na Wakandarasi ndani ya ERP. Vichupo vyake ni Vipimo na Bei, Ukataji na Vipande Vilivyobaki, Wakandarasi na BOQ, Nukuu na Uwasilishaji, Ulinganisho wa Wasambazaji, na Bili na Faida.',
    related: ['builders-cutting', 'builders-boq-quote'],
    links: ['business:erp:hardware'],
  },
  {
    id: 'builders-cutting',
    portal: 'builders',
    topic: 'Cutting and offcuts',
    questions: [
      'How do I record cutting a sheet or length?',
      'What happens to leftover pieces?',
      'Where do I track offcuts?',
    ],
    answer:
      'In Cutting and Offcuts you register parent lengths or sheets and record cuts. Matching reusable offcuts are used before full stock, and recoverable remnants stay in inventory.',
    answerSw:
      'Kwenye Ukataji na Vipande Vilivyobaki unasajili urefu au karatasi kuu na kurekodi ukataji. Vipande vinavyofaa kutumika tena hutumika kabla ya hisa kamili, na vipande vinavyoweza kurejeshwa hubaki kwenye hisa.',
    related: ['builders-overview'],
    links: ['business:erp:hardware'],
  },
  {
    id: 'builders-boq-quote',
    portal: 'builders',
    topic: 'BOQ and quotes',
    questions: [
      'How do I make a quote for a contractor?',
      'What is a BOQ?',
      'Can I reserve stock for a site order?',
      'How do I record a site delivery?',
    ],
    answer:
      'In Contractors and BOQ you enter a project name and its material lines. A quotation can be created from the BOQ, optionally reserving stock. Quotes and Delivery follows quotes and site deliveries, and Billing and Margin covers billing and profit.',
    answerSw:
      'Kwenye Wakandarasi na BOQ unaweka jina la mradi na mistari ya vifaa. Nukuu inaweza kuundwa kutoka BOQ, na hisa kuhifadhiwa ukipenda. Nukuu na Uwasilishaji hufuatilia nukuu na mizigo ya kwenye tovuti, na Bili na Faida inahusu bili na faida.',
    related: ['builders-contractor-credit', 'builders-overview'],
    links: ['business:erp:hardware'],
  },
  {
    id: 'builders-contractor-credit',
    portal: 'builders',
    topic: 'Contractor credit and transfers',
    questions: [
      'How do I sell to a contractor on credit?',
      'How do I verify a bank transfer from a contractor?',
    ],
    answer:
      'At the till, choose Credit (Amount owed) with a due date for a contractor, or a bank transfer that stays Pending until you mark it Verified. Contractor credit is also part of the Contractors and BOQ tab.',
    answerSw:
      'Kwenye till, chagua Mkopo (Kiasi kinachodaiwa) pamoja na tarehe ya kulipa kwa mkandarasi, au uhamisho wa benki unaobaki Unasubiri hadi utakapouthibitisha. Mkopo wa wakandarasi pia ni sehemu ya kichupo cha Wakandarasi na BOQ.',
    related: ['pos-credit-sale', 'pos-payments'],
    links: ['business:sales', 'business:erp:hardware'],
  },
];
