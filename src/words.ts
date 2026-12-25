/** "1 run", "2 runs", "3 sixes", "2 catches", "2 boundaries". */
const plural = (word: string) => (/(?:x|ch)$/.test(word) ? `${word}es` : word.endsWith('ry') ? `${word.slice(0, -1)}ies` : `${word}s`);
export const count = (n: number, word: string) => `${n} ${n === 1 ? word : plural(word)}`;
