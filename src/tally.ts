// "Which bowler has gone for the most sixes?", "who faced the fewest balls in the powerplay?", "who has taken 2 or
// more wickets?": the most or the least of one thing, or everyone with so many of it or none. Code reads the question
// word by word, and one word left over means it asks something else, so it is left to the AI.
import { NUMBER_WORDS, toNumber } from './scope.js';
import { formatOvers, type BallEvent } from './scoring.js';
import { count, listed, plural } from './words.js';

const METRICS = {
  // Words for it, in the order they are looked for: "dot balls" before "balls".
  'strike rate': /\bstrike ?rates?\b/, economy: /\beconomy(?: rates?)?\b/, boundaries: /\bboundar(?:y|ies)\b|\bfours and sixes\b/, dots: /\bdot(?:s| balls?)\b/,
  noballs: /\bno ?balls?\b/, wides: /\bwides?\b/, extras: /\bextras?\b/, sixes: /\bsix(?:es)?\b|\bchh?akk?[ae]\b/, fours: /\bfours?\b|\bchauk[ae]\b/,
  singles: /\bsingles?\b/, twos: /\b(?:twos|doubles)\b/, threes: /\bthrees\b/, wickets: /\bwickets?\b/, balls: /\b(?:balls?|deliveries|gend)\b/, overs: /\bovers\b/, runs: /\bruns?\b/,
} as const;
type Metric = keyof typeof METRICS;

export interface Tally {
  of: Metric;
  by: 'batter' | 'bowler' | 'over';
  want: 'most' | 'least' | 'some' | 'none';
  atLeast?: number; // for some: everyone with this many, or with one when left out
}

const RATES: Metric[] = ['strike rate', 'economy'];
const runsIn = (balls: BallEvent[]) => balls.reduce((n, b) => n + b.totalRuns, 0);
const how = (test: (b: BallEvent) => boolean) => (own: BallEvent[]) => own.filter(test).length;
const conceded = (own: BallEvent[]) => own.reduce((n, b) => n + b.batRuns + (b.legal ? 0 : b.extraRuns), 0);
const offBat = (own: BallEvent[]) => own.reduce((n, b) => n + b.batRuns, 0);
const isFaced = (b: BallEvent) => b.extraType !== 'wide';
const HITS = {
  fours: how((b) => b.batRuns === 4), sixes: how((b) => b.batRuns === 6), boundaries: how((b) => b.batRuns === 4 || b.batRuns === 6),
  dots: how((b) => b.legal && b.batRuns === 0), singles: how((b) => b.batRuns === 1), twos: how((b) => b.batRuns === 2), threes: how((b) => b.batRuns === 3),
};
const BOWLED = { wides: how((b) => b.extraType === 'wide'), noballs: how((b) => b.extraType === 'noball') };

/** What each of them has: how it is counted, what they did, and the word for one of it. */
type Counted = [value: (own: BallEvent[]) => number, did: string, one: string];
const OF: Record<Tally['by'], Partial<Record<Metric, Counted>>> = {
  batter: {
    runs: [offBat, 'scored', 'run'], balls: [how(isFaced), 'faced', 'ball'], fours: [HITS.fours, 'hit', 'four'], sixes: [HITS.sixes, 'hit', 'six'],
    boundaries: [HITS.boundaries, 'hit', 'boundary'], dots: [HITS.dots, 'faced', 'dot ball'], singles: [HITS.singles, 'hit', 'single'],
    twos: [HITS.twos, 'hit', 'two'], threes: [HITS.threes, 'hit', 'three'], 'strike rate': [(own) => (offBat(own) * 100) / how(isFaced)(own), '', ''],
  },
  bowler: {
    runs: [conceded, 'conceded', 'run'], balls: [how((b) => b.legal), 'bowled', 'ball'], overs: [how((b) => b.legal), 'bowled', 'over'],
    fours: [HITS.fours, 'been hit for', 'four'], sixes: [HITS.sixes, 'been hit for', 'six'], boundaries: [HITS.boundaries, 'been hit for', 'boundary'],
    dots: [HITS.dots, 'bowled', 'dot ball'], wickets: [how((b) => b.wicket !== null && b.wicket.kind !== 'runout'), 'taken', 'wicket'], // a run-out is not the bowler's
    wides: [BOWLED.wides, 'bowled', 'wide'], noballs: [BOWLED.noballs, 'bowled', 'no-ball'],
    extras: [(own) => own.reduce((n, b) => n + (b.legal ? 0 : b.extraRuns), 0), 'given away', 'extra'], economy: [(own) => (conceded(own) * 6) / how((b) => b.legal)(own), '', ''],
  },
  over: {
    runs: [runsIn, '', 'run'], fours: [HITS.fours, '', 'four'], sixes: [HITS.sixes, '', 'six'], boundaries: [HITS.boundaries, '', 'boundary'], dots: [HITS.dots, '', 'dot ball'],
    wickets: [how((b) => b.wicket !== null), '', 'wicket'], wides: [BOWLED.wides, '', 'wide'], noballs: [BOWLED.noballs, '', 'no-ball'],
    extras: [(own) => own.reduce((n, b) => n + b.extraRuns, 0), '', 'extra'], singles: [HITS.singles, '', 'single'],
  },
};

