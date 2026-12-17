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
    <details className="maze-ui-preferences-panel rounded-xl border border-slate-200 bg-white group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-sm font-bold text-slate-900 [&::-webkit-details-marker]:hidden">
        <span>{t.title}</span>
        <span className="text-xs font-medium text-slate-500 group-open:hidden">{preferences.theme} · {preferences.language.toUpperCase()}</span>
        <span className="hidden text-xs text-slate-500 group-open:inline">−</span>
        <span className="text-xs text-slate-500 group-open:hidden">+</span>
      </summary>
      <div className="border-t border-slate-200 p-4 pt-3 space-y-3">
        <p className="text-xs text-slate-500">{t.description}</p>
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-slate-700">{t.theme}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {themeOptions.map(({ value, label, Icon }) => {
            const selected = preferences.theme === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                onClick={() => save({ theme: value })}
                className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  selected
                    ? 'border-[#1F5FCF] bg-blue-50 text-[#1F5FCF]'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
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
        <label htmlFor="maze-language-preference" className="block text-xs font-semibold text-slate-700">{t.language}</label>
        <select
          id="maze-language-preference"
          value={preferences.language}
          onChange={(event) => save({ language: event.target.value as MazeLanguagePreference })}
          className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
        >
          <option value="en">{t.english}</option>
          <option value="sw">{t.swahili}</option>
        </select>
      </div>

        <p className="text-[11px] leading-relaxed text-slate-500">{t.note}</p>
      </div>
    </details>
  );  );
};
