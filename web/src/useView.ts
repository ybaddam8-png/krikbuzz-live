import { useEffect, useState } from 'react';

export const VIEWS = ['Live', 'Play', 'Chat', 'Ask', 'Scorecard'] as const;
export type View = (typeof VIEWS)[number];

const inAddress = (): View => VIEWS.find((v) => location.hash === `#${v.toLowerCase()}`) ?? 'Live';

/**
 * The open tab, kept in the address (#ask), so that a refresh stays on it and Back on a phone returns to Live
 * instead of leaving the site. Leaving Live adds one step to the history, and moving between the other tabs adds none.
 */
export function useView(tabs: readonly View[]): [View, (next: View) => void] {
  const [view, setView] = useState(inAddress);
  const current = tabs.includes(view) ? view : 'Live';

  useEffect(() => {
    history.scrollRestoration = 'manual'; // a tab starts at the top, also when Back opens it
    const follow = () => setView(inAddress());
    addEventListener('popstate', follow);
    return () => removeEventListener('popstate', follow);
  }, []);

  function open(next: View) {
    if (next === current) return;
    const address = next === 'Live' ? location.pathname + location.search : `#${next.toLowerCase()}`;
    if (current === 'Live') history.pushState({ fromLive: true }, '', address);
    else if (next === 'Live' && history.state?.fromLive) history.back();
    else history.replaceState(history.state, '', address);
    setView(next);
  }
  return [current, open];
}
