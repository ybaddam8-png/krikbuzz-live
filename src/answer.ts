// Works out the answer from the stored balls. There is no AI in this file: code counts every number and writes every
// sentence. `ballsBehind` gives the balls an answer was worked out from, so that a fan can check it.
import { chaseChance, percent } from './chance.js';
import { detail } from './details.js';
import { ABOUT, HELP, NOT_HELD, REFUSAL, STRANGER, type Meaning } from './meaning.js';
import { findPlayer, findTeam } from './read.js';
import { ORDINALS, type Overs } from './scope.js';
import { BOWLERS, buildScorecard, formatOvers, maidenOvers, runRate, type BallEvent, type MatchState } from './scoring.js';
import { tallyAnswer } from './tally.js';
import { TEAMS } from './teams.js';
import { count, listed } from './words.js';

const thereBe = (n: number) => (n === 1 ? 'There has been' : 'There have been');

/** The two batters in the middle, the one on strike first. */
const atCrease = (s: MatchState) => [s.striker, s.nonStriker].map((i) => s.teams[s.innings - 1]!.players[i]!);
const topScorers = (card: ReturnType<typeof buildScorecard>) => {
  const best = Math.max(...card.batting.map((b) => b.runs));
  return card.batting.filter((b) => b.runs === best);
};
const bestBowler = (card: ReturnType<typeof buildScorecard>) =>
  card.bowling.reduce((a, b) => (b.wickets > a.wickets || (b.wickets === a.wickets && b.runs < a.runs) ? b : a));

function biggestOver(balls: BallEvent[]): BallEvent[] {
  const overs = Object.values(Object.groupBy(balls, (b) => `${b.innings}.${b.over}`)) as BallEvent[][];
  return overs.reduce((a, b) => (runsIn(b) > runsIn(a) ? b : a));
}
const runsIn = (balls: BallEvent[]) => balls.reduce((n, b) => n + b.totalRuns, 0);

/** The balls of a named team's batting, and of its bowling. Without a team, both are every ball. */
function sides(meaning: Meaning, balls: BallEvent[]) {
  const team = meaning.team ? findTeam(meaning.team) : null;
  if (!team) return { team, batted: balls, bowled: balls };
  const batted = balls.filter((b) => b.battingTeam === team);
  // "The best bowler in the first innings" bowled to the team that batted in it.
  return { team, batted, bowled: meaning.byInnings ? batted : balls.filter((b) => b.battingTeam !== team) };
}

/** No run off the bat from a legal ball. */
const isDot = (b: BallEvent) => b.legal && b.batRuns === 0;

/** The last `n` whole overs of an innings, and how many whole overs it has. */
function lastOvers(innings: BallEvent[], n: number) {
  const complete = innings.filter((b) => b.overComplete).map((b) => b.over);
  const wanted = n >= 1 && n <= complete.length ? complete.slice(-n) : [];
  return { complete: complete.length, wanted, balls: innings.filter((b) => wanted.includes(b.over)) };
}

/** The bowler or bowlers with the fewest, or the most, runs an over. Less than a whole over does not count. */
function byEconomy(balls: BallEvent[], isBest: boolean) {
  const lines = buildScorecard(balls).bowling.flatMap((line) => {
    const legal = balls.filter((b) => b.bowler === line.name && b.legal).length;
    return legal >= 6 ? [{ ...line, economy: (line.runs * 6) / legal }] : [];
  });
  const mark = (isBest ? Math.min : Math.max)(...lines.map((l) => l.economy));
  return lines.filter((l) => l.economy === mark);
}

/** "First innings" and "this innings" name a team, and which one depends on the match. */
export function withInnings({ also, ...meaning }: Meaning, s: MatchState): Meaning {
  if (also) return { ...withInnings(meaning, s), also: also.map((one) => withInnings(one, s)) };
  const asked = meaning.scope?.innings ?? meaning.innings;
  if (meaning.otherTeam) return { ...meaning, team: s.teams[2 - s.innings]!.name };
  if (asked === 'previous') { // before the first innings there was another match
    return s.innings === 1 ? { ...meaning, intent: 'unknown', notHeld: true } : withInnings({ ...meaning, scope: { ...meaning.scope, innings: 1 } }, s);
  }
  const number = asked === 'current' ? s.innings : asked;
  const side = number === 1 || number === 2 ? s.teams[number - 1] : undefined;
  return side && !meaning.team ? { ...meaning, team: side.name, byInnings: true } : meaning;
}

/** "The second last over" becomes the number of that over, which depends on how far the innings has gone. */
function placed(meaning: Meaning, balls: BallEvent[], current: number): Meaning {
  const overs = meaning.scope?.overs;
  if (!overs || !('nthLast' in overs)) return meaning;
  if (meaning.eachTeam) return { ...meaning, intent: 'unknown' };
  const named = meaning.player ? findPlayer(meaning.player) : meaning.bowler;
  const team = meaning.team ?? (named ? TEAMS.find((t) => t.players.includes(named))!.name : null);
  const isBowling = !meaning.team && !meaning.player;
  const innings = balls.filter((b) => (team ? (b.battingTeam === team) !== isBowling : b.innings === current));
  const { wanted } = lastOvers(innings, overs.nthLast);
  // Too few overs so far: the answer about the last few says how many there are.
  return { ...meaning, scope: { ...meaning.scope, overs: wanted.length ? { over: wanted[0]! + 1 } : { last: overs.nthLast } } };
}

/** When only some overs are asked about, the runs in them are worked out by the answer made for that. */
function shaped(asked: Meaning, balls: BallEvent[], current: number): Meaning {
  const meaning = placed(asked, balls, current);
  const overs = meaning.scope?.overs;
  if (!overs || meaning.eachTeam || !['score', 'over', 'score_after', 'last_overs', 'runs'].includes(meaning.intent)) return meaning;
  if (meaning.player || meaning.bowler) return meaning.intent === 'runs' ? meaning : { ...meaning, intent: 'unknown' };
  if ('lastBalls' in overs) return { ...meaning, intent: 'last_balls', over: overs.lastBalls };
  const last = balls.at(-1);
  const isUnfinished = 'first' in overs && overs.soFar && last && !last.inningsComplete && last.over + (last.overComplete ? 1 : 0) < overs.first
    && (!meaning.team || meaning.team === last.battingTeam);
  if (isUnfinished) return { ...meaning, intent: 'runs' }; // "in the powerplay", asked during it
  if ('first' in overs) return { ...meaning, intent: 'score_after', over: overs.first };
  if ('last' in overs) return { ...meaning, intent: 'last_overs', over: overs.last };
  if ('over' in overs && overs.over !== 'current') return { ...meaning, intent: 'over', over: overs.over };
  return { ...meaning, intent: 'runs' };
}

