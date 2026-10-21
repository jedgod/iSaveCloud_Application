'use client';

import {useEffect} from 'react';

const APPEARANCE_KEY = 'isavecloud.appearance';
const LANGUAGE_KEY = 'isavecloud.language';

export function PreferencesBootstrap() {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      const appearance = localStorage.getItem(APPEARANCE_KEY) || 'system';
      const language = localStorage.getItem(LANGUAGE_KEY) || 'en-US';
      const resolvedAppearance =
        appearance === 'system'
          ? media.matches
            ? 'dark'
            : 'light'
          : appearance;

      document.documentElement.classList.remove('light', 'dark');
      document.documentElement.classList.add(resolvedAppearance);
      document.documentElement.dataset.theme = appearance;
      document.documentElement.lang = language.split('-')[0];
      document.documentElement.dataset.locale = language;
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === APPEARANCE_KEY || event.key === LANGUAGE_KEY) apply();
    };
    const handleSystemTheme = () => {
      if ((localStorage.getItem(APPEARANCE_KEY) || 'system') === 'system') {
        apply();
      }
    };

    apply();
    window.addEventListener('storage', handleStorage);
    media.addEventListener('change', handleSystemTheme);
    return () => {
      window.removeEventListener('storage', handleStorage);
      media.removeEventListener('change', handleSystemTheme);
    };
  }, []);

  return null;
}
