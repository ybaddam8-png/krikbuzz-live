import { setImmediate } from 'node:timers/promises';
import type pg from 'pg';
import { z } from 'zod';
import type { Llm } from './llm.js';
import { FAR, nextBall, OFF_SIDE, PLACES, type Play } from './play.js';
import { buildScorecard, type BallEvent, type MatchState } from './scoring.js';
import { TEAMS } from './teams.js';
import { markedLines, unmarked } from './voice.js';

const PLAN_AHEAD = 200; // balls. A call covers about 140 new ones, so the 32,000 balls of a day take about 225 calls
const REFILL_BELOW = 60; // ask for more when any of the next 60 balls has no line yet
const REFUSED_RUN = 10; // this many balls in a row with no true line means the reply went wrong, not the lines

// ---------- One ball ----------

const DISMISSAL = {
  bowled: 'bowled', lbw: 'lbw', caught: 'caught by', stumped: 'stumped by', runout: 'run out by',
} as const;

/** What happened, in words. */
export function describeBall(b: BallEvent): string {
  if (b.wicket) return `OUT, ${DISMISSAL[b.wicket.kind]}${b.wicket.fielder ? ` ${b.wicket.fielder}` : ''}`;
  const runs = b.batRuns === 6 ? 'SIX' : b.batRuns === 4 ? 'FOUR' : b.batRuns === 0 ? 'no run' : `${b.batRuns} run${b.batRuns > 1 ? 's' : ''}`;
  if (b.extraType === 'wide') return 'wide';
  if (b.extraType === 'noball') return b.batRuns ? `no-ball, and ${runs} off the bat` : 'no-ball';
  if (b.extraType) return b.extraType === 'bye' ? '1 bye' : '1 leg-bye';
  return runs;
}

const BALL = { yorker: 'a yorker', full: 'a full ball', 'good length': 'a good length ball', short: 'a short ball' } as const;
const SHOT = {
  drive: 'driven', pull: 'pulled', cut: 'cut', flick: 'flicked', sweep: 'swept', defend: 'defended', leave: 'left alone',
} as const;

/** What the bat did, such as "driven past long on". Null when the bat played no part. */
function describeShot(b: BallEvent): string | null {
  if (!b.play?.shot) return null;
  const { shot, place } = b.play;
  const towards = b.batRuns === 6 ? 'over' : b.batRuns === 4 ? 'past' : 'to';
  return place ? `${SHOT[shot]} ${towards} ${place}` : SHOT[shot];
}
const stoppedBy = (b: BallEvent) => (b.wicket ? null : b.play?.fielder ?? null);

/** How it was bowled and hit. Empty for a wide, and for balls stored before plays were. */
export function describePlay(b: BallEvent): string {
  if (!b.play?.length) return '';
  const fielder = stoppedBy(b);
  return [BALL[b.play.length], describeShot(b), fielder && `fielded by ${fielder}`].filter(Boolean).join(', ');
}

const surname = (name: string) => name.split(' ').at(-1)!;
const cap = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/** Two balls with the same facts deserve the same line. Anything else must not share one. */
export const ballFacts = (b: BallEvent) =>
  [b.bowler, b.striker, describeBall(b), describePlay(b), b.freeHit, b.score.runs, b.score.wickets, b.score.overs].join('|');

const KEEPERS = TEAMS.map((t) => t.players[0]!);
const NAME_PARTS = new Set(TEAMS.flatMap((t) => t.players).flatMap((p) => p.toLowerCase().split(' ')));

const mentionsOthers = (line: string, allowed: string) => {
  const ok = new Set(allowed.toLowerCase().split(/[^\p{L}]+/u));
  // Only with a capital letter: "once more" is not the player More.
  return line.split(/[^\p{L}]+/u).some((word) => /^\p{Lu}/u.test(word) && NAME_PARTS.has(word.toLowerCase()) && !ok.has(word.toLowerCase()));
};

const BATS = /^(faces|facing|takes (a|one|two|three)|(runs?|scampers|jogs)\b(?! (in|up)\b)|drives|pulls|cuts|flicks|sweeps|defends|blocks|hits|smashes|launches|nudges|pushes|taps|str(ikes|uck) (it|hard)|slams|cracks|swings|connects)\b/i;

/** True if the bowler or a fielder is said to bat. Seen live: "<bowler> and <batter> complete a single". */
function otherBats(line: string, b: BallEvent): boolean {
  return [b.bowler, b.play?.fielder, b.wicket?.fielder].filter((name) => name != null).some((name) => {
    const surname = name.split(' ').at(-1)!;
    const at = line.indexOf(surname);
    return at >= 0 && (BATS.test(line.slice(at + surname.length).trim()) || /\b(combine|complete)\b/i.test(line));
  });
}

const PLACE_NAMES = new RegExp(`\\b(${PLACES.toSorted((a, b) => b.length - a.length).join('|')})\\b`, 'g');

/** Every place named must be where the ball went. "Cover" is also true of deep cover, but not the reverse. */
function placesAreTrue(line: string, b: BallEvent): boolean {
  const said = line.toLowerCase().replace(/\bmid[ -]?(wicket|on|off)\b/g, 'mid-$1').replace(/\blong-(on|off)\b/g, 'long $1')
    .replace(/\bcovers\b/g, 'cover').match(PLACE_NAMES) ?? [];
  return said.every((place) => b.play?.place?.endsWith(place));
}

// Words the AI adds only to make a line longer, such as "defends to mid-off area here".
const PADDED = /\b(now|today|tonight|folks|indeed|here|area|region|to total|(a|the|driven) (full|short)|(past|to|at)( the)? (fine|(deep )?square|deep))[.!]?$|\b(to|past|over|at) (long(?! (on|off|leg|way))|mid(?![ -](on|off|wicket)))\b|\bfront leg\b|\bto pavilion\b|(?<=[a-z] )[A-Z][a-z]+ fielder\b|\b(bowling|batting|fielding) (effort|display|result|side|unit)\b|\bfor (batting|bowling)\b|\b[Tt]he result (is|was)\b|\b(zero|[Nn]o) runs (are|were|is|made|scored|taken)\b|\b[Rr]uns? (is |are |was |were )?(scored|secured|earned|added|taken)\b|\bto the total\b|\b(zero|no) (reward|score)\b|\bfielding duties\b|\bsignals? extras\b|\b(batter|batsman|bowler|fielder) (?=[A-Z])/;