// What can be counted over any part of the match, and the balls that count.
export const COUNTED: Partial<Record<Meaning['intent'], [word: string, counts: (b: BallEvent) => boolean]>> = {
  wickets: ['wicket', (b) => b.wicket !== null], fours: ['four', (b) => b.batRuns === 4], sixes: ['six', (b) => b.batRuns === 6],
  boundaries: ['boundary', (b) => b.batRuns === 4 || b.batRuns === 6], dot_balls: ['dot ball', (b) => b.legal && b.batRuns === 0],
  wide: ['wide', (b) => b.extraType === 'wide'], noball: ['no-ball', (b) => b.extraType === 'noball'],
  bye: ['bye', (b) => b.extraType === 'bye'], legbye: ['leg-bye', (b) => b.extraType === 'legbye'],
  singles: ['single', (b) => b.batRuns === 1], doubles: ['two', (b) => b.batRuns === 2], threes: ['three', (b) => b.batRuns === 3],
  free_hits: ['free hit', (b) => b.freeHit && b.extraType !== 'wide'], // after a wide it is bowled again
  catches: ['catch', (b) => b.wicket?.kind === 'caught'],
  extras: ['extra', (b) => b.extraType !== null], runs: ['run', (b) => b.totalRuns > 0],
};

/** Whether this asks for a count over part of the match, and not one of the answers about the whole of it. */
function isPart(m: Meaning) {
  if (!COUNTED[m.intent] || (m.intent === 'catches' && m.player)) return false; // a fielder's catches are not counted by batter
  const s = m.scope ?? {};
  if (m.intent === 'dot_balls' && m.player) return true; // the ones that batter faced, not all of them
  return Boolean(s.overs || s.innings || s.currentBowler || m.bowler || m.fielding) || ['boundaries', 'runs', 'singles', 'doubles', 'threes', 'free_hits', 'catches'].includes(m.intent);
}

const inOvers = (overs: Overs, last: number) => (b: BallEvent) => {
  const n = b.over + 1; // fans count overs from 1
  if ('first' in overs) return n <= overs.first;
  if ('from' in overs) return n >= overs.from && n <= overs.to;
  if ('over' in overs) return n === (overs.over === 'current' ? last : overs.over);
  return true; // the last few overs are picked out separately
};

/** The balls a part of the match covers, and words for it. A string says why there is no answer. */
function partOf(meaning: Meaning, balls: BallEvent[], current: number) {
  const { overs, innings, currentBowler } = meaning.scope ?? {};
  const batter = meaning.player ? findPlayer(meaning.player) : null;
  // "What did Teja make in over 2?" is about the innings of his own side, which may be the one before or the one to come.
  const isNow = overs && 'over' in overs && overs.over === 'current'; // "this over" is the one being bowled, whoever is named
  const named = overs && !isNow && !innings && !meaning.team && !currentBowler ? batter ?? meaning.bowler : null;
  const team = named ? TEAMS.find((t) => t.players.includes(named))!.name : meaning.team ? findTeam(meaning.team) : null;
  const fielding = named ? !batter : Boolean(meaning.fielding);
  const number = innings === 'current' ? current : innings === 'all' ? null : innings ?? (team ? null : overs ? current : null);
  let list = balls.filter((b) => (number === null || b.innings === number) && (!team || (b.battingTeam === team) !== fielding));
  if (!list.length) return team && !fielding ? `${team} have not batted yet in this match.` : 'That innings has not started yet.';
  const side = number !== null || team ? list[0]!.battingTeam : null;

  let where = side ? `in the ${side} innings` : 'in the match so far';
  if (overs) {
    if (!side) return REFUSAL;
    if ('last' in overs) {
      const last = lastOvers(list, overs.last);
      if (!last.complete) return 'No over of this innings is complete yet.';
      if (!last.wanted.length) return `Only ${count(last.complete, 'over')} of this innings ${last.complete === 1 ? 'is' : 'are'} complete so far.`;
      list = last.balls;
    } else if ('lastBalls' in overs) {
      const legal = list.filter((b) => b.legal);
      if (legal.length < overs.lastBalls) return `Only ${count(legal.length, 'legal ball')} ${legal.length === 1 ? 'has' : 'have'} been bowled in the ${side} innings so far.`;
      list = list.slice(list.indexOf(legal.at(-overs.lastBalls)!));
    } else {
      list = list.filter(inOvers(overs, list.at(-1)!.over + 1));
      if (!list.length) {
        const which = 'over' in overs ? `Over ${overs.over} has` : 'Those overs have';
        return `${which} not been bowled in the ${side} innings.`;
      }
    }
    const [a, z] = [list[0]!.over + 1, list.at(-1)!.over + 1];
    const soFar = list.at(-1)!.overComplete || list.at(-1)!.inningsComplete ? '' : ' so far';
    where = 'lastBalls' in overs ? `in the last ${overs.lastBalls === 1 ? 'ball' : `${overs.lastBalls} balls`} of the ${side} innings`
      : `in ${a === z ? `over ${a}` : `overs ${a} to ${z}`} of the ${side} innings${soFar}`;
  }

  const bowler = currentBowler ? balls.findLast((b) => b.innings === current)?.bowler : meaning.bowler;
  if (currentBowler && !bowler) return 'Nobody has bowled in this innings yet.';
  if (meaning.player && !batter) return REFUSAL;
  if (bowler) list = list.filter((b) => b.bowler === bowler);
  if (batter) list = list.filter((b) => b.striker === batter);
  const counts = COUNTED[meaning.intent]![1];
  // A run-out is not the bowler's wicket.
  const hits = list.filter((b) => counts(b) && !(bowler && meaning.intent === 'wickets' && b.wicket!.kind === 'runout'));
  return { list, hits, where, bowler, batter };
}

/** The balls left in the over going on, or the wickets left after a number of overs. `end` is the last ball of that part. */
function leftAt({ intent, scope }: Meaning, end: BallEvent, legal: number): string {
  const { runs, wickets, overs } = end.score;
  if (intent === 'balls_left') {
    if (end.inningsComplete) return `The ${end.battingTeam} innings is over.`;
    const over = `over ${end.over + 1} of the ${end.battingTeam} innings`;
    return end.overComplete ? `No ball is left in ${over}. The next over is about to start.` : `${count(6 - legal, 'ball')} ${legal === 5 ? 'is' : 'are'} left in ${over}.`;
  }
  const first = scope?.overs && 'first' in scope.overs ? scope.overs.first : 0;
  const isThere = end.inningsComplete || (end.overComplete && end.over + 1 === first);
  if (!isThere) return `${end.battingTeam} have not batted ${first} overs yet. They have ${count(10 - wickets, 'wicket')} left now.`;
  return `${end.battingTeam} had ${count(10 - wickets, 'wicket')} left after ${end.overComplete ? count(end.over + 1, 'over') : `${overs} overs`}, at ${runs}/${wickets}.`;
}

