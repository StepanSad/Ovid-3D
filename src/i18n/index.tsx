import React, { createContext, useContext, useState } from 'react';
import { en, Messages } from './en';
import { uk } from './uk';

export type Locale = 'uk' | 'en';

export const translations: Record<Locale, Messages> = { uk, en };

export function getMessages(locale: string): Messages {
  if (locale === 'uk') return uk;
  return en;
}

export function detectLocale(): Locale {
  const saved = localStorage.getItem('ovid_locale');
  if (saved === 'uk' || saved === 'en') return saved as Locale;
  const nav = navigator.language?.toLowerCase() || '';
  if (nav.startsWith('uk')) return 'uk';
  return 'en';
}

interface I18nContextType {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: Messages;
}

const I18nContext = createContext<I18nContextType>({
  locale: 'uk',
  setLocale: () => {},
  t: uk,
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<Locale>(detectLocale);

  const setLocale = (newLocale: Locale) => {
    setLocaleState(newLocale);
    localStorage.setItem('ovid_locale', newLocale);
  };

  const t = translations[locale] || uk;

  return (
    <I18nContext.Provider value={{ locale, setLocale, t }}>
      {children}
    </I18nContext.Provider>
  );
};

export const useI18n = () => useContext(I18nContext);
export type { Messages };