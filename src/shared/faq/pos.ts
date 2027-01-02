import type { FaqEntry } from './types.ts';

export const POS_FAQ: FaqEntry[] = [
  {
    id: 'pos-checkout',
    portal: 'pos',
    topic: 'Checkout',
    questions: [
      'How do I sell several items to one customer?',
      'How do I scan items at the till?',
      'How do I use Quick POS?',
      'Can I type a code instead of scanning?',
    ],
    answer:
      'Open Quick POS. Scan barcodes with a USB scanner or the phone camera, search for a product, or type its code. Each item joins one cart so the customer gets a single receipt. Choose a payment method and complete the sale.',
    answerSw:
      'Fungua Quick POS. Skani misimbopau kwa kisoma cha USB au kamera ya simu, tafuta bidhaa, au andika msimbo wake. Kila bidhaa huingia kwenye kikapu kimoja ili mteja apate risiti moja. Chagua njia ya malipo kisha kamilisha mauzo.',
    related: ['pos-payments', 'pos-hide-cost'],
    links: ['business:sales'],
  },
  {
    id: 'pos-payments',
    portal: 'pos',
    topic: 'Payments',
    questions: [
      'Which payment methods can I accept?',
      'How do I take an M-Pesa payment?',
      'Can a customer pay part cash and part M-Pesa?',
      'How do I record a bank transfer?',
    ],
    answer:
      'At checkout you can take cash with a change calculator, M-Pesa by STK push or by matching an unclaimed till payment, card on a connected terminal, a wallet QR code, or a bank transfer that stays Pending until you mark it Verified. You can also split one sale across several methods.',
    answerSw:
      'Wakati wa kulipa unaweza kupokea pesa taslimu pamoja na kikokotoo cha chenji, M-Pesa kwa STK push au kwa kulinganisha malipo ya till yasiyodaiwa, kadi kwenye kifaa kilichounganishwa, msimbo wa QR wa pochi, au uhamisho wa benki unaobaki Unasubiri hadi utakapouthibitisha. Unaweza pia kugawanya mauzo moja kwa njia kadhaa.',
    related: ['pos-credit-sale', 'pos-checkout'],
    links: ['business:sales'],
  },
  {
    id: 'pos-credit-sale',
    portal: 'pos',
    topic: 'Credit sales',
    questions: [
      'How do I sell on credit?',
      'How do I record that a customer owes me?',
      'Where do I see who owes me money?',
      'How do I collect a repayment?',
    ],
    answer:
      'Choose Credit (Amount owed) as the payment method and enter the customer phone number and due date. Balances and repayments are tracked in the Customer Ledger under ERP.',
    answerSw:
      'Chagua Mkopo (Kiasi kinachodaiwa) kama njia ya malipo kisha weka namba ya simu ya mteja na tarehe ya kulipa. Salio na marejesho hufuatiliwa kwenye Leja ya Wateja ndani ya ERP.',
    related: ['acct-customer-supplier-ledger'],
    links: ['business:sales', 'business:erp:receivables'],
  },
  {
    id: 'pos-shift-zreport',
    portal: 'pos',
    topic: 'Shifts and Z-reports',
    questions: [
      'How do I close the day?',
      'How do I print a Z-report?',
      'How do I open a cashier shift?',
      'Where do I record petty cash?',
    ],
    answer:
      'Open and close cashier shifts from the till, record petty-cash movements, and print the Z-report on A4 or an 80 mm thermal printer when the shift ends.',
    answerSw:
      'Fungua na ufunge zamu za wahudumu kutoka kwenye till, rekodi matumizi ya fedha ndogo, na uchapishe ripoti ya Z kwenye A4 au printa ya joto ya 80 mm zamu inapoisha.',
    related: ['pos-staff-pins'],
    links: ['business:sales', 'business:purchases'],
  },
  {
    id: 'pos-staff-pins',
    portal: 'pos',
    topic: 'Staff sign-in',
    questions: [
      'How do I give a cashier access to the till?',
      'I forgot my staff password',
      'I forgot the cashier PIN',
      'How do I reset a staff password?',
      'How do I reset a staff PIN?',
      'Can cashiers see my profit?',
    ],
    answer:
      'Staff sign in on the counter with their company ID (format XXX-XXX) and password, so attendants serve customers without seeing wholesale cost or margins. The IT administrator issues a one-time setup code under Shop Staff; the employee uses it with their Company ID to choose a memorable password. The administrator never sees the password. If it is forgotten, an authorized administrator can issue a fresh one-time setup code. This replaces the old 4-digit PIN.',
    answerSw:
      'Wafanyakazi huingia kwenye kaunta kwa nambari ya kampuni (XXX-XXX) na nenosiri, ili wahudumu wahudumie wateja bila kuona gharama ya jumla au faida. Msimamizi wa IT hutoa nambari na nenosiri chini ya Wafanyakazi wa Duka. Nenosiri likisahaulika, msimamizi wa IT hutoa jipya. Hii inachukua nafasi ya PIN ya tarakimu 4 ya zamani.',
    related: ['pos-hide-cost'],
    links: ['business:more', 'business:sales'],
  },
  {
    id: 'pos-hide-cost',
    portal: 'pos',
    topic: 'Privacy at the till',
    questions: [
      'Does the till show my cost price?',
      'Can customers see my wholesale price?',
      'What do quick-tap tiles show?',
    ],
    answer:
      'Quick-tap product tiles show the selling price and stock only. Wholesale cost and supplier margins are not shown on the till.',
    answerSw:
      'Vigae vya bidhaa vya kugusa haraka vinaonyesha bei ya kuuza na hisa pekee. Gharama ya jumla na faida ya wasambazaji haionyeshwi kwenye till.',
    related: ['pos-staff-pins'],
    links: ['business:sales'],
  },
  {
    id: 'pos-etims-settings',
    portal: 'pos',
    topic: 'eTIMS at the till',
    questions: [
      'How do I set up KRA eTIMS?',
      'What are the tax bands on receipts?',
      'How do I change the tax band of one product?',
      'Should I choose OSCU or VSCU?',
    ],
    answer:
      'Open Tax and eTIMS Settings to choose OSCU (continuous online) or VSCU (virtual store unit) and enter your KRA PIN, branch ID and device serial. Tax bands A (Exempt), B (16% VAT), C (0% zero-rated), D (Non-VAT) and E (8% reduced) apply by category, and you can override the band on a single product. Confirm which unit and bands apply to you with KRA or your accountant.',
    answerSw:
      'Fungua Mipangilio ya Kodi na eTIMS kuchagua OSCU (mtandaoni kila wakati) au VSCU (kitengo pepe cha duka) kisha weka PIN yako ya KRA, kitambulisho cha tawi na namba ya kifaa. Madaraja ya kodi A (Msamaha), B (VAT 16%), C (0% kiwango sifuri), D (Isiyo na VAT) na E (8% iliyopunguzwa) hutumika kulingana na kundi, na unaweza kubadilisha daraja la bidhaa moja. Thibitisha kitengo na madaraja yanayokuhusu na KRA au mhasibu wako.',
    related: ['acct-vat-return'],
    links: ['business:erp:tax', 'business:sales'],
  },
];
