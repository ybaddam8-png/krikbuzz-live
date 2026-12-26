/** "1 run", "2 runs", "3 sixes", "2 catches", "2 boundaries". */
export const plural = (word: string) => (/(?:x|ch)$/.test(word) ? `${word}es` : word.endsWith('ry') ? `${word.slice(0, -1)}ies` : `${word}s`);
/** "A", "A and B", "A, B and C". */
export const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');
export const count = (n: number, word: string) => `${n} ${n === 1 ? word : plural(word)}`;
