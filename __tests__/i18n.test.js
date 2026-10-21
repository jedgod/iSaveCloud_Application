const {messages, translate, normalizeLocale} = require('../packages/shared/src/i18n');

describe('i18n catalogs', () => {
  const enKeys = Object.keys(messages.en).sort();

  test.each(Object.keys(messages))('%s has exactly the English keys', code => {
    expect(Object.keys(messages[code]).sort()).toEqual(enKeys);
  });

  test('normalizes regional tags and falls back to English', () => {
    expect(normalizeLocale('fr-FR')).toBe('fr');
    expect(normalizeLocale('pt_BR')).toBe('pt');
    expect(normalizeLocale('ja-JP')).toBe('en');
  });

  test('translate falls back to the key when missing', () => {
    expect(translate('de', 'nav.settings')).toBe('Einstellungen');
    expect(translate('de', 'nope.missing')).toBe('nope.missing');
  });
});

describe('i18n usage', () => {
  const fs = require('fs');
  const path = require('path');
  const roots = ['apps/web/app', 'apps/web/components', 'apps/web/features', 'apps/mobile/iSaveCloudApp/src'];

  function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.next')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (/\.tsx?$/.test(entry.name)) out.push(full);
    }
    return out;
  }

  test('every t("key") used in source exists in the English catalog', () => {
    const missing = [];
    for (const root of roots) {
      for (const file of walk(path.join(__dirname, '..', root))) {
        const source = fs.readFileSync(file, 'utf8');
        for (const match of source.matchAll(/\bt\('([A-Za-z0-9_.]+)'\)/g)) {
          if (!(match[1] in messages.en)) missing.push(`${path.relative(process.cwd(), file)}: ${match[1]}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
