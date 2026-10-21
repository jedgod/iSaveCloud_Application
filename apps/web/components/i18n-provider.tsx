'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  DEFAULT_LOCALE,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  createTranslator,
  translateText,
  normalizeLocale,
  type LocaleCode,
  type TranslateFn,
} from '@isavecloud/shared';

const LANGUAGE_EVENT = 'isavecloud:language';

const REGIONAL_TAGS: Record<LocaleCode, string> = {
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  pt: 'pt-BR',
};

type I18nContextValue = {
  locale: LocaleCode;
  /** Full tag as stored, e.g. "en-GB". Use for Intl / date formatting. */
  languageTag: string;
  t: TranslateFn;
  /** Translates an English literal from module-level data; unknown text passes through. */
  tx: <T,>(text: T) => T;
  setLocale: (value: string) => void;
  locales: typeof SUPPORTED_LOCALES;
};

const I18nContext = createContext<I18nContextValue | null>(null);

function readStoredTag(): string {
  try {
    return localStorage.getItem(LANGUAGE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function I18nProvider({children}: {children: React.ReactNode}) {
  // Start from the default so server and first client render match, then
  // pick up the stored preference after hydration.
  const [languageTag, setLanguageTag] = useState(REGIONAL_TAGS[DEFAULT_LOCALE]);

  useEffect(() => {
    const sync = () => {
      const stored = readStoredTag();
      if (stored) setLanguageTag(stored);
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === LANGUAGE_STORAGE_KEY) sync();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(LANGUAGE_EVENT, sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(LANGUAGE_EVENT, sync);
    };
  }, []);

  const locale = normalizeLocale(languageTag);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.locale = languageTag;
  }, [locale, languageTag]);

  const setLocale = useCallback((value: string) => {
    const code = normalizeLocale(value);
    // Keep a regional variant (en-GB) if the caller passed one for this language.
    const tag = value.toLowerCase().startsWith(code) && value.includes('-')
      ? value
      : REGIONAL_TAGS[code];
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, tag);
    } catch {
      // Storage unavailable: still switch for this session.
    }
    setLanguageTag(tag);
    window.dispatchEvent(new Event(LANGUAGE_EVENT));
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      languageTag,
      t: createTranslator(locale),
      tx: <T,>(text: T) => translateText(locale, text),
      setLocale,
      locales: SUPPORTED_LOCALES,
    }),
    [locale, languageTag, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>');
  return ctx;
}
