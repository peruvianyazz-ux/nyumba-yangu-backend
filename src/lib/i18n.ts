import { useCallback } from 'react';
import {
  readMazeUiPreferences,
  saveMazeUiPreferences,
  useMazeUiPreferences,
  type MazeLanguagePreference,
} from './uiPreferences.ts';

export type Lang = MazeLanguagePreference;

export const UI_VOCABULARY_EN = {
  // Preferences panel
  'preferences.title': 'Appearance & language',
  'preferences.description': 'Choose how Maze looks and the language used by supported interface areas.',
  'preferences.theme': 'Appearance',
  'preferences.light': 'Light',
  'preferences.dark': 'Dark',
  'preferences.system': 'Use device setting',
  'preferences.language': 'Language',
  'preferences.english': 'English',
  'preferences.swahili': 'Kiswahili',
  'preferences.note': 'Language preference is saved now. More interface translations will be added progressively.',

  // Global search palette
  'search.title': 'Search Maze',
  'search.description': 'Find a section or action. Search matches names and common terms.',
  'search.placeholder': 'Search sections and actions…',
  'search.empty': 'No matching sections or actions.',
  'search.portal.consumer': 'Household',
  'search.portal.business': 'Business',
  'search.portal.shared': 'Maze',
  'search.portal.cross': 'Workspace',
  'search.footer': 'Use ↑ ↓ to move · Enter to open · Esc to close',
  'search.close': 'Close search',

  // UI-10 Navigation & consumer storefront vocabulary
  'nav.calendar': 'Calendar',
  'nav.purchases': 'Purchases',
  'nav.planner': 'Planner',
  'nav.finance': 'Finance',
  'nav.summary': 'Summary',
  'nav.prices': 'Prices',
  'nav.mall': 'Mall',
  'nav.more': 'More',

  'store.searchPlaceholder': 'Search products, stores, or prices',
  'store.categories': 'Categories',
  'store.allCategories': 'All',
  'store.featuredOffers': 'Featured Offers',
  'store.addToBag': 'Add to bag',
  'store.added': 'Added',
  'store.bag': 'Bag',
  'store.checkout': 'Checkout',
  'store.message': 'Message',
  'store.inStock': 'In Stock',
  'store.fewLeft': 'Few Left',
  'store.outOfStock': 'Out of Stock',
  'store.promo': 'Promo',
  'store.price': 'Price',
  'store.store': 'Store',

  // UI-10B Vocabulary replacements (EN)
  'vocab.accountsReceivable': 'Accounts Receivable (Credit)',
  'vocab.creditDebt': 'Credit (Amount owed)',
  'vocab.debtRepayment': 'Credit repayment',
  'vocab.receivablesEclAging': 'Receivables ECL Aging',
  'vocab.receivablesEclTitle': 'Receivables Expected Credit Loss (ECL Aging)',
  'vocab.receivablesNetRealizable': 'Net Realizable Receivables (ECL Aging)',
  'vocab.receivablesProvisionNote': 'Provision matrix uses ageing bucket rates applied to open credit invoices.',
  'vocab.grossCreditBook': 'Gross Credit Book',
  'vocab.debtCollectionsDesc': 'Customer invoices, credit balances & credit collections',
  'vocab.debtLedgerReadOnly': 'Credit ledger is in read-only mode on the Free tier. You can still collect repayments on existing debts under Credit Accounts; new unpaid credit sales require Starter plan or higher',
  'vocab.downgradedDebtNote': 'Existing SKUs remain sellable & editable and customer credit repayments remain open.',
  'vocab.erpUnlockSubtext': 'Every POS sale, restock, credit repayment, and KRA eTIMS credit note is already posting automatically to your ledger.',
  'vocab.intakeMarketDesc': 'Receive crates and sacks from farmers or wholesale market brokers by Grade 1/2, harvest batch, and freshness window.',
  'vocab.wholesaleMarket': 'Wholesale market',
  'vocab.wholesaleMarketStall': 'Wholesale Market Stall 14',
  'vocab.usedGoodsMarket': 'Used-goods market',
  'vocab.market': 'Market',
  'store.location': 'Location',

  'action.save': 'Save',
  'action.cancel': 'Cancel',
  'action.close': 'Close',
  'action.clear': 'Clear',
  'action.loading': 'Loading',
  'action.retry': 'Retry',

  // Business role sign-in panel (A-3ui)
  'signin.title': 'Staff sign-in',
  'signin.description': 'Enter the company ID and password your IT administrator gave you.',
  'signin.company_id': 'Company ID',
  'signin.password': 'Password',
  'signin.submit': 'Sign in',
  'signin.submitting': 'Checking...',
  'signin.sign_out': 'Sign out of this device',
  'signin.owner_recover': 'Owner: first time, or forgot your ID or password?',
  'signin.unlock.send': 'I am the owner: email me a code',
  'signin.unlock.code': 'Enter the code sent to',
  'signin.unlock.confirm': 'Reopen my sign-in',
  'signin.unlock.done': 'Reopened. Sign in again.',
  'signin.back': 'Back to sign-in',
  'signin.device_option': 'Staff sign-in on this device',
  'signin.device_hint': 'Opens the staff sign-in page. Staff then use their company ID and password.',
  'signin.error.company_id': 'Enter your company ID as XXX-XXX.',
  'signin.error.password': 'Enter your password.',
  'signin.error.generic': 'Company ID or password not recognised. Try again.',
  'signin.error.paused': 'This account is paused. Ask your IT administrator to reopen it.',
  'signin.error.cooldown': 'Too many wrong attempts. Wait a while and try again.',
  'signin.error.contract_ended': 'Your contract has ended. Ask your manager.',
  'signin.error.other': 'Something went wrong. Try again.',

  // Public business page (A-3ui)
  'publicpage.about': 'About',

  // Owner profile page editor (A-3ui)
  'profile.title': 'Company dashboard',
  'profile.description': 'Your staff see this on every company computer. Visitors see it only if you publish the page.',
  'profile.slug': 'Page link name',
  'profile.headline': 'Headline',
  'profile.tagline': 'Tagline',
  'profile.about': 'About',
  'profile.accent': 'Accent colour',
  'profile.surface': 'Background colour',
  'profile.sections': 'Sections to show',
  'profile.public_fields': 'Public fields',
  'profile.published': 'Publish page',
  'profile.save': 'Save page',
  'profile.saving': 'Saving...',
  'profile.saved': 'Page saved.',
  'profile.error.slug_required': 'Choose a web address before publishing.',
  'profile.error.colour': 'Colours must be a hash followed by six hex digits.',
  'profile.section.about': 'About',
  'profile.section.hours': 'Opening hours',
  'profile.section.contact': 'Contact',
  'profile.section.location': 'Location',
  'profile.section.announcements': 'Announcements',
  'profile.section.products': 'Products',
  'profile.section.signin': 'Staff sign-in',
  'profile.field.headline': 'Headline',
  'profile.field.tagline': 'Tagline',
  'profile.field.about': 'About',
  'profile.field.theme': 'Colours',
  'profile.field.sections': 'Sections',
  'public.loading': 'Loading business page...',
  'public.unavailable': 'This business page is not available.',
} as const;

