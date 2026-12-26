// Answers that are the same for every fan are read once and shared. A crowd opening the page
// together then costs one database query, not one each.
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

/** A JSON reply ready to send, turned to text and compressed once. */
export async function pack(body: object) {
  const json = Buffer.from(JSON.stringify(body));
  return { json, gzip: await promisify(gzip)(json) };
}

/**
 * Share one load among everyone who asks while it runs, and for `ttlMs` after. A copy is never kept
 * longer, whatever else fails, so nobody is shown an old score. Failures and nulls are not kept.
 */
export function createCache<T>(ttlMs: number, load: (key: string) => Promise<T>) {
  const held = new Map<string, { at: number; value: Promise<T> }>();
  const get = (key: string): Promise<T> => {
    const kept = held.get(key);
    // Not Date.now(): a clock that is set back would keep an old score for as long as it was set back.
    if (kept && performance.now() - kept.at < ttlMs) return kept.value; // `at` is Infinity while loading
    const entry = { at: Infinity, value: load(key) };
    held.set(key, entry);
    const drop = () => { if (held.get(key) === entry) held.delete(key); };
    entry.value.then(
      // Only its own entry: a newer load may have taken the place of this one
      (value) => { if (value === null) drop(); else entry.at = performance.now(); },
      drop,
    );
    return entry.value;
  };
  /** Throw the copy away, because what it was made from has just changed. */
  const forget = (key: string) => { held.delete(key); };
  return Object.assign(get, { forget });
}