const lengthIs = (length: Play['length']) => (b: BallEvent) => b.play?.length === length;
const shotIs = (shot: Play['shot']) => (b: BallEvent) => b.play?.shot === shot;
const placeIs = (test: (place: string) => boolean) => (b: BallEvent) => !!b.play?.place && test(b.play.place);
/** Runs the batters ran. An odd number swaps them. */
const runsRun = (b: BallEvent) => b.batRuns + (b.extraType === 'bye' || b.extraType === 'legbye' ? b.extraRuns : 0);

// Words that claim a fact, and when that claim is true.
const CLAIMS: [RegExp, (b: BallEvent) => boolean][] = [
  [/\b(four|fours)\b/i, (b) => b.batRuns === 4],
  [/\b(six|sixes|maximum)\b/i, (b) => b.batRuns === 6],
  [/\b(boundary|rope|ropes)\b/i, (b) => b.batRuns >= 4],
  [/\b(two|couple|pair|double|brace)\b/i, (b) => b.batRuns === 2],
  [/\b(three|triple)\b/i, (b) => b.batRuns === 3],
  [/\b(single)\b/i, (b) => b.batRuns === 1],
  [/(?<!\b(den(y|ies|ied|ying)|sav(e|es|ed|ing)|prevent(s|ed|ing)?|stop(s|ped|ping)?|without|not)( \w+){0,3} )\b(a|one) run\b/i, (b) => b.totalRuns === 1],
  [/\bfor (?:just |only )?(?:one|a single)\b/i, (b) => b.batRuns === 1 || b.totalRuns === 1],
  [/\bno runs?\b/i, (b) => b.totalRuns === 0],
  [/\bleg[- ]?byes?\b/i, (b) => b.extraType === 'legbye'],
  [/(?<!\bleg[- ])\bbyes?\b/i, (b) => b.extraType === 'bye'],
  [/\b(five|seven|eight|nine|ten|fifty|hundred|century|hat-trick)\b/i, () => false],
  [/\b(out|(?<!mid[ -])wicket|departs|dismissed)\b/i, (b) => b.wicket !== null],
  [/\b(caught|catch|holed out|holes out|hands|snare[sd]?|snaffle[sd]?|pouche[sd]|grab(s|bed)?|holds? on(to)?|held|clings?)\b/i, (b) => b.wicket?.kind === 'caught'],
  [/\b(bowled|castled)\b/i, (b) => b.wicket?.kind === 'bowled'],
  [/\b(lbw|leg before|plumb)\b/i, (b) => b.wicket?.kind === 'lbw'],
  [/\bstumped\b/i, (b) => b.wicket?.kind === 'stumped'],
  [/\brun[- ]?out\b/i, (b) => b.wicket?.kind === 'runout'],
  [/\bwide\b/i, (b) => b.extraType === 'wide'],
  [/\bno-?\s?ball\b/i, (b) => b.extraType === 'noball'],
  [/\bfree hit\b/i, (b) => b.freeHit || b.extraType === 'noball'],
  [/\bdot\b/i, (b) => b.totalRuns === 0 && !b.wicket],
  [/\bstands\b/i, (b) => b.batRuns === 6],
  [/\b(stumps|timber)\b/i, (b) => b.wicket?.kind === 'bowled'],
  // How it was bowled and hit. A ball stored without a play supports none of these.
  [/\byorker\b/i, lengthIs('yorker')],
  [/\bfull\b/i, lengthIs('full')],
  [/\bshort\b/i, lengthIs('short')],
  [/\bgood[- ]length\b/i, lengthIs('good length')],
  [/\b(drives?|drove|driven|driving)\b/i, shotIs('drive')],
  [/\b(pulls?|pulled|pulling)\b/i, shotIs('pull')],
  [/\b(cuts?|cutting)\b/i, shotIs('cut')],
  [/\b(flicks?|flicked|flicking)\b/i, shotIs('flick')],
  [/\b(sweeps?|swept|sweeping)\b/i, shotIs('sweep')],
  [/\b(block(s|ed)?|defen[cds]\w*)\b/i, shotIs('defend')],
  [/\b(leaves?|left alone|leaving|shoulders arms)\b/i, shotIs('leave')],
  [/\bpush(es|ed)?\b/i, (b) => !['pull', 'cut', 'sweep'].includes(b.play?.shot ?? '')],
  [/\bstroke\b/i, (b) => !!b.play?.shot && b.play.shot !== 'leave'],
  [/\b(miss(es|ed)?|beaten|beats)\b/i, (b) => !!b.play?.length && !b.play.shot],
  [/\b(finds?|finding|found|reach(es)?|beats?) (nobody|no one)\b|\b(unoccupied|vacant)\b/i, (b) => b.batRuns >= 4],
  [/\b(?:the |inner )(?:ring|circle|infield)\b/i, placeIs((place) => !FAR.has(place))],
  [/\b(?:the|run|this) chase\b/i, (b) => b.innings === 2],
  [/\b(?:wins?|winning|victory)\b/i, (b) => b.matchComplete],
  [/\b(keeper|gloves|behind)\b/i, (b) => b.extraType === 'bye' || b.play?.shot === 'leave' || KEEPERS.includes(b.play?.fielder ?? b.wicket?.fielder ?? '')],
  // Where it went. The names of the places are checked by placesAreTrue().
  [/\bthe deep\b/i, placeIs((place) => FAR.has(place))],
  [/\bdown the ground\b/i, placeIs((place) => /^(long|mid)[ -](on|off)$/.test(place))],
  [/\boff[- ]?side\b/i, placeIs((place) => OFF_SIDE.has(place))],
  [/\b(leg|on)[- ]?side\b/i, placeIs((place) => !OFF_SIDE.has(place))],
  [/\bgaps?\b/i, (b) => b.batRuns >= 4],
  // Who is facing next.
  [/\b(keep|retain|hold|farm)(s|ing)?( on to)?( the)? strike\b/i, (b) => !b.wicket && runsRun(b) % 2 === (b.overComplete ? 1 : 0)],
  [/\b(rotat\w+|swap\w*|chang\w+)( the)? (strike|ends)\b/i, (b) => runsRun(b) % 2 === 1],
  [/\boff strike\b/i, (b) => runsRun(b) % 2 === 1 && !b.overComplete],
  [/\boverstep\w*/i, (b) => b.extraType === 'noball'],
  // The AI is told what happened, and may still say more than that, or the opposite.
  [/\b(over|clear(s|ed)?|beyond)( the)? (ropes?|fence|boundary)\b|\bcarries all the way\b/i, (b) => b.batRuns === 6],
  [/\b(along the (ground|grass|carpet)|bounces?)\b/i, (b) => b.batRuns !== 6 && !b.wicket],
  [/\bin the air\b/i, (b) => b.batRuns === 6 || b.wicket?.kind === 'caught'],
  [/\bputs? (it|that|this)( one)? away\b/i, (b) => b.batRuns >= 4],
  [/\b([Ff]or|runs?|wants?) (a )?(second|third|more)\b|\b[Tt]urns? down\b/, (b) => b.batRuns === 2 || b.batRuns === 3], // no /i: More is a player
  [/\b(heads?|headed|comes?|came|turns?|turned|races?|raced) back for\b/i, (b) => b.batRuns === 2 || b.batRuns === 3], // "heads back for one more" on a single
  [/\b(misfields?|fumbl\w*|spills?|spilled|puts? (it|him) down|through his (legs|fingers)|lets? it (through|past|go through))\b/i, shotIs('leave')],
  [/\b(stunner|screamer|blinder)\b/i, (b) => b.wicket?.kind !== 'caught'],
  [/\b(surviv\w*|not out|reprieve|(second|another) (chance|life)|safe and sound|gets? away with it|close call)\b/i, () => false],
  // The data never says any of these.
  [/\b(div(e|es|ed|ing)|slid(e|es|ing)|sprawl\w*|leap(s|t|ing)?|juggl\w*|one-handed|width|late|again|another (wide|four|six|boundary|wicket|single|one|run|dot|yorker|short|full|good|drive|pull|cut|flick|sweep|bye|leg-bye|no-ball)|corner|points|appeals?|review(s|ed)?|final|slow(er)?)\b/i, () => false],
  [/\b(pads?|knee roll|glove|helmet|got a bat on|missing leg|across the line|for pace|plays on|loses his grip|loft\w*|second attempt|running catch|sent back|(first|second|third|fourth|best) of the (day|match|night|innings))\b/i, () => false],
  [/\brocks? back\b|\b(fir|hurl)(es?|ing) (it |that |one )?in\b|\blos(es?|ing) (his|her|the) line\b/i, () => false],
  [/\b(steam|charge|thunder)(s|ing)? in\b|\b(brief|maximus|pierced)\b|\b(?!(to|on|after|re|awk)wards?\b)\w+wards?\b/i, () => false],
  [/\b(outside|wide of|down)( the)? (off|leg)\b|\bnew (batter|batsman|man)\b/i, () => false],
  [/\b((?<!good[- ])length|bouncer|full toss|slower ball|googly|swing|seam|spin|(off|leg|middle) stump|stump|edged?|edges|turf|flat)\b/i, () => false],
  [/\b(bad|poor|loose) (shot|ball|stroke)\b|\bstrike back\b/i, () => false],
  [/\b(swinging|spinning|seaming|nicks?|nicked|ski(er|ed)|err|tally|tramlines|mistim\w*|helpless|erred|dead end|off the (toes|pads|hips?))\b/i, () => false],
  // Not English, or not about runs: "the second was ever in doubt", and a pair is two ducks.
  [/\b(?:is|was|were|are) ever\b|\b(?:brace|pair)\b/i, () => false],
  [/\bextras?\b/i, (b) => b.extraType !== null],
  [/\bpa(?:ys?|id) the (?:price|penalty)\b|\bwalk(?:s|ed|ing)? off\b/i, (b) => b.wicket !== null], // said of a batter who had just hit a four
  // The bowler is never the one who stops it, and does not bowl to a fielding place.
  [/\bbowler\b[^.,]*\b(mops?|fields?|collects?|gathers?|stops?|retrieves?|picks?|intercepts?|cleans?)\b/i, () => false],
  [/\b(fires?|hurls?) (it |this |that |one )?(in |down )?(at|to|towards?) (mid|cover|point|gully|square|fine|long|third|deep)\b/i, () => false],
  [/\b(hooks?|hooked|glances?|glanced|scoops?|scooped|reverse|direct hit|quick feet|footwork)\b/i, () => false],
  [/\b(slips?|extra cover|silly|backward|cow corner|tiers?|roof|down (the )?leg)\b/i, () => false],
  [/\b(spell|first ball|last ball|maiden|crowd|off the mark|duck|milestone|partnership|in a row|consecutive|back[- ]to[- ]back|drop(s|ped))\b/i, () => false],
];