export type I18nKey = keyof typeof UI_VOCABULARY_EN;

export const UI_VOCABULARY_SW: Partial<Record<I18nKey, string>> = {
  // Preferences panel
  'preferences.title': 'Muonekano na lugha',
  'preferences.description': 'Chagua muonekano wa Maze na lugha ya sehemu zinazotafsiriwa.',
  'preferences.theme': 'Muonekano',
  'preferences.light': 'Mwangaza',
  'preferences.dark': 'Giza',
  'preferences.system': 'Tumia mipangilio ya kifaa',
  'preferences.language': 'Lugha',
  'preferences.english': 'Kiingereza',
  'preferences.swahili': 'Kiswahili',
  'preferences.note': 'Chaguo la lugha limehifadhiwa. Tafsiri zaidi zitaongezwa hatua kwa hatua.',

  // Global search palette
  'search.title': 'Tafuta Maze',
  'search.description': 'Tafuta sehemu au kitendo kwa jina au maneno yanayotumika mara nyingi.',
  'search.placeholder': 'Tafuta sehemu na vitendo…',
  'search.empty': 'Hakuna sehemu au kitendo kinacholingana.',
  'search.portal.consumer': 'Nyumbani',
  'search.portal.business': 'Biashara',
  'search.portal.shared': 'Maze',
  'search.portal.cross': 'Nafasi ya kazi',
  'search.footer': 'Tumia ↑ ↓ kuchagua · Enter kufungua · Esc kufunga',
  'search.close': 'Funga utafutaji',

  // UI-10 Navigation & consumer storefront vocabulary
  'nav.calendar': 'Kalenda',
  'nav.purchases': 'Manunuzi',
  'nav.planner': 'Mpangilio',
  'nav.finance': 'Fedha',
  'nav.summary': 'Muhtasari',
  'nav.prices': 'Bei',
  'nav.mall': 'Duka',
  'nav.more': 'Zaidi',

  'store.searchPlaceholder': 'Tafuta bidhaa, maduka, au bei',
  'store.categories': 'Makundi',
  'store.allCategories': 'Zote',
  'store.featuredOffers': 'Ofa Maalum',
  'store.addToBag': 'Ongeza kwenye kikapu',
  'store.added': 'Imeongezwa',
  'store.bag': 'Kikapu',
  'store.checkout': 'Lipa',
  'store.message': 'Ujumbe',
  'store.inStock': 'Ipo',
  'store.fewLeft': 'Zimebaki chache',
  'store.outOfStock': 'Imeisha',
  'store.promo': 'Ofa',
  'store.price': 'Bei',
  'store.store': 'Duka',

  // UI-10B Vocabulary replacements (SW)
  'vocab.accountsReceivable': 'Accounts Receivable (Deni)',
  'vocab.creditDebt': 'Mkopo (Deni)',
  'vocab.debtRepayment': 'Malipo ya Deni',
  'vocab.receivablesEclAging': 'Deni ECL Aging',
  'vocab.receivablesEclTitle': 'Deni Expected Credit Loss (ECL Aging)',
  'vocab.receivablesNetRealizable': 'Deni Net Realizable Receivables (ECL Aging)',
  'vocab.receivablesProvisionNote': 'Jedwali la makadirio linatumia viwango vya muda wa ankara za Deni.',
  'vocab.grossCreditBook': 'Gross Credit Book (Deni)',
  'vocab.debtCollectionsDesc': 'Ankara za wateja, salio la mkopo na ukusanyaji wa Deni',
  'vocab.debtLedgerReadOnly': 'Daftari la Mkopo / Deni liko katika hali ya kusoma pekee kwenye mpango wa bure. Bado unaweza kukusanya malipo ya madeni yaliyopo chini ya Akaunti za Mkopo',
  'vocab.downgradedDebtNote': 'Bidhaa zilizopo zinaendelea kuuzwa na malipo ya Deni ya wateja yanaendelea kupokelewa.',
  'vocab.erpUnlockSubtext': 'Kila mauzo ya POS, ununuzi, malipo ya Deni, na noti ya KRA eTIMS tayari yanaingia kwenye daftari lako.',
  'vocab.intakeMarketDesc': 'Pokea kreti na magunia kutoka kwa wakulima au madalali wa soko la jumla (Marikiti) kwa daraja na ubora.',
  'vocab.wholesaleMarket': 'Soko la jumla (Marikiti)',
  'vocab.wholesaleMarketStall': 'Marikiti Stall 14',
  'vocab.usedGoodsMarket': 'Soko la bidhaa zilizotumika',
  'vocab.market': 'Soko',
  'store.location': 'Eneo',

  'action.save': 'Hifadhi',
  'action.cancel': 'Ghairi',
  'action.close': 'Funga',
  'action.clear': 'Futa',
  'action.loading': 'Inapakia',
  'action.retry': 'Jaribu tena',
};