const MOST = /\b(?:most|highest|maximum|max|sabse (?:zyada|jyada|jada|adhik))\b/g;
const LEAST = /\b(?:least|fewest|lowest|minimum|min|sabse kam)\b/g;
const NONE = /\b(?:(?:has|have|is) (?:not|yet to|still to|never)|(?:hasn|haven) t|yet to|without(?: an?)?|not (?:taken|hit|bowled) any|no(?! ?balls?\b))\b/g;
const N = `(\\d{1,3}|${NUMBER_WORDS.slice(0, 12).join('|')})`;
// "More" is taken out before this reads it, because it is also a surname: "2 or more" arrives as "2 or".
const AT_LEAST: [RegExp, number][] = [
  [new RegExp(`\\b(?:over|than|above|beyond) ${N}\\b`), 1], [new RegExp(`\\b(?:at ?least|minimum) ${N}\\b`), 0],
  [new RegExp(`\\b${N} (?:or(?: above| over)?|plus|and above)(?= |$)`), 0],
  // "Had a six" is no number, but "3 sixes" is.
  [new RegExp(`\\b${N} (?=(?:dot|wicket|run|six|four|boundar|single|two|three|wide|no ?ball|extra|over|ball|chh?akk|chauk))`), 0],
];
const WHOSE: [RegExp, Tally['by']][] = [
  [/\b(?:which|what|kis|kaun ?s[aei]|kons[aei]|how many|any) overs?\b|\bovers (?=with|without|that|had|have|went)/, 'over'],
  [/\b(?:which|what|kis|kaun ?s[aei]|kons[aei]|how many|any)(?: of the)? bowlers?\b|\bbowlers\b/, 'bowler'],
  [/\b(?:which|what|kis|kaun ?s[aei]|kons[aei]|how many|any)(?: of the)? (?:batters?|batsm[ae]n)\b|\b(?:batters|batsmen)\b/, 'batter'],
];
const ANYONE = /\b(?:who(?: all| else)?|(?:individual )?scores|which players?|how many players|kisne|kaun kaun|kaun|kis kis ne|kin logon ne|anyone|anybody)\b/;
const BY_BOWLING = /\b(?:conced\w*|(?:gave|given|gives?|giving)(?: away)?|diy[ae]|leak\w*|went for|gone for|goes for|been hit for|got hit for|been hit|bowl(?:ed|s|ing)?|dal[eiy]a?|daal[ei]|phenk[eia]|taken|took|takes?|picked(?: up)?|liy[ae]|got)\b/;
const BY_BATTING = /\b(?:scor(?:ed?|ing)|ma[dk]e|faced|faces|played|smashed|smacked|struck|run|ran|bana[iy]?[ea]|ma+r[eai]|laga[iy]?[ea]|khel[aei])\b/;
const BOWLERS_OWN: Metric[] = ['wickets', 'wides', 'noballs', 'extras', 'economy', 'overs'];
// What may stand around the words above. Anything else changes the question.
const FILLER = new RegExp(`\\b(?:${`
  the a an of in for by off from has have had is s are was were been be being did does do so far till yet this match game today now ever at all with
  he they them his their got get gets getting hit hits hitting went gone goes up batting batter hai hain he ho hue hua huye ne ko ka ki ke se me mein raha rahe rahi tak ab abhi any one ones more than
  come came fell fallen lage lagi laga aaye aaya aayi bane bana gire gira pade
`.trim().split(/\s+/).join('|')})\\b`, 'g');