/** The kinds of answer that look at every ball of a part of the match, not only at the ones that count. */
function overPart(meaning: Meaning, balls: BallEvent[], current: number): { answer: string; balls: BallEvent[] } | null {
  const isLeft = ['balls_left', 'wickets_left'].includes(meaning.intent) && Boolean(meaning.scope?.overs);
  if (!isLeft && !['tally', 'part_rate', 'last_balls', 'boundary_share', 'dot_share'].includes(meaning.intent)) return null;
  // A share of the runs is of one innings: the one asked about, or the one going on.
  const whole = meaning.intent === 'boundary_share' && !meaning.team && !meaning.scope?.innings && !meaning.player;
  const part = partOf({ ...meaning, intent: 'runs', ...(meaning.intent === 'dot_share' ? { player: null } : {}), ...(whole ? { scope: { ...meaning.scope, innings: 'current' } } : {}) }, balls, current);
  if (typeof part === 'string') return { answer: part, balls: [] };
  const { list, where, batter } = part;
  if (meaning.tally) return tallyAnswer(meaning.tally, list, meaning.bowler ? `off ${meaning.bowler} ${where}` : where);
  const legal = list.filter((b) => b.legal).length;
  if (isLeft) return { answer: leftAt(meaning, list.at(-1)!, legal), balls: list };
  if (meaning.intent === 'part_rate') {
    return { answer: `The run rate ${where} ${/so far$/.test(where) ? 'is' : 'was'} ${runRate(runsIn(list), legal).toFixed(2)}: ${count(runsIn(list), 'run')} from ${count(legal, 'ball')}.`, balls: list };
  }
  if (meaning.intent === 'last_balls') {
    const each = list.length <= 18 ? ` Ball by ball: ${list.map((b) => (b.wicket ? 'W' : b.extraType === 'wide' ? `${b.totalRuns}wd` : b.extraType === 'noball' ? `${b.totalRuns}nb` : b.totalRuns)).join(' ')}.` : '';
    return { answer: `The ${where.replace(/^in the /, '')} brought ${count(runsIn(list), 'run')} and ${count(list.filter((b) => b.wicket).length, 'wicket')}.${each}`, balls: list };
  }
  if (meaning.intent === 'dot_share') {
    const legalBalls = list.filter((b) => b.legal);
    const name = meaning.player;
    const said = ([[legalBalls.filter((b) => !name || b.bowler === name), name ? `${name} has bowled` : where], [legalBalls.filter((b) => b.striker === name), `${name} has faced`]] as const)
      .filter(([own]) => own.length).map(([own, which]) => `${own.filter(isDot).length} of the ${count(own.length, 'ball')} ${which} were dot balls, ${Math.round((own.filter(isDot).length * 100) / own.length)}%.`);
    return { answer: said.join(' ') || `${name} has not faced or bowled a ball yet.`, balls: legalBalls.filter((b) => isDot(b) && (!name || b.bowler === name || b.striker === name)) };
  }
  const total = batter ? list.reduce((n, b) => n + b.batRuns, 0) : runsIn(list);
  const hits = list.filter((b) => b.batRuns === 4 || b.batRuns === 6);
  const fours = hits.filter((b) => b.batRuns === 4).length;
  const worth = fours * 4 + (hits.length - fours) * 6;
  if (!total) return { answer: batter ? `${batter} has not scored a run yet.` : `No run has been scored ${where}.`, balls: [] };
  return {
    answer: `Boundaries brought ${worth} of ${batter ? `${batter}'s ${count(total, 'run')}` : `the ${count(total, 'run')} ${where}`}, ${Math.round((worth * 100) / total)}%: ${count(fours, 'four')} and ${count(hits.length - fours, 'six')}.`,
    balls: hits,
  };
}

function countAnswer(meaning: Meaning, balls: BallEvent[], current: number): string {
  const part = partOf(meaning, balls, current);
  if (typeof part === 'string') return part;
  const { hits, where, bowler, batter } = part;
  const { intent } = meaning;
  const word = COUNTED[intent]![0];
  const n = intent === 'runs' ? hits.reduce((t, b) => t + (batter ? b.batRuns : bowler ? b.batRuns + (b.legal ? 0 : b.extraRuns) : b.totalRuns), 0) : intent === 'extras' ? hits.reduce((t, b) => t + b.extraRuns, 0) : hits.length;
  const some = n ? count(n, word) : `no ${count(0, word).slice(2)}`;
  let tail = '';
  if (intent === 'boundaries' && n) {
    const fours = hits.filter((b) => b.batRuns === 4).length;
    tail = `: ${count(fours, 'four')} and ${count(n - fours, 'six')}, ${fours * 4 + (n - fours) * 6} runs in all`;
  }
  if (intent === 'runs' && !batter && !bowler && /match so far$/.test(where)) {
    const sides = TEAMS.map((t) => [t.name, runsIn(hits.filter((b) => b.battingTeam === t.name))] as const).filter(([, made]) => made);
    if (sides.length > 1) tail = `: ${sides.map(([name, made]) => `${made} in the ${name} innings`).join(' and ')}`;
  }
  if (intent === 'wickets') {
    const out = hits.length ? ` Out: ${hits.map((b) => b.wicket!.batter).join(', ')}.` : '';
    if (bowler) return `${bowler} has taken ${some} ${where}.${out}`;
    return `${n ? count(n, 'wicket') : 'No wicket'} fell ${where}.${out}`;
  }
  if (bowler) {
    if (['fours', 'sixes', 'boundaries'].includes(intent)) return `${bowler} has been hit for ${some} ${where}${tail}.`;
    return `${bowler} has ${intent === 'runs' ? 'conceded' : 'bowled'} ${some} ${where}.`;
  }
  if (batter) return `${batter} has ${intent === 'dot_balls' ? 'faced' : intent === 'runs' ? 'scored' : 'hit'} ${some} ${where}${tail}.`;
  return `${thereBe(n)} ${some} ${where}${tail}.`;
}

/** Everything since the last wicket of this innings. */
const partnershipBalls = (innings: BallEvent[]) => innings.slice(innings.findLastIndex((b) => b.wicket) + 1);

const ballName = (b: BallEvent) => `${b.over}.${b.ball}`;
const HOW_OUT = { bowled: 'bowled', lbw: 'lbw', caught: 'caught', stumped: 'stumped', runout: 'run out' } as const;
const howOut = (out: BallEvent) => `${HOW_OUT[out.wicket!.kind]}${out.wicket!.fielder ? ` by ${out.wicket!.fielder}` : ''}`;