/** Accept an AI line only if everything it claims is in the ball data. */
export function isGrounded(line: string, b: BallEvent): boolean {
  return line.length >= 5 && line.length <= 160
    && !/[\d[\]]/.test(line) && !PADDED.test(line)
    && !mentionsOthers(line, `${b.bowler} ${b.striker} ${b.wicket?.fielder ?? ''} ${b.play?.fielder ?? ''}`)
    && !otherBats(line, b) && placesAreTrue(line, b)
    && CLAIMS.every(([word, isTrue]) => !word.test(line) || isTrue(b));
}

// Wording of a report and not of a voice. Read in the trials: "flicked for one", "driven to long on once", "resulting in a dot".
const REPORT = /^(\w+! )?(Driv|Pull|Cutt|Flick|Sweep|Defend|Block|Turn|Watch|Push|Leav|Miss)ing\b|\b(result(s|ed|ing)?|region|outcome|dot ball|delivery|deliveries|secure[sd]?|execute[sd]?|restrict(s|ed)?|commendabl[ey]|swiftly)\b|\b(once|twice|dot|played|well)\.$|\b(ball|delivery|length|yorker) (is |gets )?(driven|flicked|swept|pulled|cut|defended|blocked|pushed|fielded|drive|once)\b|\bone (\w+ )?single\b|\bzero runs?\b|\bin the middle\b|\bfor the side\b|\b[Tt]he square fielder\b|\b[Tt]he (long (on|off)|mid-(on|off|wicket)|(fine|square) leg|third man|gully)(?=[.,]| (and|for|to|but|with|as|where|by|in)\b)/;

