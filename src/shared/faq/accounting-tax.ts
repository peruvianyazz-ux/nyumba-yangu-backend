import type { FaqEntry } from './types.ts';

export const ACCOUNTING_TAX_FAQ: FaqEntry[] = [
  {
    id: 'acct-statements',
    portal: 'accounting-tax',
    topic: 'Financial statements',
    questions: [
      'Where do I see my profit and loss?',
      'How do I view the balance sheet?',
      'Where is the trial balance?',
      'Where can I see my cash flow?',
    ],
    answer:
      'Open Financial Statements in ERP for the profit and loss, balance sheet, cash flow and trial balance. Sales, restocks and repayments post to the ledger automatically.',
    answerSw:
      'Fungua Taarifa za Kifedha ndani ya ERP kuona faida na hasara, mizania, mtiririko wa fedha na mizania ya majaribio. Mauzo, ununuzi wa hisa na marejesho huingia kwenye leja kiotomatiki.',
    related: ['acct-period-close', 'acct-vat-return'],
    links: ['business:erp:statements'],
  },
  {
    id: 'acct-vat-return',
    portal: 'accounting-tax',
    topic: 'VAT and tax',
    questions: [
      'How do I prepare my VAT return?',
      'Where do I set tax rates and rules?',
      'How do I mark a product as exempt?',
      'Where do I see my tax estimate?',
    ],
    answer:
      'Open Tax Registry and VAT in ERP. Rates and Rules Registry holds your tax rates, Product Rules and Exemptions sets rules per product, and VAT Return and Estimates prepares the figures. Tax Calc and History lists calculated transactions. Check the rates and filing rules with KRA or your accountant.',
    answerSw:
      'Fungua Rejista ya Kodi na VAT ndani ya ERP. Rejista ya Viwango na Kanuni ina viwango vyako vya kodi, Kanuni za Bidhaa na Misamaha huweka kanuni kwa kila bidhaa, na Ritani ya VAT na Makadirio huandaa takwimu. Hesabu ya Kodi na Historia inaorodhesha miamala iliyokokotolewa. Thibitisha viwango na kanuni za uwasilishaji na KRA au mhasibu wako.',
    related: ['acct-etims-reconcile', 'pos-etims-settings'],
    links: ['business:erp:tax'],
  },
  {
    id: 'acct-etims-reconcile',
    portal: 'accounting-tax',
    topic: 'Ledger vs eTIMS',
    questions: [
      'How do I check my books against eTIMS?',
      'My eTIMS totals do not match my ledger',
      'Where do I track eTIMS invoices?',
    ],
    answer:
      'In Tax Registry and VAT, the Ledger vs eTIMS tab compares your ledger with eTIMS records, and the eTIMS Tracker, Reverse Inv and Stock tab follows invoices submitted to eTIMS.',
    answerSw:
      'Kwenye Rejista ya Kodi na VAT, kichupo cha Leja dhidi ya eTIMS kinalinganisha leja yako na rekodi za eTIMS, na kichupo cha Kifuatiliaji cha eTIMS, Ankara Kinyume na Hisa kinafuatilia ankara zilizowasilishwa eTIMS.',
    related: ['acct-vat-return'],
    links: ['business:erp:tax'],
  },
  {
    id: 'acct-customer-supplier-ledger',
    portal: 'accounting-tax',
    topic: 'Receivables and payables',
    questions: [
      'Where do I see who owes me money?',
      'How do I track what I owe suppliers?',
      'Where is the supplier ledger?',
      'How do I record a customer repayment?',
    ],
    answer:
      'Customer Ledger (AR) lists customer credit balances and repayments. Supplier Ledger (AP) lists what you owe suppliers. Both are in ERP.',
    answerSw:
      'Leja ya Wateja (AR) inaorodhesha salio la mikopo ya wateja na marejesho. Leja ya Wasambazaji (AP) inaorodhesha unachodaiwa na wasambazaji. Zote zipo ndani ya ERP.',
    related: ['pos-credit-sale', 'acct-bank-recon'],
    links: ['business:erp:receivables', 'business:erp:payables'],
  },
  {
    id: 'acct-bank-recon',
    portal: 'accounting-tax',
    topic: 'Bank and M-Pesa reconciliation',
    questions: [
      'How do I reconcile my bank statement?',
      'How do I match M-Pesa payments to sales?',
      'Where is bank reconciliation?',
    ],
    answer:
      'Open Bank and M-Pesa Recon in ERP to match bank and M-Pesa records against your ledger.',
    answerSw:
      'Fungua Ulinganisho wa Benki na M-Pesa ndani ya ERP ili kulinganisha rekodi za benki na M-Pesa na leja yako.',
    related: ['acct-customer-supplier-ledger'],
    links: ['business:erp:bank_recon'],
  },
  {
    id: 'acct-period-close',
    portal: 'accounting-tax',
    topic: 'Period close',
    questions: [
      'How do I close the month?',
      'Where is period close?',
      'How do I lock a finished period?',
    ],
    answer: 'Open Period Close in ERP to work through and close an accounting period.',
    answerSw: 'Fungua Kufunga Kipindi ndani ya ERP ili kukamilisha na kufunga kipindi cha uhasibu.',
    related: ['acct-statements'],
    links: ['business:erp:close'],
  },
  {
    id: 'acct-budgets-assets',
    portal: 'accounting-tax',
    topic: 'Budgets and fixed assets',
    questions: [
      'How do I set a budget?',
      'Where do I record equipment and depreciation?',
      'Where is the fixed asset register?',
    ],
    answer:
      'Budgets and Capital is where budgets are set. Fixed Assets and Leases holds the asset register with equipment cost, depreciation and book value. Both are in ERP.',
    answerSw:
      'Bajeti na Mtaji ndipo bajeti huwekwa. Mali za Kudumu na Ukodishaji ina rejista ya mali yenye gharama ya vifaa, uchakavu na thamani ya kitabu. Zote zipo ndani ya ERP.',
    related: ['acct-statements'],
    links: ['business:erp:budgets_capital', 'business:erp:fixed_assets'],
  },
];