/** The balls an answer is worked out from, so a fan can check it. Empty when there is nothing to show. */
export function ballsBehind({ also, ...asked }: Meaning, balls: BallEvent[], current?: number): BallEvent[] {
  if (also) {
    const behind = new Set([asked, ...also].flatMap((one) => ballsBehind(one, balls, current)));
    return balls.filter((b) => behind.has(b));
  }
  const last = balls.at(-1);
  if (!last || asked.scope?.unreadable) return [];
  const meaning = shaped(asked, balls, current ?? last.innings);
  if (meaning.eachTeam) return TEAMS.flatMap(({ name }) => ballsBehind({ ...meaning, team: name, eachTeam: false }, balls, current));
  const found = detail(meaning, balls, meaning.player && findPlayer(meaning.player), sides(meaning, balls).bowled);
  if (found) return found.balls;
  const over = overPart(meaning, balls, current ?? last.innings);
  if (over) return over.balls;
  if (isPart(meaning)) {
    const part = partOf(meaning, balls, current ?? last.innings);
    return typeof part === 'string' ? [] : part.hits;
  }
  const now = balls.filter((b) => b.innings === (current ?? last.innings));
  const { batted, bowled } = sides(meaning, balls);
  switch (meaning.intent) {
    case 'score': case 'score_and_crease': return batted;
    case 'chase': case 'chase_in_hits': case 'result': case 'score_and_chase': return balls; // a chase also depends on the first innings
    case 'run_rate': return meaning.team ? batted : balls; // both innings, to compare
    case 'overs_left': case 'where_now': case 'match_length': return now;
    case 'partnership': return partnershipBalls(now);
    case 'batting_at': {
      const { player, over, team } = meaning;
      const side = TEAMS.find((t) => (player ? t.players.includes(player) : t.name === (team ?? last.battingTeam)))!.players;
      const name = side[(player ? side.indexOf(player) + 2 : over ?? 0) - 1];
      return balls.filter((b) => b.striker === name);
    }
    case 'wickets': {
      const fell = (meaning.team ? batted : now).filter((b) => b.wicket);
      return fell.length || meaning.team ? fell : balls.filter((b) => b.wicket).slice(-1);
    }
    case 'top_scorer': {
      if (!batted.length) return [];
      const names = topScorers(buildScorecard(batted)).map((b) => b.name);
      return batted.filter((b) => names.includes(b.striker));
    }
    case 'best_bowler': {
      if (!bowled.length) return [];
      const best = bestBowler(buildScorecard(bowled));
      return best.wickets ? bowled.filter((b) => b.bowler === best.name) : [];
    }
    case 'scorer_and_bowler': {
      const behind = [...ballsBehind({ ...meaning, intent: 'top_scorer' }, balls, current), ...ballsBehind({ ...meaning, intent: 'best_bowler' }, balls, current)];
      return balls.filter((b) => behind.includes(b));
    }
    case 'bowler_left': return balls.filter((b) => b.bowler === meaning.player);
    case 'crease_figures': return now.filter((b) => !now.some((out) => out.wicket?.batter === b.striker)); // the two not out
    case 'player': {
      const name = meaning.player && findPlayer(meaning.player);
      return balls.filter((b) => name && [b.striker, b.bowler, b.wicket?.batter].includes(name));
    }
    case 'extras': return balls.filter((b) => b.extraType);
    case 'fours': case 'sixes': {
      const runs = meaning.intent === 'fours' ? 4 : 6;
      const name = meaning.player && findPlayer(meaning.player);
      return batted.filter((b) => b.batRuns === runs && (!name || b.striker === name));
    }
    case 'over': return (meaning.team ? batted : now).filter((b) => b.over === (meaning.over ?? 0) - 1);
    case 'score_after': {
      const innings = meaning.team ? batted : now;
      return innings.some((b) => b.over === meaning.over! - 1 && b.overComplete) ? innings.filter((b) => b.over < meaning.over!) : [];
    }
    case 'last_overs': return lastOvers(meaning.team ? batted : now, meaning.over ?? 1).balls;
    case 'best_economy': case 'worst_economy': {
      const names = byEconomy(bowled, meaning.intent === 'best_economy').map((b) => b.name);
      return bowled.filter((b) => names.includes(b.bowler));
    }
    case 'wide': case 'noball': case 'bye': case 'legbye': {
      const name = meaning.player && findPlayer(meaning.player);
      return batted.filter((b) => b.extraType === meaning.intent && (!name || b.bowler === name));
    }
    case 'dot_balls': return batted.filter(isDot);
    case 'biggest_over': return batted.length ? biggestOver(batted) : [];
    case 'last_ball': case 'at_the_crease': return [last];
    case 'strike_rate': {
      const name = bestStriker(batted)?.name;
      return batted.filter((b) => b.striker === name);
    }
    case 'fall_of_wicket': {
      const name = meaning.player && findPlayer(meaning.player);
      const nth = meaning.wicket ?? 0;
      const out = name ? balls.find((b) => b.wicket?.batter === name) : (meaning.team ? batted : now).filter((b) => b.wicket).at(nth < 0 ? nth : nth - 1);
      return out ? [out] : [];
    }
    case 'leaders': return meaning.team ? batted : now;
    case 'compare': case 'win_chance': case 'ahead': case 'good_score': return balls;
    case 'summary': return batted;
    case 'projected': case 'balls_left': return now;
    case 'wickets_left': case 'all_out': return (meaning.team ? batted : now).filter((b) => b.wicket);
    case 'wickets_needed': return now.filter((b) => b.wicket);
    case 'maidens': return maidenOvers(bowled).flat();
    case 'most_conceded': {
      const names = mostConceded(bowled).map((b) => b.name);
      return bowled.filter((b) => names.includes(b.bowler));
    }
    default: return [];
  }
}

/** The bowler or bowlers who have been hit for the most runs. */
function mostConceded(balls: BallEvent[]) {
  const { bowling } = buildScorecard(balls);
  const most = Math.max(...bowling.map((b) => b.runs));
  return bowling.filter((b) => b.runs === most);
}

const LEAST_BALLS = 6; // fewer than this and a strike rate says little
const POWERPLAY = 6; // overs

function bestStriker(balls: BallEvent[]) {
  const lines = buildScorecard(balls).batting.filter((b) => b.balls >= LEAST_BALLS);
  return lines.length ? lines.reduce((a, b) => (b.runs / b.balls > a.runs / a.balls ? b : a)) : null;
}

// About the pair, the over or the chase going on now, so no other innings has an answer.
const NOW_ONLY: Meaning['intent'][] = ['chase', 'chase_in_hits', 'partnership', 'overs_left', 'at_the_crease', 'last_ball', 'score_and_crease',
  'projected', 'balls_left', 'wickets_left', 'not_out', 'yet_to_bat'];