const SAME_AS: [RegExp, string][] = [
  [/\b(?:what (?:is |was |s )?)?(?:the )?lowest (?:individual |personal )?score(?: (?:by|from) (?:a |an |any )?(?:batter|batsman|player))?\b/, 'who least runs'],
  [/\b(\d|three|four|five|six) ?(?:wickets? hauls?|fers?|for)\b(?! \d)/, 'who $1 or wickets'],
  [/\b(?:bowled|finished|completed|done)(?: with)? (?:all )?(?:his |their |the |of |a )*(?:full |entire |whole |complete )?(?:quota|spell|4 overs|four overs)(?: of overs)?\b|\b(?:finished|completed) (?:all )?(?:his |their )(?:overs)\b/, 'bowled 4 or overs'],
  [/\b(?:who (?:is |was |s )?)?(?:the )?(?:top|highest|leading|best) (?:run )?(?:scorer|batter|batsman)\b/, 'who most runs'],
  [/\b(?:who (?:is |was |s )?)?(?:the )?(?:(?:best|top|leading) bowler|(?:top|leading|highest) wicket ?taker)\b/, 'which bowler most wickets'],
  [/\b(?:most economical|best economy)\b/, 'lowest economy'], [/\b(?:least economical|most expensive|worst economy)\b/, 'highest economy'],
  [/\bbest strike rate\b/, 'highest strike rate'], [/\bworst strike rate\b/, 'lowest strike rate'],
];

/** Reads such a question, with every team and name already taken out, or gives null when a word is left over. */
export function readTally(shape: string): Tally | null {
  let text = ` ${shape} `;
  const take = (pattern: RegExp) => {
    const found = new RegExp(pattern.source).exec(text);
    if (found) text = text.replace(new RegExp(pattern.source, 'g'), ' ');
    return found;
  };
  if (/\b(?:slowest|quickest|fastest) (?:batter|batsman|scorer|scoring)\b|\b(?:scoring|batting|scored|batted) (?:the )?(?:most slowly|slowest)\b/.test(text)) {
    return /slow/.test(text) && !text.replace(/\b(?:slowest|most slowly|scorer|batsman|scoring|scored|batted|who)\b/g, ' ').replace(FILLER, ' ').trim() ? { of: 'strike rate', by: 'batter', want: 'least' } : null;
  }
  // "Economical" is the wrong way round: the most economical bowler has the lowest rate.
  for (const [said, meant] of SAME_AS) text = text.replace(said, meant);
  const floor = AT_LEAST.map(([pattern, more]) => [take(pattern)?.[1], more] as const).find(([n]) => n); // before "least" is read
  const by = WHOSE.find(([pattern]) => take(pattern))?.[1];
  const want = [take(MOST) && 'most', take(LEAST) && 'least', take(NONE) && 'none'].filter(Boolean) as Tally['want'][];
  if (want.length + (floor ? 1 : 0) > 1) return null;
  const isRate = METRICS['strike rate'].test(text) || METRICS.economy.test(text);
  if (!by && !take(ANYONE) && want[0] !== 'most' && !(isRate && want.length)) return null; // "most sixes in the powerplay" leaves out the who
  // "The highest six" is about how far it went, which no ball records.
  if (/\b(?:highest|lowest)\b/.test(shape) && /\b(?:six|four|boundary|single)\b/.test(text)) return null;
  const metrics = (Object.keys(METRICS) as Metric[]).filter((metric) => take(METRICS[metric]));
  if (metrics.length > 1) return null;
  const isBowling = BY_BOWLING.test(text);
  const isBatting = BY_BATTING.test(text);
  if (isBowling && isBatting) return null;
  // "Who has scored more than 20", "who has 50 plus", "how many overs went for 10 or more" and "who has scored the most" are about runs.
  const of = metrics[0] ?? (want.length && isBatting && by !== 'over' ? 'runs' : floor && (isBatting || (by === 'over' && isBowling) || (!by && toNumber(floor[0]!) >= 10)) ? 'runs' : undefined);
  if (!of) return null;
  const whose = by ?? (BOWLERS_OWN.includes(of) || isBowling ? 'bowler' : 'batter');
  if ((whose === 'batter' && isBowling && !/\b(?:got|taken|took|takes?)\b/.test(text)) || (whose === 'bowler' && isBatting)) return null;
  // "Which bowler has hit the most sixes" is about batting.
  if (whose === 'bowler' && /\bhit\b/.test(text.replace(/\b(?:been|got|gets?) hit\b/, ' '))) return null;
  if (take(BY_BOWLING) || take(BY_BATTING)) take(/\bfor\b/);
  if (text.replace(FILLER, ' ').trim() || !OF[whose][of]) return null;
  if (RATES.includes(of) && !['most', 'least'].includes(want[0]!)) return null;
  const isAlways = whose === 'over' ? of === 'runs' : ['runs', 'balls', 'overs'].includes(of); // everyone has some of these
  if (!want.length && isAlways && !floor) return null;
  const atLeast = floor ? toNumber(floor[0]!) + floor[1] : undefined;
  return { of, by: whose, want: want[0] ?? 'some', ...(atLeast && atLeast > 1 ? { atLeast } : {}) };
}