/**
 * False for a line that is true but not worth reading: a stub ("Cut away."), one that sounds like a report,
 * or a four, six or wicket that does not say so and name the batter. Such a ball gets a written line instead.
 */
export function isWorthSaying(line: string, b: BallEvent): boolean {
  const words = line.split(/\s+/).length;
  const isExtra = b.extraType !== null && !b.batRuns; // there is little to say about a wide
  return words >= (isExtra ? 4 : 6) && words <= 20 && !REPORT.test(line)
    && (!(b.wicket || b.batRuns >= 4) || line.includes(surname(b.wicket?.batter ?? b.striker)))
    && (b.batRuns !== 4 || /\b(four|boundary|fence|ropes?)\b/i.test(line))
    && (b.batRuns !== 6 || /\b(six|maximum|stands|ropes?)\b/i.test(line))
    && (!b.wicket || /\b(out|wicket|bowled|caught|lbw|stumped)\b/i.test(line));
}

// ---------- One innings ----------

export interface Summary { text: string; highlights: string[] }
/** A summary as stored and sent. */
export interface InningsSummary extends Summary { round: number; innings: number; battingTeam: string; source: 'ai' | 'template' }

/** The innings in three highlights, every number worked out from the stored balls. */
export function summarise(balls: BallEvent[]): Summary {
  const last = balls.at(-1)!;
  const card = buildScorecard(balls);
  const bat = card.batting.reduce((a, b) => (b.runs > a.runs ? b : a));
  const bowl = card.bowling.reduce((a, b) => (b.wickets > a.wickets || (b.wickets === a.wickets && b.runs < a.runs) ? b : a));
  const overs = new Map<number, number>();
  for (const b of balls) overs.set(b.over, (overs.get(b.over) ?? 0) + b.totalRuns);
  const [bigOver, bigRuns] = [...overs].reduce((a, b) => (b[1] > a[1] ? b : a));
  return {
    text: `${last.battingTeam} finished on ${last.score.runs}/${last.score.wickets} in ${last.score.overs} overs.${last.result ? ` ${last.result}.` : ''}`,
    highlights: [
      `${bat.name} top-scored with ${bat.runs} off ${bat.balls} balls`,
      `${bowl.name} took ${bowl.wickets} for ${bowl.runs}`,
      `Over ${bigOver + 1} was the biggest, with ${bigRuns} runs`,
    ],
  };
}

/** The players the AI may praise when an innings ends: the top scorer, and a bowler with three wickets or more. */
export const starsOf = (s: Summary) => s.highlights.filter((h) => / top-scored | took ([3-9]|10) for /.test(h)).join(' | ');

