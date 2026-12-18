import type { FaqEntry } from './types.ts';

export const BUSINESS_GENERAL_FAQ: FaqEntry[] = [
  {
    id: 'business-switch-type',
    portal: 'business-general',
    topic: 'Business type',
    questions: [
      'How do I change my business type?',
      'Can I switch to a different workspace?',
      'How do I pick a vertical for my shop?',
      'Will I lose my data if I change business type?',
    ],
    answer:
      'Open More and choose the Business Type Grid to switch between the 21 business workspaces. Your shop sign-in details and billing history stay as they are.',
    answerSw:
      'Fungua Zaidi kisha uchague Gridi ya Aina ya Biashara ili kubadilisha kati ya sehemu 21 za biashara. Taarifa za kuingia za duka lako na historia ya malipo hubaki kama zilivyo.',
    related: ['business-shop-location'],
    links: ['business:more'],
  },
  {
    id: 'business-shop-location',
    portal: 'business-general',
    topic: 'Shop location',
    questions: [
      'How do I set my shop location?',
      'Why can customers not see my shop?',
      'How do I show my shop on the public shelf?',
      'Where do I add my till or paybill number?',
    ],
    answer:
      'In your business details pick the county, search for the town or centre (or use GPS), and enter the exact street, building or stall. You can also add a contact phone, a till or paybill number, and a bank hint. A shop location is needed for your products to appear on the public shelf.',
    answerSw:
      'Kwenye maelezo ya biashara yako chagua kaunti, tafuta mji au kituo (au tumia GPS), kisha weka mtaa, jengo au kibanda kamili. Unaweza pia kuongeza simu ya mawasiliano, namba ya till au paybill, na dokezo la benki. Eneo la duka linahitajika ili bidhaa zako zionekane kwenye rafu ya umma.',
    related: ['business-switch-type', 'inventory-add-product'],
    links: ['business:more'],
  },
  {
    id: 'business-plans-trial',
    portal: 'business-general',
    topic: 'Plans and billing',
    questions: [
      'What happens when my trial ends?',
      'How do I pay for my plan?',
      'What happens if my subscription expires?',
      'Will my products be deleted if I downgrade to Free?',
    ],
    answer:
      'Each new business starts with a 30-day Growth Trial. Compare Free, Starter, Growth, Business and Enterprise under More, Plans and Billing. If a paid plan expires, the current default grace period is 3 days. After that the account returns to Free and Free-plan limits apply. Existing products are not automatically deleted; check Plans and Billing for the limits that apply to your workspace.',
    answerSw:
      'Kila biashara mpya huanza na Jaribio la Growth la siku 30. Linganisha mipango ya Free, Starter, Growth, Business na Enterprise chini ya Zaidi, Mipango na Malipo. Mpango uliolipiwa ukiisha, kipindi cha kawaida cha neema ni siku 3. Baada ya hapo akaunti hurudi Free na vikomo vya mpango wa Free hutumika. Bidhaa zilizopo hazifutwi moja kwa moja; angalia Mipango na Malipo ili kuona vikomo vinavyotumika kwenye sehemu yako ya biashara.',
    related: ['inventory-add-product'],
    links: ['business:more'],
  },
  {
    id: 'business-offline-sync',
    portal: 'business-general',
    topic: 'Offline and sync',
    questions: [
      'Does Maze work without internet?',
      'How do offline sales sync?',
      'What is a sync conflict?',
      'Two devices changed the same record',
    ],
    answer:
      'Sign in once while online. After that, sales, restocks and edits made offline are queued on your device and sync automatically when the connection returns. If two devices changed the same record offline, open Account and Settings, then Sync Conflicts, and choose Keep My Version or Keep Cloud Version for each one.',
    answerSw:
      'Ingia mara moja ukiwa mtandaoni. Baada ya hapo, mauzo, ununuzi wa hisa na mabadiliko yaliyofanywa nje ya mtandao huhifadhiwa kwenye kifaa chako na husawazishwa kiotomatiki mtandao ukirudi. Ikiwa vifaa viwili vilibadilisha rekodi moja nje ya mtandao, fungua Akaunti na Mipangilio, kisha Migongano ya Usawazishaji, na uchague Weka Toleo Langu au Weka Toleo la Wingu kwa kila moja.',
    related: ['pos-staff-pins'],
    links: ['shared:account', 'shared:downloads'],
  },
  {
    id: 'business-install',
    portal: 'business-general',
    topic: 'Install',
    questions: [
      'How do I install Maze Business?',
      'Where do I download the app?',
      'How do I install on Windows or Android?',
      'Can I add Maze to my phone home screen?',
    ],
    answer:
      'Open Get Maze Apps to download the Android or Windows installers. On Chrome or Edge you can also choose Install App, and on iPhone or iPad Safari use Share, then Add to Home Screen. Download installers only from the official Maze release page.',
    answerSw:
      'Fungua Pata Programu za Maze kupakua vifurushi vya Android au Windows. Kwenye Chrome au Edge unaweza pia kuchagua Sakinisha Programu, na kwenye Safari ya iPhone au iPad tumia Shiriki kisha Ongeza kwenye Skrini ya Nyumbani. Pakua vifurushi kutoka kwenye ukurasa rasmi wa Maze pekee.',
    related: ['business-offline-sync'],
    links: ['shared:downloads'],
  },
  {
    id: 'business-stock-safeguards',
    portal: 'business-general',
    topic: 'Stock visibility',
    questions: [
      'How do I stop overselling online?',
      'Can I hide exact stock counts from shoppers?',
      'Who can see my prices?',
      'What is the stock safety buffer?',
    ],
    answer:
      'Under Commercial Safeguards you can set a Stock Safety Buffer that withholds some units from public display, choose whether shoppers see exact stock or only High, Low or Out of Stock, and set who can see your prices: all of Kenya, a radius, nearby shoppers, or private point-of-sale only.',
    answerSw:
      'Chini ya Ulinzi wa Kibiashara unaweza kuweka Akiba ya Usalama ya Hisa inayozuia baadhi ya vipande visionekane hadharani, kuchagua kama wanunuzi waone hisa kamili au Juu, Chini au Imeisha tu, na kuamua nani anaona bei zako: Kenya nzima, umbali fulani, wanunuzi walio karibu, au kaunta yako pekee.',
    related: ['inventory-add-product'],
    links: ['business:more', 'business:inventory'],
  },
];
