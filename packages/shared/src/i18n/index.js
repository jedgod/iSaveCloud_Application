const en = require('./locales/en.json');
const es = require('./locales/es.json');
const fr = require('./locales/fr.json');
const de = require('./locales/de.json');
const pt = require('./locales/pt.json');

const DEFAULT_LOCALE = 'en';
const LANGUAGE_STORAGE_KEY = 'isavecloud.language';

const SUPPORTED_LOCALES = [
  {code: 'en', label: 'English'},
  {code: 'es', label: 'Español'},
  {code: 'fr', label: 'Français'},
  {code: 'de', label: 'Deutsch'},
  {code: 'pt', label: 'Português'},
];

const messages = {en, es, fr, de, pt};

// Accepts 'fr', 'fr-FR', 'fr_FR', etc. and returns a supported code.
function normalizeLocale(input) {
  const base = String(input || '')
    .toLowerCase()
    .split(/[-_]/)[0];
  return messages[base] ? base : DEFAULT_LOCALE;
}

function interpolate(template, params) {
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    params[key] === undefined ? match : String(params[key]),
  );
}

// Falls back to English, then to the key itself, so a missing translation
// never renders blank.
function translate(locale, key, params) {
  const code = normalizeLocale(locale);
  const template = messages[code][key] ?? messages[DEFAULT_LOCALE][key] ?? key;
  return interpolate(template, params);
}

// Looks an English string up in the catalog and returns its translation.
// Used for text that lives in module-level data (tab lists, option arrays)
// where a hook-bound t('key') call is not possible. Unknown strings (for
// example values coming from the API) are returned unchanged.
let reverseEn = null;
function translateText(locale, text) {
  if (typeof text !== 'string' || !text) {
    return text;
  }
  const code = normalizeLocale(locale);
  if (code === DEFAULT_LOCALE) {
    return text;
  }
  if (!reverseEn) {
    reverseEn = new Map();
    for (const key of Object.keys(en)) {
      if (!reverseEn.has(en[key])) {
        reverseEn.set(en[key], key);
      }
    }
  }
  const key = reverseEn.get(text);
  return key ? messages[code][key] ?? text : text;
}

function createTranslator(locale) {
  return (key, params) => translate(locale, key, params);
}

module.exports = {
  DEFAULT_LOCALE,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  messages,
  normalizeLocale,
  translate,
  translateText,
  createTranslator,
};
