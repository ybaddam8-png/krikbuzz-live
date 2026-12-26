// What this browser remembers for us. A fan can block all site data, and then even reading it throws.
// The page has to work all the same, so it goes on without a memory.

export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Null forgets it. */
export function remember(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* refused, or full */ }
}
