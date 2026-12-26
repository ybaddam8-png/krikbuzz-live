import { useState } from 'react';
import { remember } from './storage.js';

const THEMES = ['system', 'light', 'dark'] as const;
type Theme = (typeof THEMES)[number];
const NAMES: Record<Theme, string> = { system: 'Auto', light: 'Light', dark: 'Dark' };

const ICONS: Record<Theme, string> = {
  system: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2v14a7 7 0 0 0 0-14Z',
  light: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM11 1h2v3h-2zM11 20h2v3h-2zM1 11h3v2H1zM20 11h3v2h-3zM4.9 3.5 7 5.6 5.6 7 3.5 4.9zM18.4 17l2.1 2.1-1.4 1.4-2.1-2.1zM3.5 19.1 5.6 17 7 18.4l-2.1 2.1zM17 5.6l2.1-2.1 1.4 1.4L18.4 7z',
  dark: 'M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z',
};

/** Steps through system, light and dark. A line in index.html applies the saved choice before the page is drawn. */
export function ThemeButton() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme as Theme);
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]!;

  function change() {
    remember('theme', next);
    document.documentElement.dataset.theme = next;
    setTheme(next);
  }

  return (
    <button type="button" className="theme" onClick={change} aria-label={`Theme: ${NAMES[theme]}. Change to ${NAMES[next]}.`}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" fillRule="evenodd" aria-hidden><path d={ICONS[theme]} /></svg>
      <span aria-hidden>{NAMES[theme]}</span>
    </button>
  );
}