// Code has already written the score, the figures and who won, and the facts hold nothing else. So a sentence with one of these is refused.
const NOT_PRAISE = [
  // A number
  /\d|\b(two|three|four|five|six(es)?|seven|eight|nine|ten|eleven|twelve|\w+teen|(twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|dozens?|couple|pair|double|triple|half|century|ton|hat-trick|maiden|duck|one (run|ball|wicket|over))\b/i,
  // Who won, and what it did for the team
  /\b(w[io]ns?|winner|winning|victory|los[et]s?|losing|defeat|chas(e|ed|ing)|total|target|score(s|board)?|match|lead|ahead|rate|sealed|trouble|set up|to the wire|over the line|monsoons|hawks|mumbai|hyderabad)\b/i,
  // When it happened, and who else was there
  /\b(first|last|start(ed|s)?|began|early|late|finish(ed)?|final|end(ed|s)?|death|overs|powerplay|open(ing|er)|middle|order|tail|partners?|partnership|stand|collapse|only|alone|single-handed(ly)?|nobody|everyone|others|rest|team-?mates?|captain|crowd|pitch|extras?|she|her)\b/i,
  // His other matches
  /\b(record|debut(ant)?|season|year|tonight|form|injur\w+|fastest|best (knock|innings|bowling|spell)|man of the)\b/i,
  // How he did it, and how he got out
  /\b(boundar(y|ies)|maximums?|ropes?|gaps?|drives?|pulls?|cuts?|flicks?|sweeps?|swings?|spin|seam|pace|yorkers?|bouncers?|long (on|off)|cover|square|catch(es)?|caught|stump(s|ed)?|lbw|edges?|dropped|dismiss(ed|es)?|unbeaten|not out|surviv\w+|scare|a ball|between the wickets)\b/i,
  // Blame
  /\b(awful|hopeless|terrible|useless|rubbish|poor|unlucky)\b/i,
];
const BATTING = /\b(bat(s|ted|ting)?|runs|knock)\b/i;
const BOWLING = /\b(bowl(s|ed|ing)?\b(?! to\b)|wickets?|with the ball)\b/i;

/** True if a part of the sentence gives the batter the bowler's job, or the other way round: "Merchant took wickets for fun." */
function swapsJobs(line: string, facts: string): boolean {
  const [batter, bowler] = facts.split(' | ').map((fact) => surname(fact.split(/ top-scored | took /)[0]!));
  return line.split(/[,.;!?]| and | but | while /).some((part) =>
    (part.includes(batter!) && BOWLING.test(part)) || (!!bowler && part.includes(bowler) && BATTING.test(part)));
}

/** True if the AI's sentence only praises players named in the facts. */
export const isPraise = (line: string, facts: string) =>
  line.length >= 20 && line.length <= 160 && !NOT_PRAISE.some((words) => words.test(line)) && !swapsJobs(line, facts) && !mentionsOthers(line, facts)
  // Inside a sentence a capital letter is a name.
  && (line.match(/(?<=[\p{Ll},;:] )\p{Lu}\p{L}+/gu) ?? []).every((name) => facts.includes(name))
  && facts.match(/\p{Lu}\p{L}+/gu)!.some((name) => line.includes(name));

// ---------- Used while bowling: one quick lookup, never an AI call ----------

async function prepared(tx: pg.PoolClient, matchId: string, seq: number, kind: 'ball' | 'summary', facts: string) {
  const { rows: [row] } = await tx.query<{ line: string | null }>(
    'SELECT line FROM commentary WHERE match_id = $1 AND seq = $2 AND kind = $3 AND facts = $4', [matchId, seq, kind, facts]);
  return row?.line ?? null;
}

/** `heard` is what was said on the balls before, so that a written line is not one of those. */
export async function commentaryFor(tx: pg.PoolClient, b: BallEvent, heard: string[]) {
  const line = await prepared(tx, b.matchId, b.seq, 'ball', ballFacts(b));
  return { commentary: line ?? templateLine(b, heard), commentarySource: line ? ('ai' as const) : ('template' as const) };
}

/** Save the summary when an innings ends. Returns the message for the fans. */
export async function summariseInnings(tx: pg.PoolClient, last: BallEvent) {
  const { rows } = await tx.query<{ event: BallEvent }>(
    'SELECT event FROM balls WHERE match_id = $1 AND round = $2 AND innings = $3 ORDER BY seq',
    [last.matchId, last.round, last.innings]);
  const summary = summarise(rows.map((r) => r.event));
  const praise = await prepared(tx, last.matchId, last.seq, 'summary', starsOf(summary));
  const saved: InningsSummary = {
    round: last.round, innings: last.innings, battingTeam: last.battingTeam,
    text: praise ? `${summary.text} ${praise}` : summary.text, highlights: summary.highlights, source: praise ? 'ai' : 'template',
  };
  await tx.query(
    `INSERT INTO innings_summaries (match_id, round, innings, summary) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [last.matchId, last.round, last.innings, saved]);
  return { type: 'summary', matchId: last.matchId, summary: saved };
}

// ---------- The planner: writes lines before the balls are bowled ----------

/** Play the match forward without saving. The simulator is seeded, so these are the real next balls. */
export function lookAhead(state: MatchState, seed: string, matchId: string, count: number): BallEvent[] {
  const balls: BallEvent[] = [];
  for (let s = state; balls.length < count;) {
    const { event, next } = nextBall(s, matchId, seed);
    balls.push(event);
    s = next;
  }
  return balls;
}

/** The same line with the names taken out, so "Rao cuts it" and "Teja cuts it" count as a repeat. */
const wordsOf = (line: string) => new Set(line.toLowerCase().split(/[^\p{L}]+/u).filter((word) => word && !NAME_PARTS.has(word)));

/** How much two lines sound the same, from 0 (no word in common) to 1. */
function likeness(x: Set<string>, y: Set<string>): number {
  let both = 0;
  for (const word of x) if (y.has(word)) both++;
  return both / (x.size + y.size - both || 1);
}

/** The first word after "FOUR!" and the like. All names count as the same opening. */
const opening = (line: string) => {
  const word = line.replace(/^(FOUR|SIX|OUT)! /, '').toLowerCase().match(/\p{L}+/u)?.[0] ?? '';
  return NAME_PARTS.has(word) ? 'a name' : word;
};

/** The line least like any of the recent ones, or null when there is none to choose from. */
export function freshest(lines: string[], heard: string[]): string | null {
  const recent = heard.slice(-150); // with 30, one written line came back 11 times in 270 balls
  const recentWords = recent.map(wordsOf);
  const openings = recent.slice(-5).map(opening);
  // The same opening after several like it counts as much as a line that sounds the same.
  const scored = lines.map((line) => {
    const words = wordsOf(line);
    const repeat = (heard.includes(line) ? 1 : 0) + Math.max(0, ...recentWords.map((r) => likeness(words, r)))
      + openings.filter((word) => word === opening(line)).length / 5;
    return { line, repeat };
  });
  return scored.toSorted((a, b) => a.repeat - b.repeat)[0]?.line ?? null;
}

/** The lines written by hand for this ball. They pass the same checks as the AI's, since a few do not suit a no-ball. */
const writtenLines = (b: BallEvent) => markedLines(b).filter((line) => isGrounded(unmarked(line), b) && isWorthSaying(unmarked(line), b));
const plainly = (b: BallEvent) => `${cap(describeBall(b))}.`; // for the rare no-ball that no written line suits
/** What a fan reads when there is no AI line. */
export const templateLine = (b: BallEvent, heard: string[]) => freshest(writtenLines(b).map(unmarked), heard) ?? plainly(b);

/** Two written lines for one ball. The AI finds other words for the part in [brackets]. */
export type Given = [string, string];
export async function linesToReword(balls: BallEvent[], heard: string[]): Promise<Given[]> {
  const said = [...heard];
  const given: Given[] = [];
  for (const b of balls) {
    await setImmediate(); // 200 balls take half a second in one go, which could hold up the next ball
    const lines = writtenLines(b);
    // A no-ball may have only one. Then it is given twice.
    const next = (before?: string) => {
      const line = freshest(lines.filter((l) => l !== before), said) ?? before ?? plainly(b);
      said.push(unmarked(line));
      return line;
    };
    const line = next();
    given.push([line, next(line)]);
  }
  return given;
}

// Three other ways to say the marked words of each line, and three sentences for each finished innings.
export const Reply = z.object({
  lines: z.array(z.object({ n: z.int(), line: z.array(z.string()), other: z.array(z.string()) })),
  summaries: z.array(z.object({ n: z.int(), ways: z.array(z.string()) })),
});

/**
 * The number each row carries in the prompt and in the reply: 100, 647, 294, 841 and so on, never twice in
 * 900 rows. Seen live with 0, 1, 2: the AI skipped a row and counted on, so the next 80 lines each described
 * the ball after their own. Out of order, a number can only be copied from its row, not counted.
 */
export const rowId = (i: number) => 100 + ((i * 547) % 900);

/** One ball as the AI reads it: what happened, in words with no digit to copy, and the two lines. */
const rowOf = (b: BallEvent, [line, other]: Given) => {
  const facts = [b.freeHit && 'free hit', describePlay(b), describeBall(b)].filter(Boolean).join(', ').replace(/\d/g, (n) => ['no', 'one', 'two', 'three'][Number(n)]!);
  return `${surname(b.bowler)} to ${surname(b.striker)}: ${facts}\n  line: ${line}\n  other: ${other}`;
};

const example = (bowler: string, striker: string, ball: Partial<BallEvent>, given: Given, ways: [string[], string[]]) =>
  ({ b: { bowler, striker, batRuns: 0, totalRuns: ball.batRuns ?? 0, extraType: null, wicket: null, ...ball } as BallEvent, given, ways });
/** Worked examples for the prompt. The AI follows these more closely than any rule. They use real players, so a copied name is caught. */
export const EXAMPLES = [
  example('Tarun Naidu', 'Kabir Merchant', { play: { length: 'good length', shot: 'drive', place: 'cover', fielder: 'Rahim Pasha' } },
    ['Lovely drive from Merchant, but Pasha at cover [has read it all the way].', 'Merchant drives it hard, and straight at Pasha. [No run.]'],
    [['is on his toes', 'was waiting for it', 'gets there first'], ['Nothing doing.', 'So close!', 'Not this time.']]),
  example('Uday Shankar', 'Ishaan Rane', { batRuns: 1, play: { length: 'full', shot: 'flick', place: 'mid-wicket', fielder: 'Imran Baig' } },
    ['[No drama there.] Rane hits, Rane runs, and that is one.', 'Just a turn of the wrists from Rane, and that is [one more].'],
    [['Easy as you like.', 'Simple stuff.', 'Nothing to it.'], ['a cheeky little single', 'just the one', 'all he wanted']]),
  example('Rahim Pasha', 'Dev Sawant', { batRuns: 4, play: { length: 'short', shot: 'pull', place: 'deep square leg', fielder: null } },
    ['FOUR! That was short enough to pull, and Sawant [needed no invitation].', 'FOUR! Pasha was off by a fraction, and Sawant [made him pay].'],
    [['did not need to be asked', 'said yes please', 'was never going to say no'], ['was onto it like a shot', 'cashed in', 'did the rest']]),
  example('Vikram Yadav', 'Kabir Merchant', { wicket: { kind: 'caught', batter: 'Kabir Merchant', fielder: 'Karthik Rao' }, play: { length: 'full', shot: 'sweep', place: 'fine leg', fielder: 'Karthik Rao' } },
    ['OUT! [Oh no], Merchant! He has found Rao at fine leg, and that is a simple catch.', 'OUT! In the air, and Rao is under it at fine leg. Taken! Merchant [has to go].'],
    [['Oh dear', 'What have you done', 'Not there'], ['cannot believe it', 'is on his way', 'has a long walk back']]),
];

export function buildPrompt(balls: BallEvent[], given: Given[], summaries: Map<number, string>): string {
  const facts = [...summaries].map(([i, text]) => `${rowId(i)}. ${text}`);
  return `You are a warm, sharp cricket commentator on live television. Each row below is one ball: the bowler, the batter and what happened, then two lines for it. In each line, a few words stand in [brackets]. For each line, give three other ways to say what is in the brackets. Then give three sentences for each finished innings.

- Each of the three must drop into the line exactly where the brackets are, so that the whole line sounds natural when it is said aloud. Say the whole line to yourself with your words in it.
- Talk the way friends talk about cricket: short, lively, sometimes funny. Never a word from a report, such as "commendable", "secures" or "swiftly".
- All three must be new. Never give back the words in the brackets, because fans have heard them many times. The three must differ from each other too.
- All three must be true of that ball. Add no new fact: no number, no name that is not in the row, nothing about other balls or the match, and nothing about swing, spin, an edge, footwork, pads, speed or the crowd.

Examples:
${EXAMPLES.map((e) => `${rowOf(e.b, e.given)}\nbecomes\n  line: ${JSON.stringify(e.ways[0])}\n  other: ${JSON.stringify(e.ways[1])}`).join('\n\n')}

Rules for finished innings:
- Fans have just read the score and the figures in the row. Give three different sentences you could say next, with every player named in the row.
- Only praise them or tease them. Nothing about how or when they did it, about anyone else, or about who won. No number, in digits or in words.

Examples:
Kabir Merchant top-scored with 71 off 48 balls | Karthik Rao took 4 for 26
becomes ["Merchant carried them on his back, and Rao was a handful all the same.", "You would pay to watch Merchant bat like that, and then Rao goes and steals the show.", "Take a bow, Merchant. And somebody buy Rao a cold drink, because he earned it."]
Imran Baig top-scored with 38 off 31 balls
becomes ["Baig did the hard work, and he made it look like fun.", "It was not always pretty, but you would want Baig in your team.", "Baig just would not go away."]

The balls are in match order, but their numbers are not. Copy each ball's own number into "n", then give the words for that ball's two lines only. Leave none out, and give the last ball as much care as the first.

BALLS
${balls.map((b, i) => `${rowId(i)}. ${rowOf(b, given[i]!)}`).join('\n')}

FINISHED INNINGS
${facts.join('\n') || 'none (return an empty list)'}`;
}

const spoken = (line: string) => line.toLowerCase().split(/[^\p{L}']+/u).filter(Boolean).join(' ');
/**
 * The AI's words without the parts of the line around them. It is asked for a few words, and now and then gives one
 * too many ("and he [he cracks it]") or the whole line. Across a full stop only the whole part counts as a repeat.
 */
function ownWords(words: string, before: string, was: string, after: string): string {
  let said = words.split(' ');
  const same = (a: string[], b: string[]) => spoken(a.join(' ')) === spoken(b.join(' '));
  const left = before.split(' ').filter(spoken);
  for (let n = left.length; n > 0; n = /[.!?] $/.test(before) ? 0 : n - 1) {
    if (same(left.slice(-n), said.slice(0, n))) { said = said.slice(n); break; }
  }
  const right = after.split(' ').filter(spoken);
  for (let n = right.length; n > 0; n = /[.!?]$/.test(was) || /^[.!?]/.test(after) ? 0 : n - 1) {
    if (same(right.slice(0, n), said.slice(-n))) { said = said.slice(0, -n); break; }
  }
  return said.join(' ');
}

// The shape of a phrase, by its first word after any "just" or "hardly": "walks back", "was gone", "walked back", "walking back" or anything else.
type Shape = 'now' | 'was' | 'then' | 'ing' | 'other';
const IN_FRONT = /^(just|still|never|always|also|even|almost|already|soon|\w+ly)$/;
// "walks", "is" and "can't", but not "his", "boss" or "focus".
const NOW = /^((is|does|could|would)(n't)?|can(not|'t)?|will|won't|must|might|(?!(his|this|its|yes|eyes|perhaps|towards)$)[a-z]+[^su'\W]s)$/;
const WAS = /^(was|has|had|did)(n't)?$/;
const THEN = /^([a-z]+ed|got|took|went|came|saw|knew|made|gave|sent|hit|struck|found|kept|left|stood|held|ran|won|lost|said|stole|beat|put|threw|told|broke|drew|fell|flew|drove|swept|swung|met|led|paid|sat|felt|meant|chose|caught|brought|thought|stuck|shut)$/;
function shapeOf(phrase: string): Shape {
  const first = spoken(phrase).split(' ').find((word) => !IN_FRONT.test(word)) ?? '';
  if (WAS.test(first)) return 'was';
  if (NOW.test(first)) return 'now';
  if (THEN.test(first)) return 'then';
  return /(?<!th)ing$/.test(first) ? 'ing' : 'other'; // "nothing" is not a verb
}
/** What may take the place of each shape. "Halts their charge" is good English, but not where "stay put" stood. */
const MAY_REPLACE: Record<Shape, Shape[]> = { now: ['now', 'was'], was: ['now', 'was', 'then'], then: ['now', 'was', 'then'], ing: ['ing', 'other'], other: ['other'] };
// After "they" and "can" a verb has no ending to know it by: "they stay put". So the words that cannot follow them are listed.
const NOT_AFTER_THEY = /^(an?|the|no|not|so|simple|easy|quick|all|one|two|on|in|at|for|from|into|with|by|of|to|like|as|over|off|away|he|she|it|they|we|you|that|this|there|his|what|nobody|look|(wa|ha)s(n't)?|\w+ing)\b/i;
const MAY_REPEAT = /^(..?|the|and|but|for|off|out|all|one|two|not|now|his|him|has|had|was|did|can|that|this|there|they|them|then|with|from|into|over|have|what|just|more|like|good|well)$/;

// "Heads back to mark." and "Seals the deal." have lost their player. "Looks easy." and "Takes some beating." have not.
const NEEDS_A_PLAYER = /^((is|are|was|were|has|had|did|does|will)\b|(does|has|is|was)n't\b|(?!(looks|sounds|feels|works|always|perhaps|this|his|its|yes)\b)[a-z]+[^su'\W]s (it|the|a|an|his|him|that|this|one|for|back|up|down|away|off|no|out|in|into|to|through|across|home|two|well|them)\b)/i;
const NEGATIVE = /\b(nobody|no one|no|not|never|nothing|none|hardly)\b|n't\b/i;
const startsSentence = (before: string) => !before || /[.!?] $/.test(before);
/** Whether so many of these words in a row also stand in the text. */
const repeats = (words: string[], text: string, inARow: number) =>
  words.some((_, i) => i >= inARow - 1 && ` ${text} `.includes(` ${words.slice(i - inARow + 1, i + 1).join(' ')} `));
/** Whether the AI's words sound right between the words before and after them. */
function fits(before: string, was: string, said: string, after: string): boolean {
  const own = spoken(said).split(' ');
  if (repeats(own, spoken(`${before} ${after}`), 3)) return false; // "It is gone. Rane cuts it past point, and it is gone."
  if (startsSentence(before) && /[.!?]$/.test(was)) { // a whole sentence
    if (own[0] === spoken(after).split(' ')[0]) return false; // "Rane shuts it down. Rane blocks it to cover."
    return said.endsWith('?') || !NEEDS_A_PLAYER.test(said);
  }

  const around = spoken(`${before.split(/[.!?] /).at(-1)} ${after.split(/[.!?]/)[0]}`).split(' '); // the rest of the same sentence
  // "Rane has no time for running, so he has no time for running."
  if (own.some((word) => around.includes(word) && !MAY_REPEAT.test(word) && !spoken(was).split(' ').includes(word))) return false;
  // "Nobody else had no idea."
  if (NEGATIVE.test(said) && NEGATIVE.test(before.split(/[,.!?] |\b(?:and|but|so)\b/).at(-1)!)) return false;
  // "Straight from the top from Rane."
  if (own.includes(/^,? ([\w']+)/.exec(after)?.[1] ?? '-')) return false;

  if (repeats(own, around.join(' '), 2)) return false; // "Rane looks happy with that, and Rao is pleased with that."

  if (/^(he|she|they|we|you)\b/i.test(said) && /^ (from|to|for) /.test(after)) return false; // "He means business from Rane."
  if (/ takes?$/i.test(said) && !/what it takes$/i.test(said)) return false; // "but Rane will gladly take."
  if (/\blooks? (hard|difficult|tricky)$/i.test(before + said)) return false; // "Rane makes chess look hard."
  const last = before.trim().split(' ').at(-1)!;
  if (last === 'they' && /\b(he|his|him)\b/i.test(said)) return false;
  if (last === 'they' || last === 'can') return shapeOf(said) !== 'now' && !NOT_AFTER_THEY.test(said);
  if ((last === 'is' || last === 'was') && /^(he|she|it|they|we|you|that|this|there|everything)[ ']/i.test(said)) return false;
  if (/^[A-Z]/.test(last) && /^(is|was) (easy|simple|hard|difficult)$/i.test(said)) return false; // "but Rao was easy"
  return MAY_REPLACE[shapeOf(was)].includes(shapeOf(said));
}

/**
 * A written line with the AI's words in place of the marked ones, or null when they are the same words or do not fit.
 * The capital letter and the full stop follow the words they replace, because the AI is careless about both.
 */
export function fill(line: string, words: string, b: BallEvent): string | null {
  const [, before = '', was = '', after = ''] = /^(.*)\[(.+)\](.*)$/.exec(line) ?? [];
  let said = ownWords(words.replace(/[[\]"]/g, '').replaceAll('’', "'").trim().replace(/^'+|'+$/g, ''), before, was, after);
  if (!was || !spoken(said) || spoken(said) === spoken(was)) return null;
  const end = /[.!?]$/.exec(was)?.[0];
  if (!end) said = said.replace(/[.!?,;]+$/, '');
  else if (!/[.!?]$/.test(said)) said += end;
  const names = [b.bowler, b.striker, b.play?.fielder, b.wicket?.batter, b.wicket?.fielder].join(' ').split(' ');
  // The names are checked before the capital goes. Seen live: "but merchant was up to the challenge", and he was not in that ball.
  if (mentionsOthers(said, names.join(' ')) || !fits(before, was, said, after)) return null;
  if (startsSentence(before)) said = cap(said);
  else if (!['I', ...names].includes(said.split(/[^\p{L}]/u)[0]!)) said = said[0]!.toLowerCase() + said.slice(1);
  return before + said + after;
}

/** Every new line the AI's words make for one ball, and whether a fan may read it. "says says thanks" is a slip. */
export const linesFrom = (ways: string[][], given: Given, b: BallEvent) =>
  ways.flatMap((some, i) => some.flatMap((words) => fill(given[i]!, words, b) ?? []))
    .map((line) => ({ line, ok: !/\b(\p{L}+) \1\b/iu.test(line) && isGrounded(line, b) && isWorthSaying(line, b) }));
/** The one a fan will read: the good line least like the last ones. Null when there is none. */
export const pickLine = (ways: string[][], given: Given, b: BallEvent, heard: string[]) =>
  freshest(linesFrom(ways, given, b).flatMap(({ line, ok }) => (ok ? line : [])), heard);

export function createPlanner(pool: pg.Pool, llm: Llm, matchId: string) {
  let busy = false;
  let notBefore = 0;
  let failures = 0;
  let askedAgain = 0; // balls up to this seq have had their second chance

  async function plan(): Promise<boolean> {
    const { rows: [match] } = await pool.query<{ state: MatchState; seed: string }>(
      'SELECT state, seed FROM matches WHERE id = $1', [matchId]);
    const ahead = lookAhead(match!.state, match!.seed, matchId, PLAN_AHEAD);
    const { rows: planned } = await pool.query<{ seq: string; facts: string; line: string | null }>(
      "SELECT seq, facts, line FROM commentary WHERE match_id = $1 AND seq > $2 AND kind = 'ball' ORDER BY seq", [matchId, match!.state.lastSeq]);
    const factsBySeq = new Map(planned.map((p) => [Number(p.seq), p.facts]));
    // A new version of the simulator can change the future. The old facts no longer match, so those are redone.
    const isMissing = (b: BallEvent) => factsBySeq.get(b.seq) !== ballFacts(b);
    if (!ahead.slice(0, REFILL_BELOW).some(isMissing)) return false;
    const missing = ahead.filter(isMissing);

    // Work out the summary facts of every innings that ends inside this batch.
    const { rows: past } = await pool.query<{ event: BallEvent & { commentary: string } }>(
      'SELECT event FROM balls WHERE match_id = $1 AND round = $2 AND seq <= $3 ORDER BY seq',
      [matchId, match!.state.round, match!.state.lastSeq]);
    const all = [...past.map((p) => p.event), ...ahead];
    const summaries = new Map<number, string>();
    missing.forEach((b, n) => {
      if (b.inningsComplete) {
        summaries.set(n, starsOf(summarise(all.filter((x) => x.round === b.round && x.innings === b.innings))));
      }
    });

    const heard = [...past.map((p) => p.event.commentary), ...planned.flatMap((p) => p.line ?? [])];
    const given = await linesToReword(missing, heard);
    const reply = await llm.json('commentary', buildPrompt(missing, given, summaries), Reply, 150_000);
    const ways = new Map(reply.lines.map((l) => [l.n, [l.line, l.other]]));
    const praise = new Map(reply.summaries.map((s) => [s.n, s.ways]));

    // Of the good lines, keep the one least like the recent ones. With none, an empty line is saved: the ball
    // gets a written line, and we do not ask again.
    const rows: { seq: number; kind: 'ball' | 'summary'; facts: string; line: string | null }[] = [];
    for (const [n, b] of missing.entries()) {
      await setImmediate(); // all of them in one go could hold up the next ball
      const line = pickLine(ways.get(rowId(n)) ?? [], given[n]!, b, heard);
      if (line) heard.push(line);
      rows.push({ seq: b.seq, kind: 'ball', facts: ballFacts(b), line });
    }
    const accepted = rows.filter((r) => r.line).length;
    // A long run without one true line is left unsaved, so the next call asks for those balls once more.
    const again = new Set<number>();
    for (let from = 0, i = 0; i <= rows.length; i++) {
      if (rows[i] && !rows[i]!.line) continue;
      if (i - from >= REFUSED_RUN) rows.slice(from, i).filter((r) => r.seq > askedAgain).forEach((r) => again.add(r.seq));
      from = i + 1;
    }
    for (const [n, facts] of summaries) {
      rows.push({ seq: missing[n]!.seq, kind: 'summary', facts, line: praise.get(rowId(n))?.find((way) => isPraise(way, facts)) ?? null });
    }
    await pool.query(
      `INSERT INTO commentary (match_id, seq, kind, facts, line)
       SELECT $1, seq, kind, facts, line FROM jsonb_to_recordset($2::jsonb) AS r(seq bigint, kind text, facts text, line text)
       ON CONFLICT (match_id, seq, kind) DO UPDATE SET facts = EXCLUDED.facts, line = EXCLUDED.line`,
      [matchId, JSON.stringify(rows.filter((r) => r.kind === 'summary' || !again.has(r.seq)))]);
    askedAgain = Math.max(askedAgain, ...again);
    await pool.query('DELETE FROM commentary WHERE match_id = $1 AND seq <= $2', [matchId, match!.state.lastSeq]);
    console.log(`commentary: ${accepted} of ${missing.length} balls have an AI line${again.size ? `, asking again for ${again.size}` : ''}`);
    return true;
  }

  /** Call after every ball. It returns at once if there is nothing to do or a call is running. */
  return async function tick() {
    if (busy || Date.now() < notBefore) return;
    busy = true;
    try {
      const called = await plan();
      failures = 0;
      notBefore = Date.now() + (called ? 60_000 : 10_000);
    } catch (err) {
      // Wait longer after each failure: 1, 2, 4 ... up to 30 minutes. Fans see written lines meanwhile.
      const minutes = Math.min(2 ** failures++, 30);
      notBefore = Date.now() + minutes * 60_000;
      console.error(`commentary failed, next try in ${minutes} min:`, (err as Error).message);
    } finally {
      busy = false;
    }
  };
}