const LEAST_BALLS = 6; // fewer than this and a rate says little

/** `balls` are the ones asked about, and `where` says which they are. */
export function tallyAnswer({ of, by, want, atLeast = 1 }: Tally, balls: BallEvent[], where: string): { answer: string; balls: BallEvent[] } {
  const [value, did, one] = OF[by][of]!;
  const isRate = RATES.includes(of);
  const groups = new Map<string, BallEvent[]>();
  for (const b of balls) {
    const key = by === 'over' ? `${b.innings}.${b.over}` : by === 'bowler' ? b.bowler : b.striker;
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }
  const all = [...groups].map(([name, own]) => ({ name, own, n: 0 })).filter(({ own }) => {
    if (by === 'over') return want === 'most' || want === 'some' || own.at(-1)!.overComplete; // an over still going on is not a cheap one
    const size = how(by === 'batter' ? isFaced : (b) => b.legal)(own);
    return size >= (isRate ? LEAST_BALLS : 1);
  });
  for (const each of all) each.n = value(each.own);
  if (!all.length) return { answer: isRate ? `Nobody has ${by === 'batter' ? 'faced' : 'bowled'} ${LEAST_BALLS} balls yet, so there is nothing to compare.` : `No ${by === 'over' ? 'whole over' : 'ball'} has been bowled yet.`, balls: [] };
  const has = (names: string[]) => (names.length === 1 ? 'has' : 'have');
  const some = `${/^[aeiou]/.test(one) ? 'an' : 'a'} ${one}`;
  const unit = of === 'overs' ? 6 : 1; // overs are counted in balls
  const show = (n: number) => (of === 'overs' ? formatOvers(n) : `${n}`);

  if (want === 'some' || want === 'none') {
    const found = all.filter((x) => (want === 'some' ? x.n >= atLeast * unit : x.n === 0)).toSorted((a, b) => (by === 'over' ? 0 : b.n - a.n));
    const what = atLeast > 1 ? `${atLeast} or more ${plural(one)}` : some;
    if (by === 'over') {
      const had = want === 'some' ? 'had' : 'did not have';
      if (!found.length) return { answer: `${want === 'some' ? 'No over' : 'Every whole over'} ${want === 'some' ? '' : 'so far '}had ${what} ${where}.`.replace(/ {2}/, ' '), balls: [] };
      const sides = Object.values(Object.groupBy(found, (x) => x.own[0]!.battingTeam)) as (typeof found)[];
      const named = sides.map((side) => `${listed(side.map((x) => `${x.own[0]!.over + 1}${want === 'some' && (one === 'run' || atLeast > 1) ? ` (${x.n})` : ''}`))}${sides.length > 1 || !/ innings/.test(where) ? ` of the ${side[0]!.own[0]!.battingTeam} innings` : ''}`);
      return { answer: `${count(found.length, 'over')} ${had} ${what} ${where}: over ${named.join(', and over ')}.`, balls: found.flatMap((x) => (want === 'some' && one !== 'run' ? x.own.filter((b) => value([b]) > 0) : x.own)) };
    }
    const names = found.map((x) => x.name);
    if (!names.length) return { answer: want === 'some' ? `No ${by} has ${did} ${what} ${where}.` : `Every ${by} has ${did} ${some} ${where}.`, balls: [] };
    const people = count(names.length, by);
    if (want === 'some') return { answer: `${people} ${has(names)} ${did} ${what} ${where}: ${listed(found.map((x) => `${x.name} ${show(x.n)}`))}.`, balls: found.flatMap((x) => x.own.filter((b) => value([b]) > 0)) };
    const said = found.map((x) => (by === 'bowler' ? `${x.name} (${count(conceded(x.own), 'run')} in ${formatOvers(how((b) => b.legal)(x.own))} overs)` : `${x.name} (${count(offBat(x.own), 'run')} off ${count(how(isFaced)(x.own), 'ball')})`));
    return { answer: `${people} ${has(names)} not ${did} ${some} ${where}: ${listed(said)}.`, balls: found.flatMap((x) => x.own) };
  }

  const best = (want === 'most' ? Math.max : Math.min)(...all.map((x) => x.n));
  const found = all.filter((x) => x.n === best);
  if (want === 'most' && !best) return { answer: `There ${one === 'run' ? 'have been no runs' : `has been no ${one}`} ${where}.`, balls: [] };
  const shown = found.length > 4 ? found.slice(0, 3) : found;
  const rest = found.length - shown.length;
  const own = found.flatMap((x) => x.own);
  if (by === 'over') {
    const [first, ...others] = found;
    const { over, battingTeam, bowler } = first!.own[0]!;
    return { answer: `Over ${over + 1} of the ${battingTeam} innings had the ${want === 'most' ? 'most' : 'fewest'} ${plural(one)}: ${best}, with ${bowler} bowling.${others.length ? ` ${count(others.length, 'other over')} had as ${want === 'most' ? 'many' : 'few'}.` : ''}`, balls: first!.own };
  }
  const names = [...shown.map((x) => x.name), ...(rest ? [`${rest} others`] : [])];
  if (isRate) {
    const figures = shown.length > 1 ? '' : by === 'batter' ? `, with ${count(offBat(own), 'run')} off ${count(how(isFaced)(own), 'ball')}` : `, with ${count(conceded(own), 'run')} in ${formatOvers(how((b) => b.legal)(own))} overs`;
    return { answer: `${listed(names)} ${has(names)} the ${want === 'most' ? 'highest' : 'lowest'} ${of} ${where}: ${best.toFixed(2)}${figures}. Only ${by}s who have ${by === 'batter' ? 'faced' : 'bowled'} at least ${LEAST_BALLS} balls count.`, balls: own };
  }
  const inOvers = by === 'bowler' && of === 'runs' && found.length === 1 ? ` in ${formatOvers(how((b) => b.legal)(own))} overs` : '';
  return { answer: `${listed(names)} ${has(names)} ${did} the ${want === 'most' ? 'most' : 'fewest'} ${plural(one)} ${where}: ${show(best)}${inOvers}${names.length > 1 ? ' each' : ''}.`, balls: own };
}
