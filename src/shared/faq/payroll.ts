import type { FaqEntry } from './types.ts';

export const PAYROLL_FAQ: FaqEntry[] = [
  {
    id: 'payroll-overview',
    portal: 'payroll',
    topic: 'Payroll screens',
    questions: [
      'Where do I run payroll?',
      'What can I do in Payroll and HR?',
      'Where do I add an employee?',
      'How do I change an employee salary?',
    ],
    answer:
      'Open Payroll and HR in ERP. It has five tabs: Employees and Pay Changes, Leave and Attendance, Statutory and Deductions, Payroll Runs and Journals, and Loans, P9, Returns and Budget.',
    answerSw:
      'Fungua Mishahara na Rasilimali Watu ndani ya ERP. Ina vichupo vitano: Wafanyakazi na Mabadiliko ya Malipo, Likizo na Mahudhurio, Makato ya Kisheria, Mizunguko ya Mishahara na Majarida, na Mikopo, P9, Ritani na Bajeti.',
    related: ['payroll-statutory', 'payroll-runs'],
    links: ['business:erp:payroll'],
  },
  {
    id: 'payroll-statutory',
    portal: 'payroll',
    topic: 'Statutory deductions',
    questions: [
      'Where do I set PAYE, NSSF and SHIF?',
      'How are statutory deductions calculated?',
      'Where is the housing levy?',
      'What deductions does payroll take?',
    ],
    answer:
      'The Statutory and Deductions tab is where PAYE, NSSF, SHIF and Housing Levy are handled. Maze does not decide the rates for you. Confirm the current rates and rules with KRA and the relevant agencies or your accountant.',
    answerSw:
      'Kichupo cha Makato ya Kisheria ndipo PAYE, NSSF, SHIF na Ushuru wa Nyumba hushughulikiwa. Maze haikuamulii viwango. Thibitisha viwango na kanuni za sasa na KRA na taasisi husika au mhasibu wako.',
    related: ['payroll-runs', 'payroll-p9'],
    links: ['business:erp:payroll'],
  },
  {
    id: 'payroll-runs',
    portal: 'payroll',
    topic: 'Payroll runs',
    questions: [
      'How do I process monthly salaries?',
      'How do I run payroll?',
      'Does payroll post to the ledger?',
    ],
    answer:
      'Use the Payroll Runs and Journals tab to run payroll and review the journals it creates for your ledger.',
    answerSw:
      'Tumia kichupo cha Mizunguko ya Mishahara na Majarida kuendesha mishahara na kukagua majarida yanayoundwa kwa leja yako.',
    related: ['payroll-statutory', 'acct-statements'],
    links: ['business:erp:payroll', 'business:erp:statements'],
  },
  {
    id: 'payroll-p9',
    portal: 'payroll',
    topic: 'P9, returns and loans',
    questions: [
      'How do I get a P9 form?',
      'Where do I record staff loans?',
      'Where are payroll returns?',
      'Where is the payroll budget?',
    ],
    answer:
      'The Loans, P9, Returns and Budget tab holds employee loans, P9 forms, returns and the payroll budget.',
    answerSw:
      'Kichupo cha Mikopo, P9, Ritani na Bajeti kina mikopo ya wafanyakazi, fomu za P9, ritani na bajeti ya mishahara.',
    related: ['payroll-statutory'],
    links: ['business:erp:payroll'],
  },
  {
    id: 'payroll-leave',
    portal: 'payroll',
    topic: 'Leave and attendance',
    questions: [
      'How do I record staff leave?',
      'Where do I track attendance?',
    ],
    answer: 'Use the Leave and Attendance tab in Payroll and HR to record leave and attendance.',
    answerSw: 'Tumia kichupo cha Likizo na Mahudhurio ndani ya Mishahara na Rasilimali Watu kurekodi likizo na mahudhurio.',
    related: ['payroll-overview'],
    links: ['business:erp:payroll'],
  },
];
