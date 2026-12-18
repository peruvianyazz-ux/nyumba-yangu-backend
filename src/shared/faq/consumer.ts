import type { FaqEntry } from './types.ts';

export const CONSUMER_FAQ: FaqEntry[] = [
  {
    id: 'consumer-calendar-dots',
    portal: 'consumer',
    topic: 'Calendar',
    questions: [
      'What do the dots on the calendar mean?',
      'Why are there coloured dots on some dates?',
      'How do I see what I bought on a certain day?',
      'Calendar shows items that ran out',
    ],
    answer:
      'Open Calendar and pick a month. Coloured dots mark days with a recorded purchase, an item that ran out, or a planned trip or event. Tap any date to see the list for that day.',
    answerSw:
      'Fungua Kalenda na uchague mwezi. Vitone vya rangi vinaonyesha siku yenye ununuzi uliorekodiwa, bidhaa iliyoisha, au safari au tukio lililopangwa. Gusa tarehe yoyote kuona orodha ya siku hiyo.',
    related: ['consumer-log-purchase', 'consumer-shopping-trip'],
    links: ['consumer:calendar'],
  },
  {
    id: 'consumer-log-purchase',
    portal: 'consumer',
    topic: 'Purchases',
    questions: [
      'How do I record a purchase?',
      'How do I add a receipt?',
      'Where do I log what I bought at the shop?',
      'How do I update my pantry stock?',
    ],
    answer:
      'Open Purchases and add the item, store, quantity, unit cost and date. A saved purchase adds to your pantry stock and appears in your monthly spending charts.',
    answerSw:
      'Fungua Manunuzi kisha ongeza bidhaa, duka, kiasi, bei ya kila kimoja na tarehe. Ununuzi uliohifadhiwa huongeza hifadhi ya nyumbani na huonekana kwenye chati za matumizi ya mwezi.',
    related: ['consumer-calendar-dots', 'consumer-shopping-trip'],
    links: ['consumer:purchases'],
  },
  {
    id: 'consumer-shopping-trip',
    portal: 'consumer',
    topic: 'Planner',
    questions: [
      'How do I make a shopping list?',
      'How do I plan a shopping trip?',
      'What is the basket optimizer?',
      'How do I find the cheapest store for my list?',
      'Can I estimate matatu fare for my trip?',
    ],
    answer:
      'Open Planner and group the items you need into a named trip, with an optional date. In Market Prices, the Basket Optimizer compares verified store stock near your chosen county and town, and shows the cheapest single store against a two-store split. When you create a trip you can also pick an origin, a destination and a travel mode to estimate transport cost. Mark the trip done to turn the checked items into purchases.',
    answerSw:
      'Fungua Mpangaji kisha weka vitu unavyohitaji kwenye safari yenye jina, na tarehe ukipenda. Kwenye Bei za Soko, Kiboreshaji cha Kikapu hulinganisha bidhaa za maduka yaliyothibitishwa karibu na kaunti na mji uliochagua, na kuonyesha duka moja la bei nafuu zaidi dhidi ya maduka mawili. Unapounda safari unaweza pia kuchagua mahali pa kuanzia, unakoenda na njia ya usafiri ili kukadiria gharama. Weka alama kuwa safari imekamilika ili vitu ulivyotia alama vigeuke kuwa manunuzi.',
    related: ['consumer-compare-prices', 'consumer-log-purchase'],
    links: ['consumer:planner', 'consumer:prices'],
  },
  {
    id: 'consumer-compare-prices',
    portal: 'consumer',
    topic: 'Market Prices',
    questions: [
      'How do I compare prices between stores?',
      'What is the difference between verified and community prices?',
      'Where can I see prices near me?',
      'What does the verified store badge mean?',
      'Can I scan a barcode to compare prices?',
    ],
    answer:
      'Open Market Prices. Listings with a verified store badge come from live Maze Business merchants and show their location and stock. Items without a listing show community reference prices, which are not verified. You can scan a product barcode to compare nearby store prices. Sponsored offers are shown separately and do not change the cheapest-first order.',
    answerSw:
      'Fungua Bei za Soko. Bidhaa zenye alama ya duka lililothibitishwa hutoka kwa wafanyabiashara halisi wa Maze Business na zinaonyesha eneo na hifadhi yao. Bidhaa zisizo na orodha huonyesha bei za rejea za jamii, ambazo hazijathibitishwa. Unaweza kuskani msimbopau wa bidhaa kulinganisha bei za maduka ya karibu. Matangazo yaliyofadhiliwa huonyeshwa kando na hayabadilishi mpangilio wa bei nafuu kwanza.',
    related: ['consumer-location-without-gps', 'consumer-message-vendor'],
    links: ['consumer:prices', 'shared:mall'],
  },
  {
    id: 'consumer-location-without-gps',
    portal: 'consumer',
    topic: 'Location',
    questions: [
      'How do I set my location without GPS?',
      'The use GPS location button does not work',
      'How do I change my county or town?',
      'Why is Maze asking for my location?',
    ],
    answer:
      'Maze asks for location or camera access only when you tap a button that needs it. If you prefer not to use GPS, choose your county and then search for your town or centre by name. If you blocked access earlier, allow it again in your browser or phone settings for Maze, then tap the button again.',
    answerSw:
      'Maze huomba ruhusa ya eneo au kamera tu unapogusa kitufe kinachoihitaji. Usipotaka kutumia GPS, chagua kaunti yako kisha utafute mji au kituo chako kwa jina. Ikiwa ulizuia ruhusa awali, iruhusu tena kwenye mipangilio ya kivinjari au simu kwa Maze, kisha gusa kitufe tena.',
    related: ['consumer-compare-prices'],
    links: ['shared:permissions', 'consumer:prices'],
  },
  {
    id: 'consumer-message-vendor',
    portal: 'consumer',
    topic: 'Messages',
    questions: [
      'How do I message a seller?',
      'Can I ask a store about a product?',
      'Can vendors see my budget?',
      'Can a shop message me first?',
    ],
    answer:
      'Use the Message button on a product listing to start a private conversation with that store. Vendors cannot message you uninvited and cannot see your private household budget.',
    answerSw:
      'Tumia kitufe cha Ujumbe kwenye bidhaa ili kuanza mazungumzo ya faragha na duka hilo. Wauzaji hawawezi kukutumia ujumbe bila ruhusa yako na hawawezi kuona bajeti yako ya nyumbani.',
    related: ['consumer-compare-prices'],
    links: ['shared:messages', 'shared:mall'],
  },
  {
    id: 'consumer-language',
    portal: 'consumer',
    topic: 'Language',
    questions: [
      'How do I change the language to Kiswahili?',
      'How do I switch to Swahili?',
      'How do I turn on dark mode?',
      'Where are appearance settings?',
    ],
    answer:
      'Open Account and Settings and use Appearance and language. You can choose light, dark or the device setting, and English or Kiswahili. More screens are translated over time.',
    answerSw:
      'Fungua Akaunti na Mipangilio kisha tumia Mwonekano na lugha. Unaweza kuchagua mwanga, giza au mpangilio wa kifaa, na Kiingereza au Kiswahili. Skrini zaidi zinatafsiriwa kadri muda unavyopita.',
    related: [],
    links: ['shared:account'],
  },
];
