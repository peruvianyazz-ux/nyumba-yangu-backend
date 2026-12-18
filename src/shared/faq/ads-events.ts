import type { FaqEntry } from './types.ts';

export const ADS_EVENTS_FAQ: FaqEntry[] = [
  {
    id: 'ads-create-campaign',
    portal: 'ads-events',
    topic: 'Ad campaigns',
    questions: [
      'How do I promote my products?',
      'How do I create an ad campaign?',
      'What kinds of promotion can I run?',
      'How do I feature my store?',
    ],
    answer:
      'Open Ad and Promo Marketplace in ERP and use the Campaigns tab. Campaign types include Sponsored Product, Sponsored Service, Vendor Profile Spotlight, Featured Store, Featured Event, Geographic Radius Promo and Discount or Voucher Campaign. You set a daily budget and a total budget, and choose a pricing model of CPC, CPM or CPA.',
    answerSw:
      'Fungua Soko la Matangazo na Ofa ndani ya ERP kisha utumie kichupo cha Kampeni. Aina za kampeni ni Bidhaa Iliyofadhiliwa, Huduma Iliyofadhiliwa, Mwangaza wa Wasifu wa Muuzaji, Duka Lililoangaziwa, Tukio Lililoangaziwa, Ofa ya Eneo kwa Umbali na Kampeni ya Punguzo au Vocha. Unaweka bajeti ya kila siku na bajeti jumla, na kuchagua mfumo wa bei wa CPC, CPM au CPA.',
    related: ['ads-wallet', 'ads-sponsored-order'],
    links: ['business:erp:ad_marketplace'],
  },
  {
    id: 'ads-wallet',
    portal: 'ads-events',
    topic: 'Ad wallet',
    questions: [
      'How do I top up my ad wallet?',
      'How do I pay for ads with M-Pesa?',
      'Why did my campaign stop?',
      'What is the minimum top-up?',
    ],
    answer:
      'The M-Pesa Wallet tab is where you top up the wallet by M-Pesa or bank and check the balance. A campaign stops when its budget is used up. Minimum bids and the minimum top-up are set under Pricing Rules.',
    answerSw:
      'Kichupo cha Pochi ya M-Pesa ndipo unapoongeza fedha kwa M-Pesa au benki na kuangalia salio. Kampeni husimama bajeti yake ikiisha. Zabuni za chini kabisa na kiwango cha chini cha kuongeza fedha huwekwa chini ya Kanuni za Bei.',
    related: ['ads-create-campaign', 'ads-results'],
    links: ['business:erp:ad_marketplace'],
  },
  {
    id: 'ads-results',
    portal: 'ads-events',
    topic: 'Ad results',
    questions: [
      'How do I see if my ads are working?',
      'What is ROAS?',
      'Where are my ad analytics?',
    ],
    answer: 'The Analytics and ROAS tab shows how your campaigns are performing against what you spent.',
    answerSw: 'Kichupo cha Uchanganuzi na ROAS kinaonyesha jinsi kampeni zako zinavyofanya ikilinganishwa na ulichotumia.',
    related: ['ads-wallet'],
    links: ['business:erp:ad_marketplace'],
  },
  {
    id: 'ads-sponsored-order',
    portal: 'ads-events',
    topic: 'Sponsored placements',
    questions: [
      'Do paid ads change the cheapest-first order?',
      'Can a shop pay to appear first in price lists?',
      'What does sponsored mean?',
    ],
    answer:
      'Sponsored items are shown in a separate, labelled slot. They never change the cheapest-first order of the organic price list.',
    answerSw:
      'Bidhaa zilizofadhiliwa huonyeshwa kwenye nafasi tofauti yenye lebo. Hazibadilishi kamwe mpangilio wa bei nafuu kwanza wa orodha ya kawaida ya bei.',
    related: ['ads-create-campaign', 'consumer-compare-prices'],
    links: ['business:market'],
  },
  {
    id: 'events-manage',
    portal: 'ads-events',
    topic: 'Events',
    questions: [
      'How do I sell tickets for an event?',
      'Where do I manage my event budget?',
      'How do I check guests in at the gate?',
      'How do I boost my event?',
    ],
    answer:
      'Open Events and Planners ERP. Its tabs are Events and Deferred Rev, Tickets, Windows and Refunds, QR Gate and Guest List, Sponsors and Vendors, Budget and Expenses, Promotions and Boost, and Reports and Policies. Paid event boosts can also be started from the Paid Event Boosts tab of the Ad and Promo Marketplace.',
    answerSw:
      'Fungua ERP ya Matukio na Wapangaji. Vichupo vyake ni Matukio na Mapato Yaliyoahirishwa, Tiketi, Madirisha na Marejesho, Lango la QR na Orodha ya Wageni, Wafadhili na Wauzaji, Bajeti na Matumizi, Ofa na Kuongeza Mwonekano, na Ripoti na Sera. Kuongeza mwonekano wa tukio kwa malipo pia kunaweza kuanzishwa kutoka kichupo cha Kuongeza Matukio kwa Malipo cha Soko la Matangazo na Ofa.',
    related: ['ads-wallet'],
    links: ['business:erp:events_planners', 'business:erp:ad_marketplace'],
  },
];
