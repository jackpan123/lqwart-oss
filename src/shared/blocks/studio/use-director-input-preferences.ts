'use client';

import { useEffect, useState } from 'react';

import { DEFAULT_SHORTCUTS, parseShortcuts } from './studio-shortcuts';

export function useDirectorInputPreferences() {
  const [preferences, setPreferences] = useState({
    shortcuts: DEFAULT_SHORTCUTS,
    fontSize: 14,
  });
  useEffect(() => {
    const read = () => {
      try {
        const saved = JSON.parse(
          localStorage.getItem('lqwart:director:canvas-preferences') || '{}'
        );
        setPreferences({
          shortcuts: parseShortcuts(saved.shortcuts),
          fontSize:
            saved.inputFontSize === 'small'
              ? 12
              : saved.inputFontSize === 'large'
                ? 16
                : 14,
        });
      } catch {}
    };
    read();
    window.addEventListener('director:canvas-preferences', read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener('director:canvas-preferences', read);
      window.removeEventListener('storage', read);
    };
  }, []);
  return preferences;
}
