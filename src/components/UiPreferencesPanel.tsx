import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useMazeUiPreferences, type MazeLanguagePreference, type MazeThemePreference } from '../lib/uiPreferences.ts';

const copy = {
  en: {
    title: 'Appearance & language',
    description: 'Choose how Maze looks and the language used by supported interface areas.',
    theme: 'Appearance',
    light: 'Light',
    dark: 'Dark',
    system: 'Use device setting',
    language: 'Language',
    english: 'English',
    swahili: 'Kiswahili',
    note: 'Language preference is saved now. More interface translations will be added progressively.',
  },
  sw: {
    title: 'Muonekano na lugha',
    description: 'Chagua muonekano wa Maze na lugha ya sehemu zinazotafsiriwa.',
    theme: 'Muonekano',
    light: 'Mwangaza',
    dark: 'Giza',
    system: 'Tumia mipangilio ya kifaa',
    language: 'Lugha',
    english: 'Kiingereza',
    swahili: 'Kiswahili',
    note: 'Chaguo la lugha limehifadhiwa. Tafsiri zaidi zitaongezwa hatua kwa hatua.',
  },
} as const;

export const UiPreferencesPanel: React.FC = () => {
  const [preferences, save] = useMazeUiPreferences();
  const t = copy[preferences.language];

  const themeOptions: { value: MazeThemePreference; label: string; Icon: typeof Sun }[] = [
    { value: 'light', label: t.light, Icon: Sun },
    { value: 'dark', label: t.dark, Icon: Moon },
    { value: 'system', label: t.system, Icon: Monitor },
  ];

  return (
    <details className="maze-ui-preferences-panel rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-sm font-bold text-[#141414] dark:text-white [&::-webkit-details-marker]:hidden">
        <span>{t.title}</span>
        <span className="flex items-center gap-2 text-xs font-medium text-[#7A7A7E] dark:text-[#B4B4BA]">
          <span className="capitalize group-open:hidden">
            {preferences.theme} · {preferences.language.toUpperCase()}
          </span>
          <span className="text-sm font-semibold group-open:hidden">+</span>
          <span className="hidden text-sm font-semibold group-open:inline">−</span>
        </span>
      </summary>
      <div className="border-t border-[#E5E5E7] dark:border-[#2C2C2E] p-4 pt-3 space-y-3">
        <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA]">{t.description}</p>
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-[#141414] dark:text-white">{t.theme}</legend>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {themeOptions.map(({ value, label, Icon }) => {
              const selected = preferences.theme === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => save({ theme: value })}
                  className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141414] dark:focus-visible:outline-white ${
                    selected
                      ? 'border-[#141414] bg-[#141414] text-white dark:border-white dark:bg-white dark:text-black'
                      : 'border-[#E5E5E7] bg-[#F0F0F2] text-[#141414] hover:bg-[#E5E5E7] dark:border-[#2C2C2E] dark:bg-[#141414] dark:text-white dark:hover:bg-[#1C1C1E]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="space-y-2">
          <label htmlFor="maze-language-preference" className="block text-xs font-semibold text-[#141414] dark:text-white">{t.language}</label>
          <select
            id="maze-language-preference"
            value={preferences.language}
            onChange={(event) => save({ language: event.target.value as MazeLanguagePreference })}
            className="min-h-10 w-full rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F0F0F2] dark:bg-[#141414] px-3 py-2 text-sm text-[#141414] dark:text-white"
          >
            <option value="en">{t.english}</option>
            <option value="sw">{t.swahili}</option>
          </select>
        </div>

        <p className="text-[11px] leading-relaxed text-[#7A7A7E] dark:text-[#B4B4BA]">{t.note}</p>
      </div>
    </details>
  );
};
