import React, {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';
import {getLocales} from 'expo-localization';
import * as SecureStore from 'expo-secure-store';
import {
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  createTranslator,
  translateText,
  normalizeLocale,
  type LocaleCode,
  type TranslateFn,
} from '@isavecloud/shared';

type I18nContextValue = {
  locale: LocaleCode;
  t: TranslateFn;
  /** Translates an English literal from module-level data; unknown text passes through. */
  tx: <T,>(text: T) => T;
  setLocale: (value: string) => void;
  locales: typeof SUPPORTED_LOCALES;
};

const I18nContext = createContext<I18nContextValue | null>(null);

function deviceLocale(): LocaleCode {
  return normalizeLocale(getLocales()[0]?.languageTag);
}

export function I18nProvider({children}: {children: React.ReactNode}): React.JSX.Element {
  const [locale, setLocaleState] = useState<LocaleCode>(deviceLocale);

  // A language the user picked in-app wins over the device language.
  useEffect(() => {
    SecureStore.getItemAsync(LANGUAGE_STORAGE_KEY)
      .then(stored => {
        if (stored) setLocaleState(normalizeLocale(stored));
      })
      .catch(() => undefined);
  }, []);

  const setLocale = useCallback((value: string) => {
    const next = normalizeLocale(value);
    setLocaleState(next);
    SecureStore.setItemAsync(LANGUAGE_STORAGE_KEY, next).catch(() => undefined);
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({locale, t: createTranslator(locale), tx: <T,>(text: T) => translateText(locale, text), setLocale, locales: SUPPORTED_LOCALES}),
    [locale, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>');
  return ctx;
}
