import en from './locales/en.json';

export type LocaleCode = 'en' | 'es' | 'fr' | 'de' | 'pt';
export type MessageKey = keyof typeof en;
export type TranslateParams = Record<string, string | number>;
export type TranslateFn = (key: MessageKey, params?: TranslateParams) => string;

export declare const DEFAULT_LOCALE: LocaleCode;
export declare const LANGUAGE_STORAGE_KEY: string;
export declare const SUPPORTED_LOCALES: ReadonlyArray<{
  code: LocaleCode;
  label: string;
}>;
export declare const messages: Record<LocaleCode, Record<string, string>>;
export declare function normalizeLocale(input?: string | null): LocaleCode;
export declare function translate(
  locale: string | null | undefined,
  key: MessageKey,
  params?: TranslateParams,
): string;
export declare function translateText<T>(
  locale: string | null | undefined,
  text: T,
): T;
export declare function createTranslator(
  locale: string | null | undefined,
): TranslateFn;
