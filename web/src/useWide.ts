import { useEffect, useState } from 'react';

const WIDE = '(min-width: 1000px)';

/** True on a laptop, where there is room for the chat beside the balls. */
export function useWide() {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const query = matchMedia(WIDE);
    const change = () => setWide(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  return wide;
}