/** Every number here is worked out from the stored balls. The AI never writes any part of an answer. */
export function answerFrom({ also, ...asked }: Meaning, s: MatchState, balls: BallEvent[], lastResult?: string | null): string {
  if (also) { // several questions at once: all are answered, or none
    const all = new Set([asked, ...also].map((one) => answerFrom(one, s, balls, lastResult))); // who is batting and who is bowling have one answer
    return all.has(REFUSAL) ? REFUSAL : [...all].join(' ');
  }
  const scope = asked.scope ?? {};
  if (asked.intent === 'help') return HELP;
  if (asked.intent === 'about') return ABOUT;
  if (asked.intent === 'unknown' || scope.unreadable) return asked.stranger ? STRANGER : asked.notHeld ? NOT_HELD : REFUSAL;
  let meaning = shaped(withInnings(asked, s), balls, s.innings);
  if (scope.currentBowler && ['player', 'bowler_left'].includes(meaning.intent)) {
    meaning = { ...meaning, player: balls.findLast((b) => b.innings === s.innings)?.bowler ?? null };
  }
  const card = buildScorecard(scope.innings && meaning.intent === 'player' ? sides(meaning, balls).batted : balls);
  const batting = s.teams[s.innings - 1]!.name;
  const now = balls.filter((b) => b.innings === s.innings);
  const legalLeft = s.oversPerInnings * 6 - s.legalBalls;
  if (meaning.intent === 'last_result') return detail(meaning, balls, null, balls, lastResult)!.answer;
  if (balls.length === 0) {
    if (meaning.intent === 'result' && lastResult) return `This match has only just started. The one before it: ${lastResult}.`;
    return 'The match has only just started, so there is nothing to report yet.';
  }

  const { team, batted, bowled } = sides(meaning, balls);
  if (meaning.eachTeam) {
    return s.teams.map((t) => (balls.some((b) => b.battingTeam === t.name)
      ? countAnswer({ ...meaning, team: t.name }, balls, s.innings) : `${t.name} have not batted yet.`)).join(' ');
  }
  const part = overPart(meaning, balls, s.innings);
  if (part) return part.answer;
  if (isPart(meaning)) return countAnswer(meaning, balls, s.innings);
  // Never give an answer about the whole match when only part of it was asked about.
  if (scope.overs && !['over', 'score_after', 'last_overs'].includes(meaning.intent)) return REFUSAL;
  if (scope.currentBowler && !['player', 'bowler_left', 'at_the_crease'].includes(meaning.intent)) return REFUSAL;
  // Wickets in hand can be asked of the side that has batted, too.
  if (meaning.intent === 'wickets_left' && team && team !== batting) {
    return batted.length ? `${team} finished with ${count(10 - batted.at(-1)!.score.wickets, 'wicket')} in hand, having lost ${batted.at(-1)!.score.wickets}.` : `${team} have not batted yet in this match.`;
  }
  if (NOW_ONLY.includes(meaning.intent) && ((team && team !== batting && !['chase', 'chase_in_hits'].includes(meaning.intent)) || (team && scope.innings && team !== batting))) return REFUSAL;
  // A team that is not batting now is answered from its own balls.
  const earlier = team && team !== batting ? team : null;
  const theirs = batted.at(-1);
  const needsTheirBalls: Meaning['intent'][] = ['score', 'wickets', 'run_rate', 'top_scorer', 'fours', 'sixes', 'biggest_over', 'score_after', 'last_overs', 'over'];
  if (earlier && !theirs && needsTheirBalls.includes(meaning.intent)) {
    return `${earlier} have not batted yet in this match.`;
  }

  const found = detail(meaning, balls, meaning.player && findPlayer(meaning.player), bowled);
  if (found) return found.answer;

  switch (meaning.intent) {
    case 'score_and_crease':
      return `${answerFrom({ ...meaning, intent: 'score' }, s, balls)} ${answerFrom({ ...meaning, intent: 'at_the_crease' }, s, balls)}`;
    case 'score': {
      if (earlier) return `${earlier} made ${theirs!.score.runs}/${theirs!.score.wickets} in ${theirs!.score.overs} overs.`;
      const line = `${batting} are ${s.runs}/${s.wickets} after ${formatOvers(s.legalBalls)} overs.`;
      return s.target ? `${line} ${s.teams[0].name} made ${s.target - 1}.` : line;
    }
    case 'chase':
      if (!s.target) return `There is no target yet. ${batting} are batting first.`;
      return `${batting} need ${count(s.target - s.runs, 'run')} from ${count(legalLeft, 'ball')} to reach the target of ${s.target}. The required rate is ${runRate(s.target - s.runs, legalLeft).toFixed(2)}.`;
    case 'chase_in_hits': {
      const line = answerFrom({ ...meaning, intent: 'chase' }, s, balls);
      if (!s.target) return line;
      const [sixes, fours] = [count(Math.ceil((s.target - s.runs) / 6), 'six'), count(Math.ceil((s.target - s.runs) / 4), 'four')];
      return `${line} It would take ${meaning.runs === 6 ? sixes : meaning.runs === 4 ? fours : `${sixes} or ${fours}`}.`;
    }
    case 'wickets_needed': { // only of the innings going on, and always by the side that is bowling in it
      if (typeof scope.innings === 'number' && scope.innings !== s.innings) return REFUSAL;
      const line = `${s.teams[2 - s.innings]!.name} need ${count(10 - s.wickets, 'more wicket')} to bowl ${batting} out`;
      return s.target ? `${line}, or to keep them below ${s.target - 1} for ${count(legalLeft, 'more ball')}.` : `${line}.`; // one run short of the target is a tie
    }
    case 'run_rate': {
      if (earlier) return `${earlier} scored at ${theirs!.score.runRate.toFixed(2)} runs an over.`;
      const line = `${batting} are scoring at ${runRate(s.runs, s.legalBalls).toFixed(2)} runs an over.`;
      const first = balls.findLast((b) => b.innings === 1);
      return s.target && first ? `${line} ${first.battingTeam} scored at ${first.score.runRate.toFixed(2)}.` : line;
    }
    case 'wickets': {
      const lost = earlier ? theirs!.score.wickets : s.wickets;
      const line = `${earlier ?? batting} ${earlier ? 'lost' : 'have lost'} ${count(lost, 'wicket')}.`;
      const out = (team ? batted : balls).findLast((b) => b.wicket); // with no team named, it may be in the innings before
      if (!out) return line;
      const where = out.battingTeam === (earlier ?? batting) ? '' : ` in the ${out.battingTeam} innings`;
      return `${line} The last to fall was ${out.wicket!.batter}${where}, ${howOut(out)} at ball ${ballName(out)} with ${out.bowler} bowling.`;
    }
    case 'top_scorer': {
      const top = topScorers(team ? buildScorecard(batted) : card);
      const best = top[0]!.runs;
      const where = team ? `for ${team}` : 'of the match so far';
      if (top.length > 1) return `${listed(top.map((b) => b.name))} share the top score ${where}, with ${count(best, 'run')} each.`;
      return `${top[0]!.name} is the top scorer ${where}, with ${count(best, 'run')} off ${count(top[0]!.balls, 'ball')}.`;
    }
    case 'best_bowler': {
      if (!bowled.length) return `${team} have not bowled yet in this match.`;
      const best = bestBowler(team ? buildScorecard(bowled) : card);
      if (best.wickets === 0) return 'Nobody has taken a wicket yet.';
      return `${best.name} has the best figures ${meaning.byInnings ? `in the ${team} innings` : team ? `for ${team}` : 'so far'}: ${count(best.wickets, 'wicket')} for ${count(best.runs, 'run')} in ${best.overs} overs.`;
    }
    case 'player': {
      const name = meaning.player && findPlayer(meaning.player);
      if (!name) return REFUSAL;
      const bat = card.batting.find((b) => b.name === name);
      const bowl = card.bowling.find((b) => b.name === name);
      const parts = [];
      if (bat) {
        const rate = bat.balls ? `, strike rate ${((bat.runs * 100) / bat.balls).toFixed(2)}, ${count(balls.filter((b) => b.striker === name && isDot(b)).length, 'dot ball')}` : '';
        parts.push(`has scored ${count(bat.runs, 'run')} off ${count(bat.balls, 'ball')} (${count(bat.fours, 'four')}, ${count(bat.sixes, 'six')}${rate})${bat.out ? ' and is out' : ''}`);
      }
      if (bowl) {
        const legal = balls.filter((b) => b.bowler === name && b.legal);
        const economy = legal.length ? ` (economy ${((bowl.runs * 6) / legal.length).toFixed(2)}, ${count(legal.filter((b) => b.batRuns === 0).length, 'dot ball')})` : '';
        parts.push(`has taken ${count(bowl.wickets, 'wicket')} for ${count(bowl.runs, 'run')} in ${bowl.overs} overs${economy}`);
      }
      if (parts.length) return `${name} ${parts.join(', and ')}.`;
      return scope.innings && team ? `${name} has not batted or bowled in the ${team} innings.` : `${name} has not batted or bowled in this match yet.`;
    }
    case 'extras':
      return `${thereBe(card.extras)} ${count(card.extras, 'extra')} in the match so far, ${buildScorecard(now).extras} of them in this innings.`;
    case 'fours':
    case 'sixes': {
      const key = meaning.intent;
      const word = key === 'fours' ? 'four' : 'six';
      const name = meaning.player && findPlayer(meaning.player);
      if (name) {
        const bat = card.batting.find((b) => b.name === name);
        return bat ? `${name} has hit ${count(bat[key], word)} in the match so far.` : `${name} has not batted in this match yet.`;
      }
      const lines = (team ? buildScorecard(batted) : card).batting;
      const total = lines.reduce((n, b) => n + b[key], 0);
      const by = team ? `by ${team}` : 'in the match so far';
      if (total === 0) return `There have been no ${key} ${by}.`;
      const top = lines.reduce((a, b) => (b[key] > a[key] ? b : a));
      const last = batted.findLast((b) => b.batRuns === (key === 'fours' ? 4 : 6))!;
      return `${thereBe(total)} ${count(total, word)} ${by}. ${top.name} has hit ${top[key]}, and nobody has hit more. The last one was hit by ${last.striker} off ${last.bowler}, ball ${ballName(last)} of the ${last.battingTeam} innings.`;
    }
    case 'last_ball': {
      const b = balls.at(-1)!;
      const what = b.wicket ? `${b.wicket.batter} was out` : `${count(b.totalRuns, 'run')} came from it`;
      return `The last ball was ${ballName(b)}, ${b.bowler} to ${b.striker}: ${what}.`;
    }
    case 'over': {
      if (!meaning.over) return REFUSAL;
      // Fans count overs from 1, and the data counts from 0.
      const bowled = (team ? batted : now).filter((b) => b.over === meaning.over! - 1);
      if (!bowled.length) return `Over ${meaning.over} has not been bowled in ${team ? `the ${team}` : 'this'} innings.`;
      const wickets = bowled.filter((b) => b.wicket).length;
      const done = bowled.at(-1)!.overComplete ? 'produced' : 'has so far produced';
      return `Over ${meaning.over}, from ${bowled[0]!.bowler}, ${done} ${count(bowled.reduce((n, b) => n + b.totalRuns, 0), 'run')} and ${count(wickets, 'wicket')}.`;
    }
    case 'biggest_over': {
      const top = biggestOver(batted);
      const { over, battingTeam, bowler } = top[0]!;
      return `The biggest over so far was over ${over + 1} of the ${battingTeam} innings: ${count(runsIn(top), 'run')} off ${bowler}.`;
    }
    case 'at_the_crease': {
      const side = s.teams[s.innings - 1]!.players;
      return `${side[s.striker]} is on strike with ${side[s.nonStriker]} at the other end. ${now.at(-1)?.bowler ?? 'Nobody yet'} bowled the last ball.`;
    }
    case 'crease_figures': {
      const { batting: card } = buildScorecard(now);
      return atCrease(s).map((name, i) => {
        const bat = card.find((b) => b.name === name);
        const has = bat?.balls ? `has ${count(bat.runs, 'run')} off ${count(bat.balls, 'ball')} (strike rate ${((bat.runs * 100) / bat.balls).toFixed(2)})` : 'has not faced a ball yet';
        return `${name} ${has}${i ? ' at the other end' : ' and is on strike'}.`;
      }).join(' ');
    }
    case 'score_after': {
      const n = meaning.over ?? 0;
      if (n < 1) return REFUSAL;
      const innings = team ? batted : now;
      const end = innings.find((b) => b.over === n - 1 && b.overComplete);
      if (end) return `${end.battingTeam} were ${end.score.runs}/${end.score.wickets} after ${count(n, 'over')}.`;
      const final = innings.at(-1);
      if (final?.inningsComplete) return `${final.battingTeam} finished on ${final.score.runs}/${final.score.wickets} in ${final.score.overs} overs, so there is no score after ${n}.`;
      const done = innings.filter((b) => b.overComplete).length;
      return `Only ${count(done, 'over')} of this innings ${done === 1 ? 'is' : 'are'} complete, so there is no score after ${n} yet.`;
    }
    case 'last_overs': {
      const n = meaning.over ?? 1;
      if (n < 1) return REFUSAL;
      const { complete, wanted, balls: in_ } = lastOvers(team ? batted : now, n);
      if (!complete) return 'No over of this innings is complete yet.';
      if (!wanted.length) return `Only ${count(complete, 'over')} of this innings ${complete === 1 ? 'is' : 'are'} complete so far.`;
      const made = `brought ${count(runsIn(in_), 'run')} and ${count(in_.filter((b) => b.wicket).length, 'wicket')}.`;
      const innings = `the ${in_[0]!.battingTeam} innings`;
      return n === 1
        ? `Over ${wanted[0]! + 1}, the last complete one of ${innings}, was bowled by ${in_[0]!.bowler} and ${made}`
        : `The last ${n} complete overs of ${innings}, ${wanted[0]! + 1} to ${wanted.at(-1)! + 1}, ${made}`;
    }
    case 'best_economy': case 'worst_economy': {
      const top = byEconomy(bowled, meaning.intent === 'best_economy');
      if (!top.length) return 'Nobody has bowled a whole over yet.';
      const which = meaning.intent === 'best_economy' ? 'best' : 'worst';
      const rate = top[0]!.economy.toFixed(2);
      if (top.length > 1) return `${listed(top.map((b) => b.name))} share the ${which} economy, ${rate} runs an over.`;
      return `${top[0]!.name} has the ${which} economy so far: ${rate} runs an over (${count(top[0]!.runs, 'run')} in ${top[0]!.overs} overs).`;
    }
    case 'wide': case 'noball': case 'bye': case 'legbye': {
      const word = { wide: 'wide', noball: 'no-ball', bye: 'bye', legbye: 'leg-bye' }[meaning.intent];
      const name = meaning.player && findPlayer(meaning.player);
      const n = batted.filter((b) => b.extraType === meaning.intent && (!name || b.bowler === name)).length;
      return name ? `${name} has bowled ${count(n, word)} in the match so far.` : `${thereBe(n)} ${count(n, word)} in the match so far.`;
    }
    case 'dot_balls': {
      const n = batted.filter(isDot).length;
      return `${thereBe(n)} ${count(n, 'dot ball')} ${team ? `faced by ${team}` : 'in the match so far'}.`;
    }
    case 'partnership': {
      const side = s.teams[s.innings - 1]!.players;
      const since = partnershipBalls(now);
      return `${side[s.striker]} and ${side[s.nonStriker]} have added ${count(runsIn(since), 'run')} from ${count(since.filter((b) => b.extraType !== 'wide').length, 'ball')}.`;
    }
    case 'overs_left':
      return `${formatOvers(legalLeft)} overs are left in this innings.`;
    case 'strike_rate': {
      const best = bestStriker(batted);
      if (!best) return `Nobody has faced ${LEAST_BALLS} balls yet, so there is no best strike rate.`;
      const where = team ? `for ${team}` : 'of the match so far';
      return `${best.name} has the best strike rate ${where}: ${((best.runs * 100) / best.balls).toFixed(2)}, with ${count(best.runs, 'run')} off ${count(best.balls, 'ball')}. Only batters who have faced at least ${LEAST_BALLS} balls count.`;
    }
    case 'fall_of_wicket': {
      const name = meaning.player && findPlayer(meaning.player); // "the score when Teja got out"
      const innings = name ? balls.filter((b) => balls.some((x) => x.wicket?.batter === name && x.innings === b.innings)) : team ? batted : now;
      const falls = innings.filter((b) => b.wicket);
      const asked = meaning.wicket ?? 0; // -2 is the second last
      const n = name ? falls.findIndex((b) => b.wicket!.batter === name) + 1 : asked < 0 ? falls.length + 1 + asked : asked;
      if (name && !n) return detail({ ...meaning, intent: 'how_out' }, balls, name, bowled)!.answer;
      const nth = asked < 0 ? `${ORDINALS[-asked - 1]} last` : ORDINALS[n - 1];
      if (asked === 0 && !name || n > 10) return REFUSAL;
      const out = falls[n - 1];
      if (!out) return `Only ${count(falls.length, 'wicket')} ${falls.length === 1 ? 'has' : 'have'} fallen in the ${team ?? batting} innings, so there is no ${nth} wicket.`;
      return `${out.battingTeam} were ${out.score.runs}/${out.score.wickets} at ball ${ballName(out)} when the ${nth} wicket fell: ${out.wicket!.batter}, ${howOut(out)} with ${out.bowler} bowling.`;
    }
    case 'leaders': {
      const innings = team ? batted : now;
      if (!innings.length) return 'No ball of this innings has been bowled yet.';
      const lines = buildScorecard(innings);
      const top = topScorers(lines);
      const best = bestBowler(lines);
      const takers = best.wickets ? `${best.name} has the most wickets, ${best.wickets}` : 'nobody has taken a wicket';
      return `In the ${innings[0]!.battingTeam} innings, ${listed(top.map((b) => b.name))} ${top.length > 1 ? 'share' : 'has'} the top score, ${count(top[0]!.runs, 'run')}, and ${takers}.`;
    }
    case 'compare': {
      const [one, two] = [1, 2].map((i) => balls.findLast((b) => b.innings === i));
      if (!one || !two) return `${s.teams[1].name} have not batted yet, so there is only one innings so far.`;
      const made = (b: BallEvent) => `${b.score.runs}/${b.score.wickets} in ${b.score.overs} overs (${b.score.runRate.toFixed(2)} an over)`;
      const line = `${one.battingTeam} made ${made(one)}. ${two.battingTeam} ${two.inningsComplete ? 'made' : 'have'} ${made(two)}.`;
      const overs = balls.filter((b) => b.innings === 2 && b.overComplete).length;
      const then = balls.find((b) => b.innings === 1 && b.overComplete && b.over === overs - 1);
      return !two.inningsComplete && then ? `${line} After ${count(overs, 'over')}, ${one.battingTeam} were ${then.score.runs}/${then.score.wickets}.` : line;
    }
    case 'projected': {
      if (s.target) return `${batting} are chasing, so there is no projected total. They need ${count(s.target - s.runs, 'run')} from ${count(legalLeft, 'ball')}.`;
      if (s.legalBalls < 6) return 'It is too early to project a total. Ask again after the first over.';
      const total = Math.round(s.runs + (s.runs / s.legalBalls) * legalLeft);
      return `At the current run rate of ${runRate(s.runs, s.legalBalls).toFixed(2)}, ${batting} would finish on about ${total}. That is a projection, not a promise.`;
    }
    case 'on_track': {
      if (!s.target) return `There is no target yet, so there is no rate to keep up with. ${batting} are batting first, at ${runRate(s.runs, s.legalBalls).toFixed(2)} runs an over.`;
      const [now_, needed] = [runRate(s.runs, s.legalBalls), runRate(s.target - s.runs, legalLeft)];
      return `${batting} are scoring at ${now_.toFixed(2)} runs an over and need ${needed.toFixed(2)}, so they are ${now_ >= needed ? 'ahead of' : 'behind'} the rate. They need ${count(s.target - s.runs, 'run')} from ${count(legalLeft, 'ball')}.`;
    }
    case 'win_chance': {
      if (meaning.isAhead && s.target) return `Nobody can know yet. ${answerFrom({ ...meaning, isAhead: false }, s, balls)}`;
      if (!s.target) return `It is too early to say. ${batting} are batting first and are ${s.runs}/${s.wickets} after ${formatOvers(s.legalBalls)} overs. The win chance is worked out during the chase.`;
      // The same sum as the scoreboard's, so the two always agree.
      const { win, tie } = chaseChance(s.target - s.runs, legalLeft, 10 - s.wickets);
      const lose = 1 - win - tie;
      const level = 100 - Math.round(win * 100) - Math.round(lose * 100);
      const said = (chance: number) => percent(chance).replace('<', 'less than ').replace('>', 'more than ');
      return `${batting} have ${/^(?:8|11%|18%)/.test(said(win)) ? 'an' : 'a'} ${said(win)} chance of winning and ${s.teams[0].name} ${said(lose)}${level > 0 ? `, with ${level}% for a tie` : ''}. It comes from the same odds the match is bowled with.`;
    }
    case 'bowler_left': {
      const name = meaning.player && findPlayer(meaning.player);
      const bowling = s.teams.findIndex((t) => name && t.players.includes(name)) === 0 ? 2 : 1; // the first side bowls in the second innings
      const turn = s.teams[2 - bowling]!.players.slice(-BOWLERS).indexOf(name ?? '');
      if (!name) { // "which bowlers have overs left": everyone of the side now bowling
        return s.teams[2 - s.innings]!.players.slice(-BOWLERS).map((bowler) => answerFrom({ ...meaning, player: bowler, team: null }, s, balls)).join(' ');
      }
      if (turn < 0) return `${name} is not one of the ${BOWLERS} bowlers in this match.`;
      const all = Array.from({ length: s.oversPerInnings }, (_, over) => over % BOWLERS).filter((x) => x === turn).length;
      const done = balls.filter((b) => b.bowler === name && b.legal).length;
      if (bowling < s.innings) return `${name} has finished bowling, with ${formatOvers(done)} overs. That innings is over.`;
      const left = all * 6 - done;
      return `${name} has ${left ? `${left % 6 ? formatOvers(left) : left / 6} of ${count(all, 'over')}` : 'no overs'} left${done ? `, having bowled ${formatOvers(done)}` : bowling > s.innings ? ', and will bowl in the next innings' : ', and has not bowled yet'}.`;
    }
    case 'balls_left':
      return `${batting} have ${count(legalLeft, 'ball')} left in this innings.`;
    case 'where_now': {
      const bowled = s.legalBalls ? `${formatOvers(s.legalBalls)} overs have been bowled` : 'It is about to begin';
      return `This is over ${Math.min(Math.floor(s.legalBalls / 6) + 1, s.oversPerInnings)} of the ${batting} innings, the ${s.innings === 1 ? 'first' : 'second'} innings of the match. ${bowled}.`;
    }
    case 'score_and_chase':
      return `${answerFrom({ ...meaning, intent: 'score' }, s, balls)} ${answerFrom({ ...meaning, intent: 'chase' }, s, balls)}`;
    case 'scorer_and_bowler':
      return `${answerFrom({ ...meaning, intent: 'top_scorer' }, s, balls)} ${answerFrom({ ...meaning, intent: 'best_bowler' }, s, balls)}`;
    case 'powerplay': {
      const over = Math.floor(s.legalBalls / 6) + 1;
      const end = now.find((b) => b.over === POWERPLAY - 1 && b.overComplete);
      if (!end) return `The powerplay is still on: it is the first ${POWERPLAY} overs, and this is over ${over} of the ${batting} innings.`;
      return `The powerplay is over. It is the first ${POWERPLAY} overs, and this is over ${Math.min(over, s.oversPerInnings)} of the ${batting} innings. They were ${end.score.runs}/${end.score.wickets} at the end of it.`;
    }
    case 'match_length':
      return `Each side bats for ${s.oversPerInnings} overs. ${answerFrom({ ...meaning, intent: 'where_now' }, s, balls)}`;
    case 'batting_at': { // at a number, or after a named batter
      const after = meaning.player && findPlayer(meaning.player);
      const side = s.teams.find((t) => (after ? t.players.includes(after) : t.name === (team ?? batting)))!;
      const number = after ? side.players.indexOf(after) + 2 : meaning.over ?? 0;
      const name = side.players[number - 1];
      if (!name) return after ? `${after} is the last to bat for ${side.name}.` : `${side.name} have ${side.players.length} players.`;
      return `${name} bats at number ${number} for ${side.name}. ${answerFrom({ ...meaning, intent: 'player', player: name, team: null }, s, balls)}`;
    }
    case 'all_out': {
      if (!earlier) return `No. ${batting} have lost ${count(s.wickets, 'wicket')} and have ${10 - s.wickets} in hand.`;
      if (!theirs) return `${earlier} have not batted yet in this match.`;
      const { runs, wickets, overs } = theirs.score;
      return wickets === 10 ? `Yes. ${earlier} were all out for ${runs} in ${overs} overs.` : `No. ${earlier} finished on ${runs}/${wickets} in ${overs} overs.`;
    }
    case 'wickets_left':
      return `${batting} have ${count(10 - s.wickets, 'wicket')} in hand, having lost ${s.wickets}.`;
    case 'not_out': {
      const side = s.teams[s.innings - 1]!.players;
      return `${side[s.striker]} and ${side[s.nonStriker]} are at the crease, not out.`;
    }
    case 'yet_to_bat': {
      const [next, ...rest] = s.teams[s.innings - 1]!.players.slice(s.nextBatter);
      if (!next) return `Nobody is left to bat for ${batting}.`;
      return `${next} is next in for ${batting}.${rest.length ? ` Still to bat after that: ${rest.join(', ')}.` : ''}`;
    }
    case 'most_conceded': {
      if (!bowled.length) return `${team} have not bowled yet in this match.`;
      const top = mostConceded(bowled);
      if (top.length > 1) return `${listed(top.map((b) => b.name))} have conceded the most runs, ${top[0]!.runs} each.`;
      return `${top[0]!.name} has conceded the most runs: ${top[0]!.runs} in ${top[0]!.overs} overs.`;
    }
    case 'maidens': {
      const overs = maidenOvers(bowled);
      if (!overs.length) return 'No maiden over has been bowled yet.';
      const by = listed([...new Set(overs.map((o) => o[0]!.bowler))]);
      return `${thereBe(overs.length)} ${count(overs.length, 'maiden over')}, by ${by}.`;
    }
    case 'batted_first': {
      const [first, second] = s.teams;
      return s.target ? `${first.name} batted first, and ${second.name} are batting now.` : `${first.name} are batting first, and ${second.name} are bowling.`;
    }
    case 'teams':
      return `${s.teams[0].name} are playing ${s.teams[1].name}. ${s.teams[0].name} ${s.target ? 'batted' : 'are batting'} first.`;
    case 'keepers': { // the first name in each side
      const named = s.teams.filter((t) => !team || meaning.byInnings || t.name === team);
      return `${listed(named.map((t, i) => `${t.players[0]}${i ? '' : ' keeps wicket'} for ${t.name}`))}.`;
    }
    case 'good_score':
      return `I leave the verdict to you, but here are the numbers. ${answerFrom({ ...meaning, intent: s.target ? 'ahead' : 'projected' }, s, balls)}`;
    case 'ahead': {
      if (!s.target) return `There is nothing to compare with yet. ${batting} are batting first and are ${s.runs}/${s.wickets}.`;
      if (!s.legalBalls) return `The chase has only just begun. ${s.teams[0].name} made ${s.target - 1}.`;
      const before = balls.filter((b) => b.innings === 1);
      const then = (before.filter((b) => b.legal)[s.legalBalls - 1] ?? before.at(-1)!).score;
      const lead = s.runs - then.runs;
      const where = lead ? `${count(Math.abs(lead), 'run')} ${lead > 0 ? 'ahead' : 'behind'}` : 'level on runs';
      return `After ${formatOvers(s.legalBalls)} overs, ${batting} are ${s.runs}/${s.wickets}. ${s.teams[0].name} were ${then.runs}/${then.wickets} at the same stage, so ${batting} are ${where}.`;
    }
    case 'players': {
      const named = team && !meaning.byInnings ? s.teams.filter((t) => t.name === team) : s.teams;
      return `${named.length > 1 ? 'Each team has' : `${team} have`} ${count(named[0]!.players.length, 'player')}. ${named.map((t) => `${t.name}: ${t.players.join(', ')}.`).join(' ')}`;
    }
    case 'summary': {
      const parts: Meaning['intent'][] = team ? ['score', 'top_scorer'] : s.target ? ['score', 'chase', 'top_scorer', 'best_bowler'] : ['score', 'top_scorer', 'best_bowler'];
      return parts.map((intent) => answerFrom({ ...meaning, intent }, s, balls)).join(' ');
    }
    case 'result':
      if (!s.target) return `The match is still going. ${batting} are ${s.runs}/${s.wickets} in the first innings.`;
      return `The match is still going. ${batting} need ${count(s.target - s.runs, 'more run')} to win.`;
    default:
      return REFUSAL;
  }
}