export interface I18nDictionary<K extends string = I18nKey> {
  en: Record<K, string>;
  sw: Partial<Record<K, string>>;
}

export const DICTIONARY: I18nDictionary<I18nKey> = {
  en: UI_VOCABULARY_EN,
  sw: UI_VOCABULARY_SW,
};

export function translateFromDictionary<K extends string>(
  dictionary: I18nDictionary<K>,
  key: K,
  lang: Lang
): string {
  if (lang === 'sw') {
    const swValue = dictionary.sw[key];
    if (typeof swValue === 'string' && swValue.length > 0) {
      return swValue;
    }
  }
  return dictionary.en[key];
}

export function t(key: I18nKey, lang: Lang = readMazeUiPreferences().language): string {
  return translateFromDictionary(DICTIONARY, key, lang);
}

export function useLang(): {
  lang: Lang;
  setLang: (next: Lang) => void;
  t: (key: I18nKey) => string;
} {
  const [preferences, savePreferences] = useMazeUiPreferences();
  const lang = preferences.language;

  const setLang = useCallback(
    (next: Lang) => {
      savePreferences({ language: next });
    },
    [savePreferences]
  );

  const translate = useCallback((key: I18nKey) => t(key, lang), [lang]);

  return { lang, setLang, t: translate };
}
