// Reads a question without the AI. It must be a sentence that code knows as a whole, or a count that every word fits.
// With one word left over the answer is null, and the AI has a try, because that word may change the meaning.
import type { Dismissal, Meaning, Measure } from './meaning.js';
import { normalise, NTH, NTH_LAST, NUMBER_WORDS, ORDINALS, readScope, toNumber, type Scope } from './scope.js';
import { readTally } from './tally.js';
import { TEAMS } from './teams.js';

export const PLAYERS = TEAMS.flatMap((t) => t.players);

const PARTS = new Map(PLAYERS.flatMap((p) => p.toLowerCase().split(' ').map((part) => [part, p] as const)));
// "More" is also a surname here, and "how many more runs" is not about him.
const QUANTITY_MORE = /\b(?:(?:how (?:many|much)|any|some|one|no|\d+) more\b|(?<=(?:scored|made|taken|or) )more\b|more (?=runs?\b|balls?\b|overs?\b|wickets?\b|six(?:es)?\b|fours?\b|boundar|extras?\b|than\b))/g;
const ANY_NAME = new RegExp(`\\b(?:${[...PLAYERS.map((p) => p.toLowerCase()), ...[...PARTS.keys()].filter((part) => part.length > 2)].join('|')})\\b`, 'g');

/** Every player a text names, in the order named, and the text with each name written as @. */
export function namesIn(text: string) {
  const names: string[] = [];
  const blanked = text.toLowerCase().replace(QUANTITY_MORE, ' ').replace(ANY_NAME, (found) => {
    names.push(PLAYERS.find((p) => p.toLowerCase() === found) ?? PARTS.get(found)!);
    return '@';
  }).replace(/@(\s+@)+/g, (run) => (new Set(names).size === 1 ? '@' : run));
  return { names: [...new Set(names)], blanked };
}

/** Find the player a question means. Two matches, such as a shared surname, count as none. */
export function findPlayer(text: string): string | null {
  const { names } = namesIn(text);
  return names.length === 1 ? names[0]! : null;
}

// "Who's bowling and how many has he gone for" says itself who "he" is.
const NOW_PLAYING = /\b(?:who|which (?:bowler|batter|batsman|player))(?:['’]?s| is)? (?:now |currently )?(?:bowling|batting|on strike)\b/i;
// "Which bowler has bowled his full quota" does too.
const HIS_OWN = /\b(?:who|which (?:bowlers?|batters?|batsm[ae]n|players?)|any(?:one|body)|any (?:bowler|batter|batsman))\b.*\bhis (?:full |entire |whole |four |4 )*(?:quota|spell|overs|fifty|century|hundred|50|100)\b/i;
const THEY = /\b(?:they|them|their)\b/i;
const HIS = /\b(?:his|him|uska|uske|uski)\b|(?<=\b(?:did|does|has|is|was|can) )he\b|\bhe\b(?= (?:has|is|was|got|did)\b)/gi;

/**
 * "What is his strike rate?" is about the player just spoken of, so code puts the name in. `before` is
 * the last question and its answer. Returns null when they do not point to exactly one player.
 */
export function followUp(question: string, before: string[] = []): string | null {
  // "How many wickets did they lose?" after a question about one team is about that team.
  const team = findTeam(before[0] ?? '');
  if (team && THEY.test(question) && !findTeam(question)) return question.replace(THEY, (word) => (/^their$/i.test(word) ? `${team}'s` : team));
  if (!question.match(HIS) || namesIn(question).names.length || NOW_PLAYING.test(question) || HIS_OWN.test(question)) return question;
  const [asked = '', answered = ''] = before;
  const earlier = namesIn(spelled(asked)).names;
  // Answers write names in full, and "nobody has hit more" is not about Siddhant More.
  const names = earlier.length ? earlier : PLAYERS.filter((p) => answered.includes(p));
  return names.length === 1 ? question.replace(HIS, (word) => (/^(?:his|usk[aei])$/i.test(word) ? `${names[0]}'s` : names[0]!)) : null;
}

// The common ways to spell these names, which is how a phone writes down a spoken question. It is a fixed list,
// because a rule for names that sound alike also turned Raina into Rane and Curran into Charan.
const SPELLINGS = new Map(Object.entries({
  varma: 'verma', shaikh: 'sheikh shaik sheik', goud: 'gowda gaud', jadhav: 'jadav', bhosle: 'bhosale', kulkarni: 'kulkarny',
  karthik: 'kartik', naidu: 'naidoo', siddhant: 'siddharth siddhanth', uday: 'udai', yadav: 'yadev', imran: 'emran imraan',
  gokhale: 'gokhle', merchant: 'merchand', tambe: 'tambay', pednekar: 'padnekar', teja: 'tejaa', rahim: 'raheem',
  ishaan: 'ishan eshaan', kabir: 'kabeer', sawant: 'sawanth', vikram: 'vikrum', nikhil: 'nikil',
}).flatMap(([name, others]) => others.split(' ').map((other) => [other, name] as const)));

/** A player's name spelled another common way, typed with one letter missing, or "Yadavs" for Yadav's, is put right. Short names are left alone. */
export function spelled(question: string): string {
  return question.replace(/\p{L}{4,}/gu, (word) => {
    const typed = word.toLowerCase();
    if (PARTS.has(typed) || KNOWN_WORDS.has(typed) || BESIDE_A_NAME.has(typed)) return word; // "rahi" is a word, not Rahim
    if (SPELLINGS.has(typed)) return SPELLINGS.get(typed)!;
    if (typed.endsWith('s') && SPELLINGS.has(typed.slice(0, -1))) return `${SPELLINGS.get(typed.slice(0, -1))}'s`;
    if (typed.endsWith('s') && PARTS.has(typed.slice(0, -1))) return `${word.slice(0, -1)}'s`;
    const near = [...PARTS.keys()].filter((part) => part.length === typed.length + 1 && part.length > 4
      && [...part].some((_, i) => part.slice(0, i) + part.slice(i + 1) === typed));
    return near.length === 1 ? near[0]! : word;
  });
}

/** Find the team a question means, by any word of its name. Both teams together count as none. */
export function findTeam(text: string): string | null {
  const words = new Set((/[^\x20-\x7e]/.test(text) ? normalise(text) : text.toLowerCase()).split(/[^\p{L}]+/u));
  const found = TEAMS.filter((t) => t.name.toLowerCase().split(' ').some((part) => words.has(part)));
  return found.length === 1 ? found[0]!.name : null;
}

// Things no ball records, and things the balls could tell but no answer below is for.
const NOT_IN_DATA = /\bkm\b|kmph|kph|km\/h|speed|how fast|how far|distance|average|career|season|yesterday|(last|previous) (match|game)|\bp[ie]+ch+h?l[aei] (?:match|game)\b|\bin (?:19|20)\d\d\b|\bin the finals?\b(?! (?:\d+|two|three|four|five|six|seven|eight|nine|ten|few|overs?|balls?|stages?)\b)|weather|\btoss\b|ticket|stadium|umpire|captain|predict|\bwho will\b|\bwill\b.*\bwin\b|(man|player) of the match|\b(?:biggest|longest|largest|farthest|furthest|huge\w*|lamb[aei]|bada) (?:six(?:er)?|four|hit|shot|chh?akk?a)\b|\bhow (?:long|big) (?:was|is) (?:that|the|this)(?: last)? (?:six|four|hit|shot)\b|\bvenue\b|\brain(?:s|ing)?\b|\bjeete(?:ga|gi|nge)\b|\bdrop(?:s|ped)?\b|\bpitch\b|\bnext (?:over|ball)\b|\bagla over\b|\b(?:drs|reviews?|crowd|audience|spectators|jersey)\b|\bstart(?:ing)? time\b|\b(?:when|what time|kab)\b.*\b(?:start(?:s|ed)?|begin|began|shuru|khatam|end)\b|where .*(match|play)/;
const NOT_WORKED_OUT = new RegExp([
  '(second|third|2nd|3rd)[ -](highest|best|top|most)', 'overs? .*\\bno (?:runs?|wickets?|fours?|sixes|boundar|extras?)', '\\bopen(?:ed|ers?)\\b',
  '\\bruns?\\b.*\\b(?:free hits?|singles|twos)\\b', '\\b(?:free hits?|singles|twos)\\b.*\\bruns?\\b', '\\bmost (?:twos|doubles|free hits)\\b',
].join('|'));

// Whole questions, with each player's name written as @. Nothing else may be in them, so that a
// question which only looks like one of these is left to the rules below, or to the AI.
type Template = [RegExp, (found: RegExpMatchArray, names: string[]) => Partial<Meaning> & Pick<Meaning, 'intent'>];
const one = (intent: Meaning['intent'], more: Partial<Meaning> = {}) => () => ({ intent, ...more });
const FIFTY = '(fift(?:y|ies)|half centur(?:y|ies)|50s?|centur(?:y|ies)|hundreds?|100s?|pacha+s|ardh ?shatak|shatak)';
const HITS = { singles: 1, twos: 2, doubles: 2, threes: 3, fours: 4, sixes: 6 } as const;
const dismissal = (word: string): Dismissal => (/run/.test(word) ? 'runout' : /stump/.test(word) ? 'stumped' : /lbw|leg/.test(word) ? 'lbw' : /bowl/.test(word) ? 'bowled' : 'caught');
const mark = (word: string): 50 | 100 => (/centur|hundred|100|shatak/.test(word) && !/half|ardh/.test(word) ? 100 : 50);
/** A whole question about one thing, with nothing around it but these small words. `must` is a word it has to have somewhere. */
const about = (thing: string, small: string, must = '') => {
  const word = `(?:${small.trim().split(/\s+/).join('|')})`;
  return new RegExp(`^${must && `(?=.*${must})`}(?:${word} )*(?:${thing})(?: ${word})*$`);
};
const ANYONE_DID = `has have had was were is are did does do there been be any a an the of in this match game today so far yet who which what how many times most longest
  they their team side anyone anybody someone player batter batsman bowler hit hits got get took taken take made bowled scored lose lost fall fell fallen kya kisi ne hua hui hue lage laga gire hai hain li liya mare maare @`;
const ROW = '(six(?:es)?|fours?|boundar(?:y|ies)|dot balls?|dots|wickets?)';
const THIS_RATE = '(?:at|with) (?:this|the current|the same|their current|this current) (?:run )?(?:rate|pace)';
const GET_THERE = '(?:win(?: (?:it|this|the (?:match|game)))?|get there|make it|get (?:them|it|the runs)|chase (?:it|this|them)(?: down)?|reach (?:it|the target))';
const NEED = 'need(?:s|ed)?|require(?:s|d(?! (?:run )?rate))?|chahiye';
const NEEDED = new RegExp(`\\b(?:${NEED})\\b`);
const HIT = '(?:six(?:es)?|chh?akk?[ae]|fours?|chauk[ae]|boundar(?:y|ies))';
const TO_NEED = `how many much more do does are is will would have has to they the their them team side batting bowling fielding bowlers batters still a an any some just now abhi
  win winning it this match game for from here get there hit take fall bowl out all reach target jeetne ke liye ko kitn[aei] aur hai hain he lagenge lagane marne maarne need needs needed require requires required chahiye`;
const isYesNo = (found: RegExpMatchArray) => ({ isYesNo: !/\b(?:most|longest|who|which)\b/.test(found[0]) });
const rowOf = (word: string): NonNullable<Meaning['row']>['of'] => (/^six/.test(word) ? 'sixes' : /^four/.test(word) ? 'fours' : /^dot/.test(word) ? 'dot_balls' : /^wick/.test(word) ? 'wickets' : 'boundaries');
const TEMPLATES: Template[] = [
  // The everyday questions, with "more" already taken out of the outline. The AI has read "kitne chhakke lage" as a question about wickets.
  [/^(?:what (?:is |s |was )?|show me )?(?:the )?(?:current |live |latest )?(?:(?:cricket |match )?score|total)$|^(?:live )?(?:cricket |match )?score (?:kya|kitn[ae]|batao)(?: (?:hai|he|hua))?$|^(?:kya|kitna) score(?: hai)?$|^score (?:bata|bol) (?:do|de|dena)$/, one('score')],
  // How the match stands, in the words a friend would use.
  [/^(?:match )?(?:ka |ki |ke )?(?:kya |kaisa )?(?:haal|haalat|scene|situation|position|status) (?:kya )?(?:hai|he|batao|chal raha hai)?(?: match (?:ka|ki))?$|^(?:match )?(?:kya|kaisa) (?:chal|ho) (?:raha|rha) (?:hai|he)(?: match (?:mein|me))?$|^(?:what (?:is |s )|tell me )?(?:the )?(?:match )?(?:situation|status|position)(?: of the (?:match|game))?$|^(?:what (?:is |s )|whats )(?:going on|happening|up)(?: (?:in )?(?:the |this )?(?:match|game))?$|^how (?:is |s )(?:the |this )?(?:match|game) (?:going|looking)$/,
    one('score')],
  [/^(?:match )?(?:kaun|kon)(?: ?si team| team)? (?:jeet|jit) (?:raha|rahi|rahe|rha) (?:hai|he|hain)$|^(?:kaun|kon) (?:aage|jeetne wala) (?:hai|he)$|^(?:who|which (?:team|side)) (?:is |s )?(?:winning|ahead|on top|leading)(?: (?:the |this )?(?:match|game|it))?(?: (?:and|aur) by how much)?$/,
    one('win_chance')],
  // "How many more overs" has already lost its "how many more" here.
  [/^(?:how many )?overs? (?:does |do |has |have |is |can )?@ (?:have |has |got |can )?(?:left|remaining|to bowl|bowl|to go)(?: to bowl)?$|^@ (?:ke |ka |has |have )?(?:kitne )?(?:how many )?overs? (?:bache|bacha|baki|left|remaining)(?: hain?)?$|^(?:how many )?overs? (?:are |is )?(?:left|remaining) (?:for|with) @$|^(?:does |do |has |have )?@ (?:still )?(?:have |has |got )?any overs? (?:left|remaining)(?: to bowl)?$|^(?:how many )?overs? can @ (?:still )?bowl$|^can @ (?:still )?bowl (?:(?:another|any|one) )?overs?$|^(?:has|is) @ (?:finished|done|completed)(?: with)? (?:all )?(?:his |their )?(?:overs|quota)$/,
    (_, [player]) => ({ intent: 'bowler_left', player })],
  // Every word is named: "and what is his strike rate in the tournament" must not get this match's figure.
  [/^(?:who|which (?:batter|batsman|player)) (?:is |s )?(?:batting|on strike) (?:right now |now |currently )?(?:and|aur) (?:how (?:many|much)(?: runs| balls)? (?:has |have |did |does |do |is |are )?(?:he|she|they)(?: (?:scored?|made|make|got|get|hit|have|has|faced?|played|on|batting on))?|(?:at )?(?:what (?:is |are |s )?)?(?:his |her |their |the )?(?:current )?(?:runs|score|strike rate|figures))$/,
    one('crease_figures')],
  [/^(?:who|which bowler) (?:is |s )?bowling (?:right now |now |currently )?(?:and|aur) (?:(?:for )?how (?:many|much)(?: runs| wickets| overs| balls)? (?:has |have |did |does |do |is |are )?(?:he|she|they)(?: (?:gone(?: for)?|conceded?|given(?: away)?|gave(?: away)?|taken?|took|got|get|have|has|bowled|bowl))?|(?:what (?:is |are |s )?)?(?:his |her |their |the )?(?:current )?(?:figures|economy(?: rate)?|runs|wickets))$/,
    one('player', { scope: { currentBowler: true } })],
  // "How many sixes do they need to win?", "how many wickets do they need?"
  [about(`(${HIT}(?: (?:and|or|aur|ya) ${HIT})?|wickets?)`, TO_NEED, `\\b(?:${NEED}|ha(?:ve|s) to|to win|w(?:ould|ill) win|jeetne)\\b`), ([, thing]) => {
    if (/^wicket/.test(thing!)) return { intent: 'wickets_needed' };
    const [isSix, isFour] = [/six|chh?ak/.test(thing!), /four|chau/.test(thing!)];
    return { intent: 'chase_in_hits', runs: isSix === isFour ? undefined : isSix ? 6 : 4 };
  }],
  [/^(?:what (?:is |s |was )?)?(?:the )?(?:target|require(?:d)? (?:run )?rate|(?:run ?)?rate (?:is )?(?:required|needed)|(?:run ?)?rate do they need)$|^how many runs (?:per|a|an|each|every) ball (?:do |does |are )?(?:they )?(?:need(?:ed)?|required?)(?: to win)?$|^how many (?:more )?runs (?:(?:do|does|are) )?(?:they )?(?:still )?(?:need|needed|required)(?: to win)?$|^(?:aur |ko )?(?:jeetne (?:ke liye|ko) )?kitne runs? (?:aur )?chahiye(?: hain?)?(?: jeetne (?:ke liye|ko))?$|^(?:how (?:much|many)(?: runs| more)? (?:(?:is|are) )?(?:needed )?)?to win$|^(?:what (?:is |s )?)?(?:the )?asking rate$|^(?:what (?:is |s )?)?(?:the )?(?:equation|rrr)$/, one('chase')],
  [/^(?:what (?:is |s )?)?(?:the )?(?:current )?(?:run rate|c?rr)(?: kya hai)?$|^(?:what (?:is |s )?)?(?:the )?current rate$/, one('run_rate')],
  [/^(?:are |is )?(?:they |(?:the )?(?:team|side|chase) )?(?:still )?(?:ahead of|behind|on|above|below|up with|keeping up with) (?:the )?(?:required |asking |needed )?(?:run )?(?:rate|track)(?: (?:to win|for (?:the )?win))?$/, one('on_track')],
  // "If they score at this rate, will they win?"
  [new RegExp(`^(?:if (?:they|the (?:team|side)) (?:score|bat|play|go on|carry on|continue|keep (?:going|scoring|batting)) )?${THIS_RATE} (?:will|can|would|could) (?:they |the (?:team|side) )?${GET_THERE}$`
    + `|^(?:will|can|would|could) (?:they |the (?:team|side) )?${GET_THERE} ${THIS_RATE}$|^(?:are |is )?(?:they |the (?:team|side) )?(?:scoring|batting|going) (?:fast|quick(?:ly)?) enough(?: to win)?$`
    + '|^(?:kya )?(?:isi|is) (?:rate|speed|raftaar) (?:se|pe|par) (?:jeet|pahunch|pohoch) (?:jay?enge|jaa?egi|payenge|sakte)(?: hain?)?(?: kya)?$'), one('on_track')],
  [/^(?:who (?:is |s )?)?(?:the )?(?:top|highest|leading) (?:run )?scorer$|^(?:(?:who|which (?:batter|batsman|player)) (?:has )?(?:scored |made |got |hit |contributed )?(?:the )?)?most runs$|^who (?:has )?(?:top ?scored|contributed (?:the )?most(?: runs)?(?: (?:to|for) (?:the )?(?:total|score|team))?)$|^sabse zyada runs? kisne (?:banaye|banaya|bana|mare|maare)(?: hain?)?$|^(?:kaun|kisne) sabse zyada runs? (?:banaye|banaya|mare)(?: hain?)?$|^top scorer kaun (?:hai|he)$|^who (?:is |s )?leading with the bat$/, one('top_scorer')],
  [/^(?:who (?:has )?(?:the )?)?(?:top|highest) score(?: kaun hai)?$/, one('top_scorer')],
  [/^(?:(?:who|what) (?:is |are |s )?)?(?:the )?(?:(?:best|top|leading) (?:bowler|bowling(?: figures)?|wicket taker)|pick of the bowlers)$|^(?:kaun ?s[ai] )?(?:sabse )?(?:accha|achha|acha|badhiya) bowler(?: kaun)?(?: hai| he)?$|^kaun ?s[ai] bowler (?:sabse )?(?:accha|achha|acha|badhiya)(?: hai| he)?$|^who (?:has )?(?:is )?(?:been )?bowl(?:s|ed|ing) (?:the )?best$|^sabse (?:accha|achha|acha|badhiya) (?:bowling|gendbaz[iy]?) kisne (?:ki|kari)(?: hai)?$|^(?:(?:who|which bowler) (?:has )?(?:taken |got |took )?(?:the )?)?most wickets(?: taken)?$|^sabse zyada wickets? kisne (?:liye|liya|li)(?: hain?)?$/, one('best_bowler')],
  [/^(?:kaun|kon) (?:ball|gend) (?:dal|daal|phenk) (?:raha|rahe|rha)(?: hain?)?$|^who (?:is |s |are )?(?:batting|bowling|(?:at|on) the crease|on strike)$|^who (?:is |s |are )?(?:the )?(?:batsm[ae]n|batters?)$|^who (?:is |s |are )?the current (?:batters?|batsm[ae]n|bowler)$|^(?:kaun|kon) (?:batting|bowling) kar (?:raha|rahe|rha)(?: hain?)?$/, one('at_the_crease')],
  [/^how many overs (?:are |is )?(?:left|remaining|to go)$|^kitne overs? (?:bache|bacha|baki)(?: hain?)?$/, one('overs_left')],
  [/^(?:what (?:has |s )?just happen(?:ed)?|what happened just|(?:abhi (?:abhi )?)?kya hua(?: abhi)?|(?:last|aakhri|pichli|akhri) (?:ball|gend) (?:pe|par|me|mein|mai|ko)? ?kya hua(?: tha)?)$/, one('last_ball')],
  [/^(?:what (?:was |is |happened (?:on |off |in |to |with )?)|was |show )?(?:the )?(?:last|latest|previous) ball(?: a (?:four|six|wicket|wide|no ball|dot(?: ball)?))?$/, one('last_ball')],
  [/^(?:which|what|kaunsa|konsa) over (?:was |is |had |has |went for |gave )(?:the )?(?:biggest|best|most expensive|costliest|highest(?: scoring)?|most productive|most runs)$|^(?:(?:what|which) (?:was|is) )?(?:the )?(?:biggest|most expensive|costliest|highest scoring|most productive|best scoring|best batting) over$|^(?:what (?:is |s |was )?)?(?:the )?most runs in (?:an|one) over$|^(?:who|which bowler) bowled the (?:biggest|most expensive|costliest) over$|^(?:kis|kaunse) over (?:mein|me) sabse zyada runs? (?:bane|aaye|gaye)$/, one('biggest_over')],
  [/^(?:which|what) (?:team|side) (?:has |have )?(?:hit |got |scored |bowled |lost |conceded )?(?:the )?(?:most )?(sixes|fours|boundaries|wickets)$/,
    (found) => ({ intent: found[1] as Meaning['intent'], eachTeam: true })],
  [/^(?:is @ still(?: (?:there|in|at the crease|not out|playing))?|is @ (?:still )?(?:batting|out|not out|in)|who took (?:the )?wicket of @|who (?:dismissed|removed|caught|stumped) @|who (?:got|took) @ (?:out|(?:s )?wicket)|how (?:did|was) @ (?:get out|got out|out|dismissed)|how @ (?:got|was) out|how (?:did|was) @ (?:get out|got out|out|dismissed) (?:and|aur) who (?:caught|bowled|took|got|dismissed|did)(?: (?:it|him|her|them|the|his|wicket|catch))*|(?:kya )?@ (?:abhi )?(?:not )?out (?:hai|he|hua|ho gaya)(?: hai)?(?: kya)?|@ (?:ko )?kisne out kiya|@ kaise out (?:hua|hue)|@ (?:kitne|kitna|kab|kitne runs?) (?:pe |par |me |mein |bana ke |banake )?out (?:hua|hue|ho gaya)(?: tha| hai)?|(?:has|did) @ (?:batted|bat)|how many (?:runs )?(?:was|did|got) @ (?:get )?out (?:for|on))$/,
    (_, [player]) => ({ intent: 'how_out', player })],
  [/^how many runs (?:has|did|have) @ (?:conceded|concede|given|give|gave) (?:to|against) @$/,
    (_, [bowler, player]) => ({ intent: 'matchup', player, bowler })],
  [/^how many (?:runs|balls|fours|sixes|boundaries|dot balls) (?:has|did|have) @ (?:scored|score|made|make|hit|taken|take|got|get|faced|face|played|play) (?:off|against|from|of) @$|^(?:how (?:has|is|did|does) )?@ (?:done |doing |do |played |fared )?(?:against|vs) @$|^how many times (?:has|did) @ (?:hit|smash) @$/,
    (_, [player, bowler]) => ({ intent: 'matchup', player, bowler })],
  [/^how many (?:runs|balls|dot balls|sixes|fours) (?:has|did|have) @ (?:bowled|bowl) (?:to|at) @$|^(?:has|did|have) @ (?:dismissed|dismiss|got|get|bowled|bowl|removed|remove)(?: the wicket of)? @(?: out)?(?: already)?$/,
    (_, [bowler, player]) => ({ intent: 'matchup', player, bowler })],
  [/^who (?:comes|came|bats|batted|is|will come|will bat)(?: (?:in|next|on|out))? after @$/, (_, [player]) => ({ intent: 'batting_at', player })],
  [/^(?:what (?:is |are |s )?)?(?:the )?(?:current |live )?score (?:and|aur) (?:the |what (?:is )?the )?(?:target|equation|required (?:run )?rate|runs (?:needed|required))$/, one('score_and_chase')],
  [/^(?:(?:what (?:is |s )?)?(?:the )?score (?:and|aur) who (?:is |s )?(?:bowling|batting)|who (?:is|s) (?:bowling|batting) (?:and|aur) what (?:is|s) the score)$/,
    one('score_and_crease')],
  [/^(?:who|which (?:batter|batsman|player)) (?:has )?(?:hit |scored |got )?(?:the )?most boundaries$|^sabse zyada boundar(?:y|ies) (?:kisne|kiske) (?:mari|maari|mare|lagayi|lagaye)$/,
    one('most_boundaries')],
  [new RegExp(`^(?:(?:when was|who hit|what was|how was|describe|tell me about|what about) )?(?:the )?(?:(last|latest)|${NTH_LAST}|${NTH}) (boundary|four|six)(?: hit)?$`),
    ([, isLast, fromTheEnd, nth, kind]) => ({ intent: 'last_boundary', nth: isLast ? -1 : fromTheEnd ? -toNumber(fromTheEnd) : toNumber(nth!), runs: kind === 'four' ? 4 : kind === 'six' ? 6 : undefined })],
  [/^(?:which over (?:had|has|saw|got) (?:the )?most wickets|most wickets in (?:an|one) over|kis over (?:mein|me) sabse zyada wickets? gire)$/,
    one('over_wickets')],
  [/^(?:(?:how (?:many|long)|kitn[ie]) )?(?:(?:balls?|overs?|deliveries|is it|has it been) )?(?:have been bowled |bowled |ago was |pehle )?(?:since )?(?:the )?last (boundary|four|six)(?: (?:was )?hit| aay[ia](?: th[ia])?)?$/,
    (found) => ({ intent: 'last_boundary', runs: found[1] === 'four' ? 4 : found[1] === 'six' ? 6 : undefined })],
  [/^(?:(?:what (?:is |was |s )|tell me ))?(?:the )?(?:highest|biggest|best|largest) (?:partnership|stand)$|^which (?:(?:wicket |batting )?(?:pair|partnership|stand)|two(?: batters| batsmen)?) (?:has |have )?(?:added|put on|made|scored|had) (?:the )?most(?: runs)?$/,
    one('highest_partnership')],
  [/^(?:(?:what|which) (?:is |was )?|tell me )?(?:the )?longest (?:partnership|stand)$|^which (?:partnership|stand) (?:was|is|lasted|went) (?:the |on )?(?:longest|most balls)(?: in balls)?$/, one('highest_partnership', { measure: 'balls' })],
  [new RegExp(`^(?:(?:(?:has|did) (?:anyone|anybody|someone|any (?:batter|batsman|player))|who (?:has |have )?|which (?:batters?|batsm[ae]n) (?:has |have )?) ?(?:scored|score|got|get|made|hit|reached|passed|crossed|on|past|over) (?:a )?|(?:is|are) (?:anyone|anybody|any (?:batter|batsman)) (?:on|past|over) |(?:(?:are|were|is|was|have|has) there (?:been )?)?(?:any|a|how many) |kisi ne )${FIFTY}(?: (?:mari|maari|banayi|lagayi|so far|scored))?$`),
    (found) => ({ intent: 'milestone', mark: mark(found[1]!) })],
  [new RegExp(`^(?:(?:is|are) (?:any(?:one|body)|any (?:batter|batsman))|who (?:is|s)) (?:close|near|closest|nearest|approaching)(?: to)?(?: (?:getting|reaching|scoring|making))?(?: a| his| their)? ${FIFTY}$`), (found) => ({ intent: 'to_milestone', mark: mark(found[1]!) })],
  [new RegExp(`^(?:is @ (?:still )?(?:close|near|anywhere near)(?: to)?|how (?:close|near|far) (?:is @|@ is)(?: away)?(?: to| from)?|(?:how many )?(?:runs )?(?:does |do )?@ needs?(?: how many)?(?: runs)? (?:for|to (?:get|reach|make|complete|score|hit))(?: to)?|can @ (?:still )?(?:get|reach|make|score|hit)(?: to)?|(?:has|did) @ (?:got|get|scored?|made?|reach(?:ed)?|hit|crossed|completed?)(?: to)?)(?: his| her| their| a)? ${FIFTY}$`),
    (found, [player]) => ({ intent: 'to_milestone', player, mark: mark(found[1]!) })],
  [new RegExp(`^@ (?:ko |ki |ka )?${FIFTY} (?:ke liye |ko |se )?(?:kitne runs? (?:aur )?(?:chahiye|baki|door)|kitni door)(?: hai| hain)?$`),
    (found, [player]) => ({ intent: 'to_milestone', player, mark: mark(found[1]!) })],
  [/^(?:(?:which|what|kaunsa|konsa) (?:over )?(?:was |is |s |had |has |went for )?(?:the )?)?(?:cheapest|most economical|tightest|quietest|lowest scoring|least expensive|fewest runs|least runs|lowest)(?: over)?(?: so far)?$|^(?:fewest|least) runs in (?:an|one) over$|^(?:who|which bowler) bowled the (?:cheapest|most economical|tightest) over$|^sabse (?:sasta|kam runs? wala) over(?: kaunsa)?(?: hai| tha)?$/,
    one('cheapest_over')],
  [/^(?:(?:were|was|are|is|have|has) there (?:been )?)?(?:any|a|an|how many|kitne|kitni) (run outs?|stumpings?|lbws?|leg befores?)(?: (?:hue|hua|huye|hui|have there been|were there|are there|has there been))?$/,
    (found) => ({ intent: 'dismissals', how: dismissal(found[1]!) })],
  [/^(?:(?:was|has|did|is|were|have) (?:anyone|anybody|any (?:batters?|batsm[ae]n|players?)) (?:been |get |got )?|how many (?:(?:batters?|batsm[ae]n|players|wickets|of them) )?(?:were |was |got |have been |are )(?:out )?|who (?:all )?(?:was |were |got |has been |have been |is )(?:out )?)(run out|stumped|lbw|bowled|caught)(?: out)?$|^how many (caught|stumped|run out)$/,
    (found) => ({ intent: 'dismissals', how: dismissal(found[1] ?? found[2]!) })],
  // "Was that a six?" is about the ball just bowled.
  [/^(?:was|is) (?:it|that|this) (?:a |an )?(?:four|six|boundary|wicket|out|wide|no ball|dot(?: ball)?)$|^(?:what|how (?:much|many(?: runs)?)) (?:did|was) (?:the )?(?:last|previous|latest) ball (?:go for|cost|bring|worth|yield)$/, one('last_ball')],
  [/^(?:was|is) (?:it|that|this) (?:a |an )?(?:good|bad|poor|great|expensive|big|cheap|tight|productive) over$/, one('last_overs', { over: 1 })],
  [/^how (?:much|many(?: runs)?) (?:did|have|has) (?:the )?extras (?:contribute[d]?|cost|bring|brought|add(?:ed)?|make|made|give|given)$/, one('extras')],
  [/^(?:who(?: all)?|whom|whose wickets?|which (?:batters?|batsm[ae]n|players?)) (?:did|has|have) @ (?:get|got|bowl|bowled|dismiss(?:ed)?|take|taken|removed?)(?: out)?$|^(?:who(?: all)?|which (?:batters?|batsm[ae]n|players?)) (?:was |were |got |has been |have been )?(?:bowled|dismissed|out|taken|removed) by @$|^@ ne (?:kis(?:ko|e|e kise|ko kisko)|kin(?:ko|he)) out kiya(?: hai)?$|^(?:list |show )?(?:the )?(?:wickets|victims) (?:taken )?(?:by|of) @ list$/,
    (_, [player]) => ({ intent: 'victims', player })],
  [/^(?:who|which (?:fielders?|players?)) (?:all )?(?:has |have )?(?:took|taken|got|held) (?:a |any |the |all (?:the )?)?catch(?:es)?$|^catch(?:es)? kisne (?:pakde|pakdi|pakda|liye|liya)(?: hain?)?$|^any catch(?:es)?$/,
    one('dismissals', { how: 'caught' })],
  [/^(?:(?:how (?:many|much) )?runs? (?:have |has |did |were |was )?(?:they |the team |we )?(?:come |came |been |scored? |made? |hit |got |get )*(?:from|in|off|with|by|through|only) (?:just |only )?(?:the )?)(singles|twos|doubles|threes|fours|sixes)(?: only| alone| hits?)?$/,
    (found) => ({ intent: 'runs_from', hit: HITS[found[1] as keyof typeof HITS] })],
  [/^how (?:many|much) runs? (?:has |did |have )?@ (?:scored?|made?|got|get|hit) (?:from|in|with|off|through|by) (?:just |only )?(singles|twos|doubles|threes|fours|sixes)(?: only| alone)?$/,
    (found, [player]) => ({ intent: 'runs_from', player, hit: HITS[found[1] as keyof typeof HITS] })],
  [new RegExp(`^(?:(?:who (?:are |is |s )?|show |list |tell |name )?(?:me )?(?:the )?)(?:top|best|leading) (?:(\\d{1,2}|${NUMBER_WORDS.slice(1, 10).join('|')}) )?(?:(run ?(?:scorers|getters|makers)|scorers|batters|batsmen)|(?:wicket ?takers|bowlers))$`),
    (found) => ({ intent: found[2] ? 'top_batters' : 'top_bowlers', over: found[1] ? toNumber(found[1]) : 3 })],
  [/^(?:who (?:is |has |are |s )?)?(?:the )?(second|third|2nd|3rd) (?:(?:highest|top|best|leading|most) )(?:(run ?scorer|scorer|batter|batsman|runs?|score)|(?:wickets?|wicket ?taker|bowler))$/,
    (found) => ({ intent: found[2] ? 'top_batters' : 'top_bowlers', over: toNumber(found[1]!) })],
  [/^(?:(?:who|what) (?:are |is |s )?|which |name |kaun ?si |konsi )?(?:the )?(?:two |both |do )?(?:teams?|sides)(?: (?:are |is )?(?:playing|in|khel (?:rahi|rahe|raha)(?: hain?)?))?(?: today)?$|^who (?:is |are |s )?playing(?: (?:who|whom|against (?:who|whom)))?(?: today)?$|^kaun kaun khel (?:raha|rahe) (?:hai|hain)$/,
    one('teams')],
  [/^(?:who (?:is |are |s )?)?(?:the )?(?:wicket ?keepers?|keepers?|keeping(?: wickets?)?|behind the (?:stumps|wickets?))$|^(?:wicket ?)?keep(?:er|ing) (?:kaun|kon)(?: kar (?:raha|rahe))?(?: hai| he)?$/,
    one('keepers')],
  // The lead at the same stage. Naming the first innings here says what to compare with, not which part to look at.
  [/^(?:(?:what (?:is |s )?)?(?:the )?(?:lead|difference)|(?:(?:are|is|were|was)(?: (?:they|(?:the )?(?:chasing |batting )?(?:team|side)))?|how (?:far|much|many runs)(?: (?:are|is)(?: (?:they|(?:the )?(?:team|side)))?)?) (?:ahead|behind)(?: (?:are|is)(?: (?:they|the (?:team|side)))?)?(?: or (?:ahead|behind))?(?: (?:of|from|compared (?:to|with)))?(?: the)?)(?: score)?(?: (?:at|by) (?:this|the same|that) (?:stage|point|time))?$|^(?:(?:what (?:was|is) )?(?:the )?score|(?:how do (?:they|the teams) )?compare(?: (?:with|to))?(?: the)?) (?:at|by) (?:this|the same|that) (?:stage|point|time)$/,
    () => ({ intent: 'ahead', team: null, innings: null, scope: {} })],
  [/^(?:what (?:did|was|has) |how (?:many runs|much) (?:did |has )?)?(?:the )?(?:other|opposite|opposition|opposing) (?:team|side)(?: s)?(?: (?:score|make|made|scored|get|got|total|runs?))?$|^(?:dusri|doosri|samne wali|saamne wali) team (?:ne |ka |ki )?(?:kitne runs? (?:banaye|banaya|kiye|kiya)|score(?: kya| kitna)?)(?: hai| tha| the)?$/,
    one('score', { otherTeam: true })],
  [/^(?:is|was) (?:it|this|that|the score)(?: going to be)? (?:a |an )?(?:good|decent|big|winning|par|strong|safe|enough)(?: (?:score|total|one))?$|^(?:accha|achha) score (?:hai|he)(?: kya)?$/,
    one('good_score')],
  [/^(?:(?:last|abhi|sabse last) (?:me |mein )?)?(?:kaun|kon) (?:hua )?out(?: (?:hua|hue|huye|hui))?(?: (?:hai|last|abhi))*$|^(?:aakhri|akhri) wicket (?:kis(?:ka|ki)) (?:tha|thi|gira|gayi|gaya)$/, one('wickets')],
  [/^(?:(?:who won|what was the result of|result of) (?:the )?(?:last|previous) (?:match|game)|(?:last|previous) (?:match|game) (?:result|winner)|(?:last|pichle|pichla) match (?:kisne|kaun) (?:jeeta|jita))$/,
    one('last_result')],
  [new RegExp(`^(?:what (?:is |s )?)?(?:the )?(?:projected|expected|likely|predicted) (?:final )?(?:score|total)$|^(?:what|how much|how many(?: runs)?) (?:will|would|can|could|might) (?:they |(?:the|their) (?:(?:final |total )?(?:score|total)|team|side) )(?:be|make|get|score|finish (?:on|with)|end up (?:on|with)|reach)(?: ${THIS_RATE})?$|^what (?:will|would) be (?:the|their) final (?:score|total)$|^what (?:score|total) (?:are |is )?(?:they |the (?:team|side) )?(?:are |is )?(?:heading|going|on course)$|^where will (?:they |the (?:team|side) )?(?:end up|finish)(?: ${THIS_RATE})?$|^(?:what|which|how (?:big|high) an?) (?:total|score|target) (?:will|can|could|would|might) (?:they |the (?:team|side) )?(?:reach|get(?: to)?|make|set|post|end up (?:on|with)|finish (?:on|with))(?: ${THIS_RATE})?$`), one('projected')],
  [/^(?:kitne ka |kitna |kya )(?:target|score) (?:ban|ho|bana) (?:sak(?:ta|te|enge)|jaa?ye?ga|payega|paega|payenge)(?: hai| hain)?$/, one('projected')],
  [/^(?:what (?:is |are |s )?)?(?:the |their )?(?:(?:win|winning) (?:chances?|probability)|(?:chances?|probability|odds)(?: of winning)?|(?:chances?|probability|odds) (?:(?:of|that|for|to|they|will|the|team|side) )*(?:win(?:s|ning)?|a tie|a draw))$|^is there (?:a |any )?(?:chance|possibility) of (?:a )?(?:tie|draw)$/,
    one('win_chance')],
  [/^can (?:(?:they|(?:the )?(?:chasing|batting) (?:team|side)) )?(?:still )?win(?: (?:this|it|(?:the |this )?(?:match|game)|from here))*$|^(?:do|does) (?:they )?(?:still )?have a chance(?: of winning| to win)?$|^(?:is|how) (?:it |the (?:match|game) |this )?(?:a )?(?:close|tight)(?: (?:match|game|contest))?(?: is (?:it|the (?:match|game)|this))?$/,
    one('win_chance')],
  [/^(?:what (?:is |s )?)?(?:the )?(?:average )?(?:score|runs?) (?:per|an|each|every) over$|^how (?:fast|quick(?:ly)?) (?:are|is|have) (?:they |the (?:team|side) )?(?:been )?(?:scoring|batting|going)$|^how many runs (?:per|an|a|each|every) over (?:(?:are|is|have) )?(?:they |the team )?(?:been )?(?:making|scoring|getting|scored|made)$/, one('run_rate')],
  [/^(?:(?:what (?:is |s )?)?(?:the )?difference (?:between|in) |compare )(?:the )?(?:(?:two|both|their) )?(?:(?:teams?|sides?) (?:s )?)?run rates?$|^(?:is |whose |which (?:team|side) (?:has |had )(?:the |a )?)(?:the )?(?:better |higher |faster |best |highest )?run rate(?: (?:is |was )?(?:better|higher|faster|lower|worse)(?: than)?)?$/, one('run_rate')],
  [/^(?:(?:which|what) (?:team|side) |who )(?:is |was |has |s )?(?:batting|batted|bat|bowling|bowled|fielding) first$|^pehle (?:batting|bat|bowling) (?:kaun|kisne|kaunsi team|kis team ne)(?: (?:kar|kiya|ki|rahi|raha|hai))*$/,
    one('batted_first')],
  [/^(?:what (?:is |s |was )?)?(?:the )?fall of (?:the )?wickets?$|^(?:(?:list|show|name|tell)(?: me)? )(?:all )?(?:the )?(?:fallen )?wickets?(?: (?:that )?(?:have )?(?:fallen|fell))?$|^all (?:the )?wickets$|^who all (?:is|are|got|have got) out$/,
    one('fall_of_wickets')],
  [/^(?:(?:who|which bowler) (?:has )?(?:bowled )?(?:the )?)?most dot(?:s| balls?)(?: bowled)?$|^sabse zyada dot balls? kisne (?:dali|dale|daali|daale|phenki|phenke)$/,
    one('most_dots')],
  [/^(?:(?:were|are|is|was) there )?(?:any|how many) ducks?(?: (?:are|were|have) there(?: been)?)?$|^(?:did|has) (?:anyone|anybody) (?:got|gotten|get|been)(?: out)?(?: for| on)? (?:a )?(?:duck|zero|0)$|^who (?:is |was |has |got )*(?:been )?(?:out )?(?:for |on )?(?:a )?(?:duck|zero|0)$/,
    one('ducks')],
  [/^(?:(?:who|which (?:fielder|player)) (?:has )?(?:taken |took |got )?(?:the )?)?most catches(?: taken)?$|^sabse zyada catch(?:es)? kisne (?:pakde|pakdi|liye|liya)$/,
    one('most_catches')],
  [/^how many players (?:are |is )?(?:there )?(?:(?:in|on) )?(?:(?:a|each|the|one|every|both) )?(?:teams?|sides?)?$|^who (?:is|are) (?:in|playing for)(?: the)?(?: team)?$|^(?:show |list |what is )?(?:the )?(?:squads?|(?:batting )?(?:order|line ?ups?)|playing (?:xi|eleven|11)|team players)$/,
    one('players')],
  [/^(?:(?:give|tell|show)(?: me)? |what is )?(?:a |the )?(?:quick |short |brief )?(?:match )?(?:summary|recap)(?: (?:of )?(?:the |this )?(?:match|game))?$|^summari[sz]e(?: (?:the |this )?(?:match|game))?$|^what (?:has |have )?happened(?: (?:in )?(?:the |this )?(?:match|game))?$|^ab tak kya hua(?: hai)?$/,
    one('summary')],
  [/^(?:how many balls (?:are |is |do they have )?(?:left|remaining|to go)|balls (?:left|remaining)|kitne balls? (?:bache|bacha|baki)(?: hain?)?)$/,
    one('balls_left')],
  [/^(?:how many wickets (?:are |is |do they have |have they )?(?:left|remaining|in hand)|wickets (?:left|remaining|in hand)|kitne wickets? (?:bache|bacha|baki)(?: hain?)?)$/,
    one('wickets_left')],
  [/^who (?:is |are )?(?:still )?not out$|^how many (?:are )?(?:still )?not outs?$/, one('not_out')],
  [/^(?:which|how many) (?:batters?|batsm[ae]n|players|men) (?:(?:are|do they have|is|have) )?(?:left|remaining|(?:still |yet )?to (?:come|bat))(?: (?:in|to bat|to come))?$|^who (?:(?:is |are )?yet to bat|bats next|comes next|will bat next|(?:is|s) next(?: to bat| batter| batsman)?|(?:has not|hasn t|have not|haven t|is still to) (?:batted|bat)(?: yet)?)$/, one('yet_to_bat')],
  [/^(?:(?:who|which bowler) (?:has )?(?:conceded|given away|given|gave away|gave) (?:the )?most runs|sabse zyada runs? kisne diye)$/,
    one('most_conceded')],
  [/^(?:how many overs (?:were|are|have been|was) maidens?|how many maidens?(?: overs?)?(?: (?:have|has) been bowled)?|who (?:has )?bowled (?:a )?maidens?(?: overs?)?|(?:(?:is|are|was|were|has|have) there (?:been )?)?(?:any|a) maidens?(?: overs?)?)$/,
    one('maidens')],
  // The count of sixes, or of fours, also says who has hit the most.
  [/^(?:who|which (?:batter|batsman|player)) (?:has )?(?:hit |scored |got )?(?:the )?most (?:(six(?:es)?)|fours)$/, (found) => ({ intent: found[1] ? 'sixes' : 'fours' })],
  [/^(?:did|has) (?:anyone|anybody) (?:got|gotten|get|been) out$|^how many (?:(?:batters?|batsm[ae]n|players) )?(?:are |have got |got )?(?:out|down)$|^(?:how many )?wickets down$/, one('wickets')],
  [/^@ ne kitn[ei] (?:(chh?akk[ea]|six(?:es)?)|(chauk[ea]|fours?)) (?:mare|maare|mara|lagaye|lagaya)(?: hain?)?$/, (found, [player]) => ({ intent: found[1] ? 'sixes' : 'fours', player })],
  [/^who (?:(?:was|is|took|got) (?:the )?last (?:wicket|(?:batter |batsman |one )?out)|(?:got|was|is) out last)$|^last wicket (?:kis(?:ka|ne|ki)|kab|kaise) (?:tha|thi|gira|gayi|gaya|liya|li)(?: hai)?$/, one('wickets')],
  [/^who caught (?:the )?last (?:wicket|one|batter|batsman)$|^last wicket ka catch kisne (?:pakda|liya)$/, one('last_out')],
  [/^(?:who took |what was |how was )?(?:the )?last catch$|^last catch kisne (?:pakda|liya)$/, one('last_catch')],
  [/^(?:(?:who|which (?:batter|batsman|player)) (?:has )?(?:hit |scored |taken |run )?(?:the )?)?most singles$/, one('most_singles')],
  [/^how many catch(?:es)? (?:has|have|did) @ (?:taken|take|took|got|get|held|hold)$|^@(?: s| ke| ka| ne)?(?: kitn[ei])? catch(?:es)?(?: (?:pakde|pakdi|liye|liya))?(?: hain?)?$|^catches (?:by|of|for) @$|^(?:did|has) @ (?:taken|take|got|get|held|hold) (?:a |any )?catch(?:es)?$/,
    (_, [player]) => ({ intent: 'catches', player })],
  [/^(?:who(?: all)?|which (?:batters?|batsm[ae]n|players?)) (?:was |were |got |has been |have been )?(caught|stumped|run out) by @$|^(?:who(?: all)?|whom) (?:did|has|have) @ (caught|catch|stump(?:ed)?|run out)$|^@ ne kis(?:ko|ka) (catch) (?:kiya|liya|pakda)(?: hai)?$/,
    (found, [player]) => ({ intent: 'catches', player, how: dismissal(found[1] ?? found[2] ?? found[3]!) })],
  [/^(?:how (?:many|long) )?(?:(?:legal )?(?:balls?|overs?|deliveries) )?(?:(?:have|has|is|been|it|bowled) )*since (?:the )?(?:last wicket|(?:a |they )?(?:last )?(?:wicket|lost a wicket))(?: (?:fell|went))?$/, one('since_wicket')],
  [/^(?:what (?:was |happened (?:on |off )))?(?:the )?first ball(?: of (?:the |this )?(?:match|game))?$/, one('first_ball')],
  [/^(?:who |which (?:two |batters |players )?)?(?:has |have |had )?open(?:ed|s)(?: (?:the )?(?:batting|innings))?$|^(?:who (?:is |are |were |was )?)?(?:the )?(?:opening (?:batters?|batsm[ae]n|pair)|openers?)$|^who faced (?:the )?first ball$|^opening (?:batting )?kisne (?:ki|kiya|kari)(?: hai)?$/,
    one('openers')],
  [/^who (?:has )?opened (?:the )?bowling$|^(?:who (?:is |was )?)?(?:the )?opening bowlers?$/, one('openers', { fielding: true })],
  [/^(?:(?:who|which (?:batter|batsman|player)) (?:has )?(?:faced |played )?(?:the )?)?most balls(?: faced| played)?$|^sabse zyada (?:balls?|gend) kisne (?:khele|kheli|khela)(?: hain?)?$/, one('most_faced')],
  [/^(?:who (?:is |s )?)?(?:the )?(?:fastest|quickest) (?:scorer|batter|batsman|scoring batter)$|^who (?:is |s |has )?(?:been )?(?:scoring|scored|batting) (?:the )?(?:fastest|quickest)$|^sabse (?:tez|fast) kaun (?:khel|bana) (?:raha|rahe|rha)(?: hain?)?$/, one('strike_rate')],
  [/^(?:(?:who|which bowler) (?:has )?(?:bowled )?(?:the )?)?most overs(?: bowled)?$|^sabse zyada overs? kisne (?:dale|daale|dali|kiye|phenke)(?: hain?)?$/, one('most_overs')],
  [/^how many (?:legal )?(?:balls|deliveries)(?: (?:have|has|were|are))?(?: been)? bowled$|^kitn[ei] balls? (?:hui|hue|ho gayi|ho gaye|dali|dale)(?: hain?)?$|^total (?:legal )?(?:balls|deliveries)(?: bowled)?$/, one('balls_bowled')],
  [/^how many times (?:did|has|have) (?:they |the team )?(?:hit|smash(?:ed)?|found|find|scored?|cross(?:ed)?) (?:a |the )?(?:(six)|(four)|boundary)(?: rope)?$/, (found) => ({ intent: found[1] ? 'sixes' : found[2] ? 'fours' : 'boundaries' })],
  [/^how many times (?:did|has|have) @ (?:hit|smash|smashed) (?:a |the )?(?:(six)|(four)|boundary)$/, (found, [player]) => ({ intent: found[1] ? 'sixes' : found[2] ? 'fours' : 'boundaries', player })],
  // The team is already taken out of these, and it was bowling.
  [/^how many (extras|wides|no balls|sixes|fours|boundaries) (?:did|has|have) (?:give|given|gave|concede|conceded|bowl|bowled|leak|leaked)(?: away)?$/,
    (found) => ({ intent: EACH[found[1]!]!, fielding: true })],
  [/^kitn[aei] (?:(wides?)|no ?balls?|(extras?)|(dot))(?: balls?)? (?:dali|dale|daali|daale|phenki|phenke|gayi|gaye|hui|hue|aayi|aaye|diye|di)(?: hain?)?$/, (found) => ({ intent: found[1] ? 'wide' : found[2] ? 'extras' : found[3] ? 'dot_balls' : 'noball' })],
  [/^(?:(?:what is |how much (?:is|was) )?the |how (?:big|much) was the |what was the )?opening (?:partnership|stand)(?: runs| score)?$/, one('opening_stand')],
  [/^(?:(?:which|how many|was there an|is there an|has there been an|any) )?overs? (?:(?:had|has|have|with|went for) (?:no|zero|0)|without(?: any)?) runs?$/, one('maidens')],
  // The answer for how a batter got out also has their runs.
  [/^how many runs (?:has|did|have) @ (?:scored?|made|make|got|get) (?:and|aur) how (?:did|was|is) (?:he|she|they) (?:get |got )?(?:out|dismissed)$|^how (?:did|was) @ (?:get out|out|dismissed) (?:and|aur) (?:for )?how many runs(?: did (?:he|she|they) (?:score|make|get))?$/,
    (_, [player]) => ({ intent: 'how_out', player })],
  [new RegExp(`^(?:the )?(${ORDINALS.slice(0, 10).join('|')}) wicket (?:kab|kaise|kisne|kis ?ne|kiska|kiski|kis ?ka) (?:gira|gaya|gayi|hua|liya|li|tha|thi)(?: tha| hai)?$`), (found) => ({ intent: 'fall_of_wicket', wicket: toNumber(found[1]!) })],
  // One player: the answer has their runs, balls, strike rate, wickets and economy.
  [/^(?:what (?:is |s |was )?)?(?:the )?(?:@(?: s| ka| ki)? (?:strike rate|economy(?: rate)?)|(?:strike rate|economy(?: rate)?) (?:of|for) @)(?: (?:kya|kitna|kitni) (?:hai|he))?$|^tell me about @$|^(?:how|what) (?:is|has|about) @(?: (?:doing|playing|bowling|batting|done|been doing))?$|^(?:is|has) @ (?:been )?(?:doing|playing|bowling|batting|done|played|bowled|batted) (?:well|good|badly|great|ok|okay|fine)$|^how good (?:is|has) @(?: been)?$|^is @ (?:a )?(?:bowler|batter|batsman|all ?rounder)(?: or (?:a )?(?:bowler|batter|batsman))?$/,
    (_, [player]) => ({ intent: 'player', player })],
  [/^@(?: s| ka| ke| ki)?(?: (?:total|kitn[ea]|bowling|batting))? (?:runs?|wickets?|score|figures|stats|numbers|performance)(?: (?:kya|kitna|kitne) (?:hai|hain|he)| hain?| batao)?$|^(?:what (?:is |are |s )?)?(?:the )?(?:runs|wickets|score|figures|stats) (?:of|by|for) @$/,
    (_, [player]) => ({ intent: 'player', player })],
  [/^how many (?:runs|balls|wickets) (?:has|have|did) @ (?:scored?|made|make|got|get|hit|faced?|played|play|taken|take|took)$|^@ (?:ne )?kitn[eai] (?:runs?|balls?|gend|wickets?) (?:banaye|banaya|bana|mare|maare|khele|kheli|khela|liye|liya|li)(?: hain?)?$/,
    (_, [player]) => ({ intent: 'player', player })],
  [/^(?:kitne overs? (?:ho gaye|ho gaya|hue|hua|huye)(?: hain?)?|(?:which|what) (?:team|side) (?:is|s) batting(?: now)?(?: (?:and|aur) (?:what (?:is |s )?(?:their|the) (?:current )?(?:score|total)|how many(?: runs)? (?:have|did) they (?:made?|scored?|got|get)))?|how many overs (?:have |has |were |are )?(?:been |they )?(?:bowled|gone|done|completed))$/, one('score')],
  // The plainest questions. A team's name is already taken out: "how many runs did Mumbai make" is "how many runs did make".
  [/^(?:and )?@(?: please| batao)?$|^what (?:are|is|were|was) @ (?:s )?(?:bowling |batting )?(?:figures|stats|numbers|score)$/, (_, [player]) => ({ intent: 'player', player })],
  [/^how many runs (?:has|did|have) @ (?:conceded|concede|given|give|gave|leaked)(?: away)?$/, (_, [bowler]) => ({ intent: 'runs', bowler })],
  [/^(?:how many|has|did|have) (?:(?:sixes|fours|boundaries) )?(?:has |did |have )?@ (?:hit|got|get|scored?|made?|make|smashed)(?: (?:a |any |his |some )*(?:six(?:es)?|fours?|boundar(?:y|ies)))?$/,
    (found, [player]) => ({ intent: /six/.test(found[0]) ? 'sixes' : /four/.test(found[0]) ? 'fours' : /boundar/.test(found[0]) ? 'boundaries' : 'player', player })],
  [/^when (?:did|was|is) @ (?:get |go )?(?:out|dismissed)$/, (_, [player]) => ({ intent: 'how_out', player })],
  [/^when (?:was|did) (?:the )?(?:last|latest) wicket(?: (?:fall|taken|go))?$/, one('wickets')],
  [/^(?:how many runs|what) (?:did|have|has) (?:they |the team )?(?:make|made|scored?|get|got|hit)$|^what (?:did|have|has) (?:they |the team )?(?:finish(?:ed)?|end(?:ed)?(?: up)?) (?:on|with|at)$|^match ka score(?: kya)?(?: hai)?$/, one('score')],
  [/^wickets?$|^how many (?:wickets )?(?:did|have|has) (?:they |the team )?(?:lose|lost)$|^how many down (?:are|is)(?: they)?$|^(?:ab tak |ke )*kitn[ei] wickets? (?:gir|gir[aei]|gaye|gaya|khoye|down)(?: (?:gaye|gaya|gayi|chuke|diye))?(?: hain?)?$/, one('wickets')],
  [/^how many (fours|sixes) (?:did|have|has) (?:they |the team )?(?:hit|got|get|scored?|made?|make)$|^(fours|sixes)(?: hit| count| total)?$/, (found) => ({ intent: (found[1] ?? found[2]) === 'sixes' ? 'sixes' : 'fours' })],
  [/^who (?:has )?won(?: (?:it|this|(?:the |this )?(?:match|game)))?$/, one('result')],
  [/^(?:what (?:is |s |do they |does the team )?|how many (?:runs )?)?(?:(?:are |is )?(?:needed|required)|(?:do |does )?(?:they |the team )?need(?: to win)?(?: from here)?)$|^runs? (?:needed|required)$|^target (?:kya|kitna)(?: hai)?$/, one('chase')],
  [/^overs? (?:left|remaining|to go)$/, one('overs_left')],
  [/^partnership (?:kitn[eai]|kya)(?: runs?)?(?: ki| ka)?(?: hai)?$/, one('partnership')],
  [/^(?:who (?:is |s )?)?(?:the )?(?:top (?:run )?scorer|best (?:batter|batsman)) (?:and|aur) (?:who (?:is |s )?)?(?:the )?(?:best bowler|(?:top |leading )?wicket ?taker)$/, one('scorer_and_bowler')],
  // A number the team has passed: "when did they reach 100", "how many balls did it take to get to 50".
  [new RegExp(`^(?:when|(?:in|on|by) (?:which|what) (?:over|ball)|(?:in |after )?how many (?:balls|overs)|how long) (?:did|have) (?:(?:they|the (?:team|side)|it take(?: (?:them|the (?:team|side)))?(?: to)?) )*(?:take )?(?:to )?(?:reach|cross|pass|get(?: up)? to|get|make|complete|score)(?: (?:their|the|a|its))? (?:${FIFTY}|(\\d{2,3}))(?: runs)?$`),
    (found) => ({ intent: 'team_mark', over: found[2] ? Number(found[2]) : mark(found[1]!) })],
  // Nobody knows who will win, but the odds are known.
  [/^(?:who|which (?:team|side)) (?:will|is going to|s going to|is gonna|would|do you think (?:will|would)|is likely to) (?:win|jeet)(?: (?:this|it|the|match|game))*$|^(?:will|would|are|is) (?:they |(?:the )?(?:team|side) )?(?:going to |gonna )?win(?: (?:this|it|the|match|game))*$|^(?:kya |match )*(?:(?:kaun|kon)(?: ?si)?(?: team)? )?(?:jeete?g[ai]|jitega|jeetenge|jeet(?: sakt[aei]| jayeg[ai]| payeg[ai]| jayenge)(?: hai| hain)?)(?: (?:match|kya))*$|^(?:who|which (?:team|side)) (?:is |has )(?:the )?(?:favou?rites?|more likely)(?: to win)?$/, one('win_chance', { isAhead: true })],
  [/^(?:hi+|hey+|hello+|namaste|hii+ there|(?:hi|hello|hey) there|good (?:morning|evening|afternoon)|help(?: me)?|thanks?(?: you)?(?: so much)?|thank you|ty|shukriya|who are you|what are you|what is this|how (?:does|do) (?:this|you|it) work|what (?:can|do|should|could) (?:you|i|we) (?:do|ask|know|answer|say)(?: you)?(?: about)?|what (?:questions|things) can i ask(?: you)?)$/, one('help')],
  // Where the match stands: the over, the innings, and whether it is over.
  [/^(?:what|which|kaun ?s[ai]|kons[ai]) (?:over|innings|ball) (?:is (?:it|this|on|going on|in progress|being bowled)|(?:are|is) (?:we|they|the match)(?: (?:in|on|at))?|(?:abhi )?(?:chal (?:raha|rahi|rha)(?: hai)?|ho (?:raha|rahi)(?: hai)?|hai))$|^is (?:the |this )?innings (?:over|finished|done|complete(?:d)?)$/, one('where_now')],
  [/^(?:is|has) (?:the |this )?(?:match|game|it) (?:over|finished|ended|done|complete(?:d)?|still (?:going|going on|on|live)|live)$|^(?:kya )?match (?:khatam|over|khatm) (?:ho gaya|hua|hai)(?: hai| kya)?$/, one('result')],
  [/^(?:(?:are|is|were|was|have|has|did) )?(?:they |(?:the )?(?:whole )?(?:team|side) )?(?:been |get |got )?(?:all out|bowled out)(?: (?:ho gaye|ho gaya|hue|hua|hai|hain|kya))*$/, one('all_out')],
  [/^who (?:is|s)$|^who (?:is |s )?(?:(?:the )?not out batters?|(?:the )?batters at the crease)$|^who (?:is |s |are )?(?:the )?not out (?:batters?|batsm[ae]n)$/, one('at_the_crease')],
  [/^who (?:is |s |was )?(?:at |on |the )*(?:non striker(?: s)?(?: end)?|other end|runner s end)$|^(?:the )?non striker$|^(?:who (?:is |s )?)?(?:the )?(?:current )?(?:bowler|batters?|batsm[ae]n)$|^who (?:is |s )?(?:facing|taking strike)$|^(?:which|what|kaun ?sa|konsa) bowler (?:is )?(?:on|bowling)(?: kar (?:raha|rha) hai)?$/, one('at_the_crease')],
  [/^how many wickets (?:do |does )?(?:they |the (?:team|side) )?(?:still )?have (?:left|in hand|remaining)$|^how many wickets (?:are |is )?(?:there )?(?:still )?(?:left|remaining|in hand)$|^how many wickets (?:in hand|left|remaining) (?:do |does )?(?:they |the (?:team|side) )?(?:still )?have$/, one('wickets_left')],
  [/^(?:what |who )?(?:is |was |has |s )?(?:the )?(?:highest|top|best) (?:individual |personal )?score(?: (?:by|from) (?:a |an |any |one )?(?:batter|batsman|player))?(?: today)?$/, one('top_scorer')],
  [/^(?:how many|what) (?:runs )?(?:do |does |are )?(?:they )?(?:still )?(?:need(?:ed)?|required?)(?: runs)? (?:in |from )?(?:per|an|each|every) over(?: to win)?$|^(?:how many |what )?(?:runs )?(?:per|an|each|every) over (?:do |does |are |is )?(?:they )?(?:still )?(?:need(?:ed)?|required?)(?: to win)?$/, one('chase')],
  [/^(?:how many (?:of them |batters |batsmen |players )?|who(?: all)? |which (?:batters?|batsm[ae]n|players?) |(?:has|have|did) (?:anyone|anybody|any (?:batter|batsman)) )(?:(?:have|has|had|did|are|is|got|get|gone|scored|made|reach|reached|been|in|into|to) )*double (?:figures?|digits?)$/, one('milestone', { mark: 10 })],
  [/^how (?:many runs|much|many) (?:did |have |has )?(?:the )?(?:openers|opening (?:pair|batters|batsmen)) (?:add|added|make|made|put on|score|scored|put up|get|got)(?: together| for the first wicket)?$|^(?:what (?:was |is |s )?)?(?:the )?(?:first|1st) wicket (?:partnership|stand)$|^how long did (?:the )?opening (?:partnership|stand|pair) (?:last|bat|stay)$|^opening partnership (?:kitn[ei] (?:runs? )?(?:ki|ka)|kya) (?:hai|thi|tha)$/, one('opening_stand')],
  // One player.
  [/^how many runs (?:has|have|did) @ (?:run|ran|take|taken|took|get|got)(?: (?:between (?:the )?wickets|by running|running))?$|^how many (?:of @ (?:s )?runs|runs @) (?:were |did )?(?:run|ran)(?: between (?:the )?wickets)?$/, (_, [player]) => ({ intent: 'runs_ran', player })],
  [/^(?:(?:in )?(?:which|what) overs?|when|on (?:which|what) balls?|off (?:whom|which bowlers?|who)) did @ (?:hit|score|smash|get) (?:his |her |their |the |a |that |those |all )*(?:last )?(?:(six(?:es)?)|(fours?)|boundar(?:y|ies))$/,
    (found, [player]) => ({ intent: 'when_hit', player, runs: found[1] ? 6 : found[2] ? 4 : undefined })],
  [/^(?:which|what) (?:team|side) (?:does |is |do )?@(?: (?:play|plays|playing|bat|in|from|on))?(?: (?:for|in|with))?$|^(?:who|whom) does @ play$|^@ (?:kis|kaunsi|konsi) team (?:me|mein|se|ka|ki)(?: khel(?:ta|te|ti| raha| rahe))?(?: hai| hain)?$|^is @ (?:playing|in|from)(?: (?:the )?team)?$/, (_, [player]) => ({ intent: 'team_of', player })],
  [/^(?:what|which) (?:was|is) @ (?:s )?(?:(worst|most expensive|costliest|biggest)|best|cheapest|tightest) over$|^@ (?:s )?(?:(worst|most expensive|costliest|biggest)|best|cheapest|tightest) over$/,
    (found, [player]) => ({ intent: 'own_extreme_over', player, cheapest: !(found[1] ?? found[2]) })],
  [/^(?:has|did) @ (?:bowled|bowl)$|^(?:has|is) @ (?:finished|completed|done|bowled)(?: (?:with|bowling|his|all|the|full|four|4|quota|spell|overs|of))*$/, (_, [player]) => ({ intent: 'bowler_left', player })],
  [/^(?:who|which bowlers?) (?:still )?(?:has|have) (?:any |some )?overs (?:left|remaining|in hand)$/, one('bowler_left')],
  [/^(?:what|which score|how many(?: runs)?) is @ (?:on|at|batting on)$|^how (?:fast|quick(?:ly)?) (?:is|has|was) @ (?:been )?(?:scor(?:ing|ed)|bat(?:ting|ted))$|^is @ in (?:good |great )?(?:form|touch|nick)$|^how many runs (?:an|per|each|every) over (?:is|has|did|does) @ (?:been )?(?:giv(?:e|es|ing|en)|conced(?:e|es|ing|ed)|go(?:es|ing|ne)? for|leak(?:ing|ed)?)(?: away)?$|^@ (?:abhi )?(?:kitn[ea]|kya) (?:runs? )?(?:pe|par) (?:khel|batting kar) (?:raha|rahe)(?: hai| hain)?$/,
    (_, [player]) => ({ intent: 'player', player })],
  [/^(?:has|have|did|is) @ (?:already )?(?:got|get|gotten|gone|been (?:given )?)(?: out)?(?: already)?$|^(?:was|is) @ (?:(?:given )?out )?(?:stumped|bowled|caught|lbw|leg before|run out|dismissed)(?: out)?$/, (_, [player]) => ({ intent: 'how_out', player })],
  [/^how many (?:batters?|batsm[ae]n|players|people) (?:did|has|have) @ (?:dismiss(?:ed)?|get|got|removed?|take|taken|took)(?: out)?$|^(?:did|has|have) @ (?:dismiss(?:ed)?|get|got|take|taken|bowl|bowled|remove|removed) (?:any(?:one|body)?)(?: (?:batters?|batsm[ae]n|wickets?|out))*$/, (_, [player]) => ({ intent: 'victims', player })],
  // "Naidu ko kitne chhakke pade": the sixes hit off him.
  [/^@ ne kitn[ei] runs? (?:diye|diya|de diye|khaye|lutaye|kharch kiye)(?: hain?)?$/, (_, [bowler]) => ({ intent: 'runs', bowler })],
  [/^@ ko kitn[ei] (?:(chh?akk[ea]|six(?:es)?)|(?:chauk[ea]|fours?)) (?:pade|pada|lage|laga|lag gaye|mare|maare)(?: hain?)?$/, (found, [bowler]) => ({ intent: found[1] ? 'sixes' : 'fours', bowler })],
  [/^how many runs (?:has|have|did) @ (?:scored?|made?|got|get) since (?:coming|he came|they came|walking|arriving)(?: (?:in|out|to the crease))?$/, (_, [player]) => ({ intent: 'player', player })],
  // How wickets fell.
  [new RegExp(`^(?:who|which (?:batter|batsman|player)) (?:was |got |is )?(?:the )?(${ORDINALS.slice(0, 10).join('|')}|1st|2nd|3rd|\\dth) (?:(?:batter|batsman|player|one|man|wicket) )?(?:to (?:get |be |fall |go )?)?(?:out|dismissed|fall|go|wicket)?$|^(?:who|which (?:batter|batsman|player)) (?:got|was|is) out (first)$`), (found) => ({ intent: 'fall_of_wicket', wicket: toNumber((found[1] ?? found[2])!) })],
  [/^(?:tell me about|describe|how (?:was|did|is)|what about|what was|show(?: me)?|who (?:took|got|has)) (?:the )?(?:last|latest|most recent|previous) wicket(?: (?:fall|fell|taken|happen|come|go))?$|^(?:last|aakhri|akhri|pichl[aei]) wicket (?:kaun|kisne|kis ?ne) (?:le gaya|liya|li|le gya)(?: hai)?$|^(?:who|which (?:batter|batsman|player)) (?:got|was|is) out last$/, one('wickets')],
  [new RegExp(`^(?:how did |how were |show |list |tell me about |what about |who (?:were|are) )?(?:the )?(?:last|latest|previous) (\\d|${NUMBER_WORDS.slice(1, 9).join('|')}) (?:wickets|batters|batsmen|dismissals)(?: (?:fall|fell|taken|out|to get out|get out|go|dismissed))?$`), (found) => ({ intent: 'last_wickets', over: toNumber(found[1]!) })],
  [/^(?:who (?:dismissed|got|took|caught|removed|bowled)|how (?:did|was|got|is)) (?:the )?(?:top|highest|leading) (?:run )?scorer(?: (?:get |go |s )?(?:out|dismissed|wicket))?$/, one('top_scorer_out')],
  [/^(?:(?:were|are|is|was|have|has) there (?:been )?)?(?:any(?:one|body)?|how many|who|which (?:batters?|batsm[ae]n)|did anyone|has anyone) ?(?:(?:batters?|batsm[ae]n|players?) )?(?:(?:were|was|is|are|got|get|has|have|been|go|gone|went) )*(?:out )?(?:for |on )?(?:a |the )?golden ducks?$|^golden ducks?$/, one('ducks', { golden: true })],
  [/^(?:how many|who(?: all)?|which (?:batters?|batsm[ae]n|players?)|(?:was|were|is|has|have) (?:anyone|anybody|any)) ?(?:(?:batters?|batsm[ae]n|players?|of them|wickets) )?(?:(?:were|was|is|are|got|get|has|have|been) )*(?:out )?caught behind$|^caught behinds?$/, one('dismissals', { how: 'caught', behind: true })],
  [/^(?:how many|who(?: all)?|which) ?(?:(?:batters?|batsm[ae]n|players?|of them) )?(?:(?:were|was|is|are|got|get|has|have|been|fell|went|did) )*(?:out |dismissed )?(?:for |in |on |with )?(?:a )?single (?:figures?|digits?)$/, one('single_figures')],
  [/^(?:how did|who (?:was|is|s)|when did) the last (?:man|batter|batsman|one|player)(?: (?:(?:to )?(?:get out|go|fall|be out|be dismissed)|out|dismissed))?$|^who (?:has )?(?:just )?(?:got|gone) out (?:last|just)$|^who (?:has )?just (?:got|gone|been) (?:out|dismissed)$/, one('wickets')],
  // Everyone with a wicket.
  [/^(?:(?:list|show|name|who (?:are|is))(?: me)? )?(?:all )?(?:the )?wicket ?takers$/, one('tally', { tally: { of: 'wickets', by: 'bowler', want: 'some' } })],
  [/^kaun kaun (?:se )?(?:batsman |batter )?out (?:hua|hue|huye|ho (?:gaya|gaye|chuka|chuke))(?: hai| hain)?$/, one('fall_of_wickets')],
  // The match as a whole, or one side of it.
  [/^(?:show(?: me)? |what is )?(?:the )?(?:full )?score ?(?:card|board)$|^what (?:does|is) (?:the )?score ?(?:card|board) (?:say|saying|show|showing)$|^tell me about (?:the |this )?(?:match|game)$|^how (?:are|is|has) (?:(?:they|things|it|the (?:team|side|innings)) )?(?:been )?(?:doing|going|looking|getting on|faring|gone)(?: for)?$|^(?:(?:any|a|quick|latest|the|match|score) )*updates?$/, one('summary')],
  [/^(?:did|have|has) (?:they |the team )?(?:win|won)(?: (?:it|this|the|match|game))*$/, one('result')],
  [/^(?:is|are) (?:this|it|these|they|the) ?(?:a |the )?(?:match |game |players |teams )?(?:a )?(?:real|actual|fake|simulated|made up|genuine)(?: (?:match|game|players|teams|people|cricket))?$/, one('about')],
  [/^(?:how|what) (?:is |s )?(?:the )?(?:run )?chase(?: (?:looking|going|doing|like|coming along))*$|^how far (?:away )?(?:are |is )?(?:they |the (?:team|side) )?(?:from|off)(?: (?:the )?(?:target|win(?:ning)?|victory))?$|^how (?:many|much)(?: more)?(?: runs)? to (?:get|win|score|go)$/, one('chase')],
  [/^(?:has|have|did) (?:they |the team )?(?:batted|bat)(?: yet)?$/, one('score')],
  [/^(?:did i miss (?:anything|something|much)|what (?:did|have) i miss(?:ed)?|catch me up|(?:bring|get) me up to speed|what (?:is|s) (?:new|the latest)|kya miss (?:kiya|hua|ho gaya)(?: maine)?|any updates?|updates?)$/, one('summary')],
  [/^(?:kaun|kon) (?:sabse )?(?:accha|achha|acha|badhiya|best) khel (?:raha|rahe|rha)(?: hain?)?$|^who (?:is |s )?(?:playing|batting|doing) (?:the )?(?:well|best|good|great)$|^who (?:is |s )?(?:on fire|in form|smashing it|killing it|on song)$|^(?:who (?:is |s |has been )?)?(?:the )?(?:star|hero|best player|standout)(?: player| performer)?$/, one('leaders')],
  [/^who (?:has )?(?:been )?batt?(?:ed|ing) (?:for )?(?:the )?(?:longest|most balls)$/, one('most_faced')],
  [new RegExp(`^(?:how many runs|what) (?:did|have|has) (?:the )?(?:top|first|opening) (\\d|${NUMBER_WORDS.slice(1, 8).join('|')}|order)(?: (?:batters|batsmen|players))? (?:made?|make|scored?|got|get|add|added)(?: between them| together| in total)?$`), (found) => ({ intent: 'order_runs', over: found[1] === 'order' ? 3 : toNumber(found[1]!) })],
  [/^(?:is|are) (?:any(?:one|body)?|any bowler|(?:the )?bowler|@|he) on (?:a |the |his )?hat ?trick(?: ball)?$|^who (?:is |s )?on a hat ?trick$/, (_, [player]) => ({ intent: 'on_hat_trick', player: player ?? null })],
  [about('hat ?tricks?', ANYONE_DID), (_, [player]) => ({ intent: 'hat_trick', player: player ?? null })],
  [about(`hat ?tricks? of ${ROW}`, ANYONE_DID), (found) => ({ intent: 'in_a_row', row: { of: rowOf(found[1]!), atLeast: 3, ...isYesNo(found) } })],
  [about(`(?:(\\d|two|three|four|five|six) )?(?:(?:back to back|consecutive|successive) ${ROW}|${ROW} (?:in a row|back to back|in succession|on the trot|(?:off|on|in) (?:consecutive|successive) (?:balls|deliveries)))`, ANYONE_DID),
    (found) => ({ intent: 'in_a_row', row: { of: rowOf(found[2] ?? found[3]!), atLeast: found[1] ? toNumber(found[1]) : 2, ...isYesNo(found) } })],
  [about('(?:(\\d|two|three|four) )?wickets? (?:(?:fall|fell|fallen|come|came|lost|taken|go|gone) )?(?:in|off|on) (?:consecutive|successive|back to back) (?:balls|deliveries)', ANYONE_DID),
    (found) => ({ intent: 'in_a_row', row: { of: 'wickets', atLeast: found[1] ? toNumber(found[1]) : 2, ...isYesNo(found) } })],
  [about('(?:(2|two) wickets in (?:2|two)|(3|three) wickets in (?:3|three)) (?:balls|deliveries)', ANYONE_DID),
    (found) => ({ intent: 'in_a_row', row: { of: 'wickets', atLeast: found[1] ? 2 : 3, ...isYesNo(found) } })],
  [about('(?:percent(?:age)?|share|proportion)(?: (?:of|the|their|his|all|runs?|score|total|has|have|is|was|were|are|came|come|been|scored|made|hit|in|from|through|by|off|with|@|s))* (?:boundaries|fours and sixes)|boundary percent(?:age)?',
    'what how much is are was were the of in their his runs score total @ s'), (_, [player]) => ({ intent: 'boundary_share', player: player ?? null })],
  [/^how (?:many runs|much|many) (?:did|have|has) @ (?:and|aur) @ (?:put on|add(?:ed)?|made?|make|scored?|shared?|put up)(?: together| for .* wicket)?$|^(?:(?:what|how (?:big|much|many)) (?:was |is |s )?)?(?:the )?(?:partnership|stand) (?:between|of|for|by) @ (?:and|aur) @$|^@ (?:and|aur) @(?: s| ki| ka)? (?:partnership|stand)(?: (?:kitn[ei]|kya|ki|ka|runs?|hai|thi|tha))*$|^(?:how (?:many runs|much|big) (?:did|was|were|has) )?(?:the )?@ (?:and |aur )?@ (?:partnership|stand)(?: (?:make|made|add|added|put on|worth|bring|score))?$|^@ aur @ ne (?:milkar |saath me |saath mein )?kitn[ei] runs? (?:jode|jodey|joda|banaye|ki partnership ki|add kiye)(?: hain?)?$/,
    (_, [player, other]) => ({ intent: 'stand_of', player, bowler: other })],
  [/^when did @ (?:come|walk|arrive|go)(?: (?:in|out))?(?: (?:to bat|to the crease|at the crease))?$|^what was the score when @ (?:came|walked|arrived|went)(?: (?:in|out))?(?: (?:to bat|to the crease|at the crease))?$|^(?:at |in )?(?:what|which) (?:number|position|spot|place) (?:did|does|is|was|has) @ (?:bat|come|batting|batted|play|playing)(?: (?:at|in))*$|^where (?:did|does|is|was) @ (?:bat|come in|batting)$/,
    (_, [player]) => ({ intent: 'came_in', player })],
  [/^(?:what was )?(?:the )?score (?:when|as) @ (?:got out|was out|fell|(?:was|got) dismissed|was bowled|was caught|departed|left|went)$/, (_, [player]) => ({ intent: 'fall_of_wicket', player })],
  [new RegExp(`^(?:how many balls (?:did|has|have) @ (?:take|taken|took|face|faced|need|needed) (?:to (?:reach|get(?: to)?|make|complete|hit|score)|for)|in how many balls did @ (?:reach|get(?: to)?|make|complete|score|hit)|@ ne kitni (?:balls?|gend) (?:me|mein))(?: his| her| their| the| a)? ${FIFTY}(?: (?:banaya|banayi|mara|maara|mari|maari|lagaya|lagayi|pura kiya|kiya|hai))*$`),
    (found, [player]) => ({ intent: 'balls_to_mark', player, mark: mark(found[1]!) })],
  [new RegExp(`^(?:(?:who|which (?:batter|batsman|player)) (?:has )?(?:hit |scored |made |got )?|what (?:is |was |s )?)?(?:the )?(?:fastest|quickest) ${FIFTY}$`), (found) => ({ intent: 'balls_to_mark', mark: mark(found[1]!) })],
  [new RegExp(`^(?:kya |will )?@ (?:apna |apni |get |reach |make |score |hit |complete |to )*(?:his |her |their |a )?${FIFTY}(?: (?:banayega|banaega|bana (?:lega|payega|paega)|marega|maarega|mar lega|lagayega|laga (?:lega|payega)|pura kar(?:ega| lega)|karega|kar lega|kya))*$`),
    (found, [player]) => ({ intent: 'to_milestone', player, mark: mark(found[1]!) })],
  [/^how many bowlers (?:(?:have|has|had|were|are|did|do) )?(?:they |been )?(?:used?|bowled|tried)$|^(?:who all|which bowlers) (?:have |has )?bowled$|^(?:(?:show|list|name|what are|who are|give)(?: me)? )?(?:all )?(?:the )?(?:bowling figures|bowlers)(?: used| of (?:all|every) (?:the )?bowlers?)?$/, one('bowlers_used')],
  [/^(?:has|have|did) @ (?:bowled|bowl) (?:a |any )?maidens?(?: overs?)?$|^how many maidens?(?: overs?)? (?:has|have|did) @ (?:bowled|bowl)$|^maidens?(?: overs?)? (?:by|from|of) @$/, (_, [player]) => ({ intent: 'own_maidens', player })],
  [/^how many (?:dot balls|dots) (?:has|have|did) @ (?:(bowled|bowl)|played|play|faced|face)$/, (found, [player]) => ({ intent: 'dot_balls', ...(found[1] ? { bowler: player } : { player }) })],
  [/^how many (?:overs|balls) (?:has|have|did) @ (?:bowled|bowl|played|play|faced|face)$|^how long (?:did|has|have) @ (?:batted|bat|been batting|been at the crease|been there|stayed|stay)$/, (_, [player]) => ({ intent: 'player', player })],
  [/^how many (sixes|fours|boundaries|fours and sixes|wickets|extras|wides|dot balls|singles) (?:has |have |did )?(?:each|both|every|the two)(?: of the)? (?:team|side)s?(?: (?:hit|got|get|lost|lose|scored|score|taken|take|conceded|bowled|faced|made|make))?$|^(sixes|fours|boundaries|fours and sixes|wickets|extras|wides|dot balls|singles) (?:by|for|of|from|hit by) (?:each|both|every|the two)(?: of the)? (?:team|side)s?$/,
    (found) => ({ intent: EACH[(found[1] ?? found[2])!]!, eachTeam: true })],
  [new RegExp(`^(?:(?:what (?:was |is |s )?|how (?:big|much|many runs) (?:was |is |were )?)?(?:the )?)?(${ORDINALS.slice(0, 10).join('|')}|\\d{1,2}(?:st|nd|rd|th)) wicket (?:partnership|stand)$|^(?:what (?:was |is |s )?|how (?:big|much) (?:was |is )?)?(?:the )?(?:partnership|stand) (?:for|of) (?:the )?(${ORDINALS.slice(0, 10).join('|')}|\\d{1,2}(?:st|nd|rd|th)) wicket$`
    + `|^how (?:many(?: runs)?|much) (?:(?:were|was|did|have|they) )*(?:add(?:ed)?|put on|ma[dk]e|scored?) for (?:the )?(${ORDINALS.slice(0, 10).join('|')}|\\d{1,2}(?:st|nd|rd|th)) wicket$`),
    (found) => ({ intent: 'stand_for', wicket: toNumber((found[1] ?? found[2] ?? found[3])!) })],
  [/^(?:what (?:was |is |s )?|how (?:big|much|long|many (?:runs|balls)) (?:was |is |did |were )?)?(?:the )?(?:last|previous) (?:partnership|stand)(?: (?:last|worth|put on|add|make|face|go on))?$/, one('stand_for')],
  [/^how (?:many overs|long) (?:is |are |does |will )?(?:(?:there |the |this |it |a |an |each |per |one |every )*)(?:match|game|innings|side|team|last)?(?: (?:last|go on|get|bat|have|gets?|bats?|play))?$|^(?:kitne|how many) overs? (?:ka|ki|wala|over) (?:match|game|innings) (?:hai|he)$|^(?:is (?:it|this) a )?t ?20(?: (?:match|game))?$/, one('match_length')],
  [/^who (?:is |s |was |has |will )?(?:batting|bats?|batted|came in|comes in|come in|in|the)?(?:(?: ?at)? ?(?:number|no|position)| at) (\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|eleven)(?: (?:batter|batsman))?$/, (found) => ({ intent: 'batting_at', over: toNumber(found[1]!) })],
  [/^how (?:did|has) (?:it|the|they|this)?(?: innings)? ?(?:end|ended|finish|finished)$/, one('score')],
  // The team is already taken out of these.
  [/^how many (?:overs|balls) (?:did|have|has) (?:they |the team )?(?:bat|batted|face|faced|play|played|use|used)(?: for)?$/, one('score')],
  [/^runs? kitn[aei](?: (?:hua|hue|bane|hai|hain))*$|^kitn[ae] runs? (?:hua|hue|huye|bane|bana|ban gaye|ho gaye|ho gaya|banaye|banaya)(?: hain?)?$|^ne kitn[ae] (?:runs? )?(?:banaye|banaya|bana|kiye|kiya|mare|maare)(?: hain?)?$|^ne kitna score (?:kiya|banaya|kiye)(?: hai)?$/, one('score')],
  [/^kitn[ei] (?:balls?|gend) (?:bachi|bache|bacha|baki|left)(?: hain?)?$/, one('balls_left')],
  [/^kitn[ei] overs? (?:bachi|left|bache hue)(?: hain?)?$/, one('overs_left')],
  [/^kitn[ei] wickets? (?:bachi|left|bache hue|haath me|haath mein)(?: hain?)?$/, one('wickets_left')],
  [/^how many runs (?:(?:have|has|were|they|been|come|came|scored?|added?|made|there) )*since (?:the )?last wicket(?: fell)?$/, one('partnership')],
  [/^who (?:are|is|s) (?:the )?(?:two |both |2 )?(?:current )?(?:batters?|batsm[ae]n) (?:at the crease|batting|in|now)$|^(?:kaun|kon) (?:khel (?:raha|rahe|rha)|crease (?:pe|par))(?: hain?)?$/, one('at_the_crease')],
  [/^(?:how (?:long|much)(?: time)?(?: is)? (?:until|till|before|left in) |when (?:does|will|is|do) )(?:the |this )?(?:innings|match|game)(?: (?:is |going to )?(?:ends?|finish(?:es)?|over|be over|done))?$|^how (?:long|much)(?: is)? left$|^how many overs (?:do they )?(?:still )?remain$/, one('overs_left')],
  [/^how many (?:balls|deliveries) (?:do they )?(?:still )?remain$/, one('balls_left')],
  [/^(?:(six(?:es)?)|(fours?)|boundar(?:y|ies)) (?:count|tally|total)$/, (found) => ({ intent: found[1] ? 'sixes' : found[2] ? 'fours' : 'boundaries' })],
  [/^how many times (?:has|did|have) (?:the )?ball (?:been |gone |go |went |hit |sailed |disappeared )+(?:for |over )?(?:a |the )?(?:(six|rope)|(four)|boundary)$/, (found) => ({ intent: found[1] ? 'sixes' : found[2] ? 'fours' : 'boundaries' })],
  [/^(?:any |how many )?(run ?outs?|stumpings?|lbws?|catches)(?: (?:decisions?|dismissals?|given|taken))?$/, (found) => ({ intent: 'dismissals', how: found[1] === 'catches' ? 'caught' : dismissal(found[1]!) })],
  [/^(?:is|are|was|were|did) (?:they |the team )?(?:batting|bat|bowling|bowl|fielding|field) (?:first|second)$/, one('batted_first')],
  [/^who (?:are|is|s) (?:they )?(?:playing|up|facing|playing up)(?: against)?$|^who (?:are|is|s) (?:the |their )?(?:opposition|opponents?)$/, one('teams')],
  [/^what (?:format|(?:kind|type|sort) of (?:match|game|cricket))(?: (?:is|are|do) (?:this|it|they))?(?: match| game| playing| play)?$/, one('match_length')],
  [/^(?:who|which (?:batter|batsman)) (?:will |is going to |s going to )?(?:comes?|be|bats?)(?: in| out)? next$|^who (?:is |s )?(?:(?:coming|going)(?: in| out)? next|(?:the )?next (?:batter|batsman|man)(?: in)?)$|^(?:agla|agle|next) (?:batsman|batter)(?: (?:kaun|kon))?(?: hai| hoga| aayega| aaega)?$|^kitn[ei] (?:batsm[ae]n|batters?|khiladi|players?) (?:bache|bacha|baki|left)(?: hain?)?$/, one('yet_to_bat')],
  [/^(?:ne |ko )?kitn[ae] (?:runs? |score |target )?(?:ban[ae]y?eg[aie]|banayenge|banaenge|bana (?:legi|lenge|payegi|payenge)|milega|hoga|set hoga)$/, one('projected')],
  [/^(?:kaun|kon) (?:(?:kaun|kon) )?(?:bowling|ball|gend) (?:kar|daal|dal) (?:chuka|chuke)(?: hain?)?$|^kis kis ne (?:bowling|ball|gend) (?:ki|kari|dali|daali)(?: hai)?$/, one('bowlers_used')],
  [/^which over (?:is|was) (?:the )?best (?:for|to) (?:batting|bat|batters|runs|scoring|score)$|^(?:kaunsa|konsa) over (?:sabse )?(?:most expensive|biggest)(?: (?:hai|tha|raha))?$/, one('biggest_over')],
  [/^(?:tell me )?(?:something|anything)(?: (?:interesting|cool|fun|new|nice))? about (?:the |this )?(?:match|game)$/, one('summary')],
  [/^how many overs (?:has|have|does|did) (?:the )?(?:got |have )?(?:left|remaining|to bowl)$/, one('bowler_left', { scope: { currentBowler: true } })],
  // One player again.
  [/^@ (?:abhi )?kitn[ea] (?:runs? )?(?:pe|par|per)(?: (?:hai|hain|he|not out))*$|^kitn[ei] overs? (?:bowling )?(?:ki|kiye|dale|daale|phenke|dali|daali) @ ne$|^@ ne kitn[ei] overs? (?:bowling )?(?:ki|kiye|dale|daale|phenke|dali|daali)(?: hain?)?$/, (_, [player]) => ({ intent: 'player', player })],
  [/^(?:who|which bowler) (?:got|took|had|nailed) @$|^(?:the |which )?(?:bowler|one) (?:who |that )?(?:got|dismissed|took|bowled|removed|caught) @(?: out)?$/, (_, [player]) => ({ intent: 'how_out', player })],
  [/^(?:has|did|was) @ (?:get |got |been |gone? )*(?:hit|smashed|gone|go) for (?:a |any |how many )?(?:(six(?:es)?)|(fours?)|boundar(?:y|ies))$|^how many (?:(sixes)|(fours)|boundaries) (?:has|have|did|was) @ (?:conceded?|given? up|given?(?: away)?|leak(?:ed)?|been hit for|gone? for|get hit for|hit for)(?: away)?$/,
    (found, [bowler]) => ({ intent: found[1] ?? found[3] ? 'sixes' : found[2] ?? found[4] ? 'fours' : 'boundaries', bowler })],
  [about('(?:percent(?:age)?|share|proportion)(?: (?:of|the|their|his|all|have|has|were|was|are|is|been|balls?|deliveries|legal|faced|bowled|by|for|from|s|@))* dot(?:s| balls?)?|dot(?: ball)? (?:percent(?:age)?|share)',
    'what how much is are was were the of in their his balls deliveries for by from @ s'), (_, [player]) => ({ intent: 'dot_share', player: player ?? null })],
];
const EACH: Record<string, Meaning['intent']> = {
  sixes: 'sixes', fours: 'fours', boundaries: 'boundaries', 'fours and sixes': 'boundaries', wickets: 'wickets', extras: 'extras', wides: 'wide', 'no balls': 'noball', 'dot balls': 'dot_balls', singles: 'singles',
};

// What two players can be compared on, by the words that ask for it.
const MEASURES: [RegExp, Measure][] = [
  [/\bstrike ?rate\b|\bfaster\b/g, 'strike rate'], [/\beconom(?:y|ical)(?: rate)?\b/g, 'economy'], [/\bwickets?\b/g, 'wickets'],
  [/\bsix(?:es)?\b|\bchh?akk[ea]\b/g, 'sixes'], [/\bfours?\b|\bchauk[ea]\b/g, 'fours'], [/\bballs?\b/g, 'balls'], [/\bruns?\b|\bscor(?:e|ed|er|ing)\b|\bbatt(?:ed|ing)\b/g, 'runs'],
];
// The other words such a question may have. Any more, and it is about something else.
const AROUND_TWO = new RegExp(`\\b(?:${`
  who whose which what how many much is s are was were has have had did does do of the a in this match game better best more most higher highest bigger good
  batter batsman bowler player hit taken take took made make got get faced played bowled compare comparison between and or vs versus v than with to aur ya
  muqabla mukabla muqaabla me mein se ne ka ki ke kisne kiska kiski kiske kaun zyada jyada achha accha behtar banaye banaya liye liya mare maare lagaye khele hai hain he both
`.trim().split(/\s+/).join('|')})\\b|@`, 'g');

/** "Who has the better strike rate, Teja or Varma?", "compare Teja and Varma", "Teja vs Tambe". Null when it asks anything else of the two. */
function twoPlayers(shape: string, names: string[]): Pick<Meaning, 'intent' | 'player' | 'bowler' | 'measure'> | null {
  if (names.length !== 2 || !/@ (?:.* )?(?:and|or|vs|versus|v|aur|ya|than|with|to) @/.test(shape)) return null;
  if (/@ to @/.test(shape) && !/\bcompare\b/.test(shape)) return null; // one bowling to the other
  const asked = MEASURES.filter(([word]) => new RegExp(word.source).test(shape));
  // "Scored more sixes" is about the sixes, and "scored more" about the runs.
  const picked = asked.length > 1 ? asked.filter(([, measure]) => measure !== 'runs') : asked;
  if (picked.length > 1) return null;
  const left = MEASURES.reduce((text, [word]) => text.replace(word, ' '), shape).replace(AROUND_TWO, ' ').trim();
  return left ? null : { intent: 'versus', player: names[0]!, bowler: names[1]!, measure: picked[0]?.[1] };
}

// Real players a fan may try. None of these words is a name here or a word in a question.
const FAMOUS = new RegExp(`\\b(?:${`
  virat kohli sachin tendulkar dhoni rohit bumrah jasprit shubman pant rishabh jadeja ashwin shami siraj pandya hardik suryakumar dravid ganguly sehwag gavaskar
  raina yuvraj harbhajan gambhir chahal kuldeep mandhana smriti harmanpreet shafali starc cummins maxwell warner ponting gilchrist stokes buttler archer
  williamson boult babar rizwan shaheen afridi rabada villiers gayle pollard bravo narine russell malinga sangakkara
`.trim().split(/\s+/).join('|')})\\b`);

const TEAM_WORDS = new RegExp(`\\b(?:(?:for|by) )?(?:${[...TEAMS.map((t) => t.name), ...TEAMS.flatMap((t) => t.name.split(' '))].join('|').toLowerCase()})\\b(?: s\\b)?`, 'g');

/** The question as a template sees it: no punctuation, no team, and no words left over from the innings. */
function outline(rest: string) {
  const { names, blanked } = namesIn(rest);
  const shape = blanked.replace(/[^\p{L}\p{N}@]+/gu, ' ')
    .replace(TEAM_WORDS, ' ')
    .replace(/\s+/g, ' ').trim()
    .replace(/ (?:of|in) (?:the |this )?(?:match|game)$/, '')
    .replace(/(?: (?:in|of|for|by|the|so|far|yet|now|right|currently|today|tonight|ab|tak|abhi|please|bro))+$/, '');
  return { names, shape };
}

// "How big is the current partnership?" and its like, with nothing else in them.
const PLAIN_PARTNERSHIP = /^(?:(?:what(?: is| s)?|how (?:big|long|much) is|tell me about) )?(?:the )?(?:(?:current|present|ongoing) )?(?:partnership|stand)(?: (?:worth|now|right now|so far))*$|^how (?:is|s|was|long|good|big|many (?:runs|balls))(?: (?:is|has|was|have|are))?(?: the| this| their)?(?: current)? (?:partnership|stand)(?: (?:is|has|been|going|lasted|lasting|looking|gone|worth|on|now|so far))*$/;

// What can be counted over any part of the match. Order matters: "leg byes" before "byes".
const SUBJECTS: [Meaning['intent'], RegExp][] = [
  ['boundaries', /\bboundar(y|ies)\b/], ['fours', /\bfours?\b|\bchauk[ae]\b|\b4'?s\b/], ['sixes', /\bsix(es)?\b|\bchh?akk?[ae]\b|\b6'?s\b/],
  ['dot_balls', /\bdot balls?\b|\bdots\b/], ['wide', /\bwides?\b/], ['noball', /\bno[ -]?balls?\b/],
  ['singles', /\bsingles\b|(?<=\b(?:many|kitne) )single\b/], ['doubles', /\b(?:doubles|twos)\b/], ['threes', /\bthrees\b/], ['free_hits', /\bfree[ -]?hits?\b/], ['catches', /\bcatches\b/],
  ['legbye', /\bleg[ -]?byes?\b/], ['bye', /(?<!leg[ -]?)\bbyes?\b/], ['extras', /\bextras?\b/], ['wickets', /\bwickets?\b|\b(got|was|were) out\b/],
];

/** The one thing a question asks to have counted, 'mixed' when it asks for two, or null. */
export function subjectOf(text: string): Meaning['intent'] | 'mixed' | null {
  const found = SUBJECTS.filter(([, pattern]) => pattern.test(text)).map(([intent]) => intent);
  if (found.every((f) => f === 'fours' || f === 'sixes' || f === 'boundaries') && found.length > 1) return 'boundaries';
  return found.length > 1 ? 'mixed' : found[0] ?? null;
}

// "How many sixes have been hit so far?": one thing to count, and nothing else that could change the question.
const PLAIN_COUNT = new RegExp(`^(?:${`
  how many much number of total kitne kitna kitni the a have has had been were was are is there did we get got
  hit scored taken fallen fell gone lost bowled given they run so far yet till now ab tak abhi in this match mein me
  lage laga lagi lagaye mare maare gire gira gir gaye gaya hue hua huye hai hain ho the
`.trim().split(/\s+/).join('|')}|\\s)*$`);

/** What a plain question like that counts, or null. */
function plainCount(rest: string): Meaning['intent'] | null {
  const text = rest.replace(/[^\p{L}\p{N}'-]+/gu, ' ').trim();
  const subject = subjectOf(text);
  if (!subject || subject === 'mixed' || !/^(?:how many|number of|total|kitn[eai])\b/.test(text)) return null;
  const words = SUBJECTS.filter(([intent]) => intent === subject || subject === 'boundaries').map(([, pattern]) => pattern);
  return PLAIN_COUNT.test(words.reduce((left, word) => left.replace(new RegExp(word, 'g'), ' '), text)) ? subject : null;
}

// Hinglish puts the question word last: "run rate kya hai" is "what is the run rate".
const ASKED_LAST = / (?:kaun ?s[ai]|kons[ai]|kaun|kon|kya|kitn[aei])(?: chal (?:raha|rahi|rha))?(?: (?:hai|hain|he|tha|thi|the|hua))?$/;

const WICKET_FROM_THE_END = new RegExp(`\\b${NTH_LAST} (?:wicket|(?:man|batter|batsman|player) (?:to (?:get|be) )?out)\\b|\\bout ${NTH_LAST}$`);
// "The second best", "the third last": an answer about the best or the last one would leave out the "second".
const ONE_OF_SEVERAL = new RegExp(`\\b${NTH}[\\s-]+(?:to[\\s-]+)?(?:last|most|least|best|top|leading|biggest|highest|largest|longest|worst|lowest|fewest|smallest|cheapest|costliest|fastest|quickest|slowest|six|four|boundary|wide|no[\\s-]?ball|(?:leg[\\s-]?)?bye|extra|dot|single|free hit|catch|maiden|duck)\\b`);
const NTH_WICKET = new RegExp(`\\b(\\d+(?:st|nd|rd|th)|${ORDINALS.join('|')})\\s+wicket\\b`);
const WHO = /\b(who|which|kisne|kaun|kiska)\b/;
// Kinds of answer that are about the team, and kinds that pick one player out of everyone.
export const ABOUT_THE_TEAM = new Set<Meaning['intent']>(['score', 'run_rate', 'wickets']);
export const ABOUT_EVERYONE = new Set<Meaning['intent']>([
  'strike_rate', 'top_scorer', 'best_bowler', 'best_economy', 'worst_economy', 'most_boundaries', 'most_conceded', 'most_dots', 'most_catches',
]);
export const JUST_A_NAME = /^\W*\p{L}+ \p{L}+(?:['’]?s)? (?:runs?|wickets?|score|figures|stats)\W*$/iu; // "Umran Malik wickets"
const SUPERLATIVE = /\b(most|top|best|biggest|highest|maximum|sabse)\b/;

/**
 * Questions that code can read for certain, so the AI is not asked. It tends to pick the nearest
 * kind it knows, which answers a different question: "score after 5 overs" got the current score.
 * Returns null when the question is not one of these.
 */
export function readByCode(asked: string): Meaning | null {
  return read(asked) ?? readPastTypos(asked);
}

/** The rules below, and then the wider ones for what they could not place. */
function read(asked: string): Meaning | null {
  const found = readWords(asked);
  return found && (found.intent !== 'unknown' || found.stranger) ? found : readMore(asked) ?? found;
}

/** "Run rate and projected score", "What's the score? Who is batting?": up to four whole questions, each one read for certain. */
function readEach(asked: string): Meaning | null {
  const parts = asked.split(/\?+|,|&|\b(?:and|aur)\b/i).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return null;
  const all: Meaning[] = [];
  for (const [i, part] of parts.entries()) {
    const question = i ? followUp(part, [parts[0]!]) : part; // "and how many balls did he face?"
    const meaning = question && read(question);
    if (!meaning || ['unknown', 'help', 'about'].includes(meaning.intent)) return null;
    // "Sixes by Teja and Varma", "sixes in over 1 and over 3": a name or an over is no question of its own.
    if (i && /^(?:@|s| )*$/.test(outline(readScope(question).rest).shape)) return null;
    // "How many wides and no-balls in over 5", "how many dots and sixes did Teja have": the end belongs to all of them.
    const isBareCount = i && /^(?:(?:how (?:many|much)|number of|total|kitn[eai]) )?(?:\S+ ?){1,2}$/i.test(parts[i - 1]!) && !/\b(?:who|what|which|score|scorer|target)\b/i.test(parts[i - 1]!);
    if (isBareCount && (meaning.player || meaning.bowler || meaning.team || meaning.scope?.overs || meaning.scope?.innings || NEEDED.test(question))) return null;
    all.push(meaning);
  }
  const [first, ...also] = all;
  return { ...first!, also };
}

const BOTH_SIDES = /^(?:compare(?: (?:the|both|of|teams|two|their|scores?))*|(?:which|what) (?:team|side)(?: (?:has|have|had|is|was|did|scored?|made?|got|hit|lost|the|most|better|best|higher|highest|bigger|a|runs|score|start))*(?: (sixes|fours|boundaries|wickets|dot balls))?|how many (?:runs|(sixes|fours|boundaries|wickets|dot balls)) (?:did|have|has) (?:both|each) (?:teams?|sides?) (?:score|make|hit|get|lose)d?|(?:what (?:was|is|were) )?(?:the )?(?:score|scores|runs) (?:of|by|for) (?:both|each)(?: the)? (?:teams?|sides?)|both (?:teams|sides) (?:s )?(?:score|scores|runs))$/;
const RUN_RATE = /^(?:(?:what|how much|kya|kitna) (?:is |was |s )?)?(?:the |their )?(?:run ?rate|rr|runs (?:per|an|each) over)(?: (?:kya|kitna|tha|hai|was|like))*$/;

// "Are we in the powerplay?", "when does the powerplay end?"
const ABOUT_POWERPLAY = /^how many (?:more )?overs (?:(?:is|are|in|of|the|does|a|left|remaining|still|there|to go) )*power ?play(?: last| left| remaining| (?:is|are) left)?$|^power ?play (?:mein|me|ke|ki) (?:aur |abhi )?kitn[ei] overs? (?:bach[aei]|baa?ki|left)(?: hain?)?$|^(?:(?:are|is|was|when|has|what|how|long|we|they|it|this|did|does|do|will|still|in|the|kya|abhi) )+power ?play(?: overs)?(?: (?:over|end|ends|ended|finish|finished|last|start|still|on|going|done|now|yet|hai|chal|raha|khatam|ho|gaya))*$|^power ?play (?:khatam|chal|over|on)(?: (?:ho|gaya|raha|hua|hai|kya))*$/;
// "How many balls are left in this over?", "is over mein kitni ball bachi hai". Every word must be one of these.
const LEFT_IN_OVER = /^(?=.*\b(?:balls?|deliveries|gend)\b)(?=.*\bover\b)(?=.*\b(?:left|remain(?:s|ing)?|to (?:go|come)|more|bach[aei]|baa?ki)\b)(?:(?:how|many|kitn[aei]|balls?|deliveries|gend|are|is|there|still|more|left|remain(?:s|ing)?|to|go|come|be|bowl(?:ed)?|in|of|this|the|current|over|aur|abhi|mein|me|ki|ke|bach[aei]|baa?ki|hui|hue|hain?|does|do|he|they|has|have|got|yet)(?: |$))+$/;
// "How many wickets were left after 10 overs?", with the overs taken out.
const WICKETS_LEFT = /^(?=.*\bwickets?\b)(?=.*\b(?:left|remaining|in hand|bach[aei]|baa?ki)\b)(?:(?:how|many|kitn[aei]|wickets?|were|are|did|do|they|have|had|left|remaining|in|hand|still|the|there|then|at|end|of|by|hain?|bach[aei]|baa?ki)(?: |$))+$/;
// What is left, possible or needed in a part of the match. The rules below only count what has happened in it.
const STILL_TO_COME = /\b(?:left|remain(?:s|ing)?|in hand|bach[aei]|baa?ki)\b|\bhow (?:many|much) more\b|\bhow (?:many|much)\b.*\b(?:can|could|should|must)\b|^\W*(?:can|could|should|must) (?:they|he|she|it|@|the|this|that|any)\b/;
const TO_WIN = /\b(?:target|to win|required?|need(?:s|ed)?|chahiye)\b/;
const NTH_BALL = `last|${ORDINALS.slice(0, 6).join('|')}|[1-6](?:st|nd|rd|th)`;
const ONE_BALL = new RegExp(`\\b(?:ball |over )?(\\d{1,2})\\.([1-6])(?: overs?)?\\b|\\b(${NTH_BALL}) ball (?:of|in) (?:the )?(?:over (?:number |no )?(\\d{1,2}|${NUMBER_WORDS.slice(0, 20).join('|')})|(\\d{1,2}(?:st|nd|rd|th)|${ORDINALS.join('|')}) over)\\b`);
const BALL_FROM_THE_END = new RegExp(`\\b${NTH_LAST} (?:ball|delivery|gend)\\b`);
const AROUND_ONE_BALL = /^(?:(?:kya|hua|pe|par|mein|me|what|who|how|when|was|is|were|did|the|score|happened|it|they|on|at|in|of|off|after|ball|got|out|bowled|bowling|batting|faced|came|from|runs?|many|tell|me|about|show|s|innings) ?)*$/;
/** "What happened at 2.3?", "the score after 10.3 overs", "the last ball of over 5", with nothing else asked. */
function oneBall(question: string): Pick<Meaning, 'at' | 'scope'> | null {
  const text = normalise(question);
  const back = BALL_FROM_THE_END.exec(text);
  const found = back ?? ONE_BALL.exec(text);
  if (!found) return null;
  const { scope, rest } = readScope(text.replace(found[0], ' '));
  if (scope.overs || scope.unreadable || scope.currentBowler || !AROUND_ONE_BALL.test(outline(rest).shape)) return null;
  if (back) return { at: { back: toNumber(back[1]!) }, scope };
  const [, over, ball, nth, one, other] = found;
  if (over) return { at: { over: Number(over), ball: Number(ball) }, scope };
  return { at: { over: toNumber((one ?? other)!) - 1, ball: nth === 'last' ? 'last' : toNumber(nth!) }, scope };
}

/**
 * The most, the least, everyone or nobody of one kind, and the run rate, over any part of the match. It is asked last,
 * and every word must fit, so it only answers what the rules above leave.
 */
function readMore(asked: string): Meaning | null {
  const question = spelled(asked);
  const team = findTeam(question);
  const { scope, rest } = readScope(question);
  const { names, shape } = outline(rest);
  // "Who has scored the most off Shaikh?" counts only the balls Shaikh bowled.
  const off = names.length === 1 ? /^(.+) (?:off|against|from) @$/.exec(shape) : null;
  if (scope.unreadable || scope.currentBowler || (names.length && !off) || FAMOUS.test(normalise(question))) return null;
  if (scope.overs && !off && RUN_RATE.test(shape)) return { intent: 'part_rate', player: null, over: null, team, scope };
  const tally = readTally(off ? off[1]! : shape);
  if (!tally || (off && tally.by !== 'batter')) return null;
  // Who has none of something is about this innings, unless the question says otherwise.
  const part: Scope = tally.want === 'none' && !scope.overs && !scope.innings && !team ? { ...scope, innings: 'current' } : scope;
  return { intent: 'tally', player: null, over: null, team, scope: part, tally, bowler: off ? names[0] : undefined, fielding: Boolean(team && tally.by === 'bowler') };
}

/** One slip of the thumb apart: a letter missing, added or wrong, or two swapped. The first letter is right, and a wrong letter only counts in a longer word. */
function isSlip(typed: string, word: string): boolean {
  if (typed[0] !== word[0] || Math.abs(typed.length - word.length) > 1 || word.length < 4) return false;
  let i = 0;
  while (i < word.length && typed[i] === word[i]) i++;
  const [a, b] = [typed.slice(i), word.slice(i)];
  return a.slice(1) === b || a === b.slice(1) || (word.length > 4 && a.slice(1) === b.slice(1))
    || (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2));
}

/**
 * "how mnay wikets" with its odd words put right. Every way to put them right is read, and the answer counts only when
 * all that can be read mean the same: "chake" could be fours or sixes, so it stays with the AI. Names are never guessed here.
 */
function readPastTypos(asked: string): Meaning | null {
  const words = normalise(spelled(asked)).split(/(\p{L}+)/u);
  let ways = [''];
  let slips = 0;
  for (const word of words) {
    const isWord = /^\p{L}+$/u.test(word) && !KNOWN_WORDS.has(word) && !NAME_WORDS.has(word) && !NUMBER_WORDS.includes(word) && !TEMPLATE_WORDS.has(word);
    const near = isWord ? [...KNOWN_WORDS, ...TEMPLATE_WORDS].filter((known) => isSlip(word, known)) : [word];
    if (isWord && ++slips > 2) return null;
    ways = ways.flatMap((way) => near.map((fixed) => way + fixed));
    if (!ways.length || ways.length > 24) return null;
  }
  if (!slips) return null;
  const found = ways.map(read).filter((meaning) => meaning && meaning.intent !== 'unknown');
  return found.length && new Set(found.map((meaning) => JSON.stringify(meaning))).size === 1 ? found[0]! : null;
}

// "Kiran's last over", "his last 2 overs". The last over he bowled is not the last over of the innings.
const OWN_OVER = /(?:@(?: s| ka| ke| ki)?|\b(?:his|their|her|apn[aei]|usk[aei])) (?:last|latest|previous|pichl[aei]|aakhri) (?:(\d|two|three|four) )?overs?\b/;
const OWN_NTH_OVER = new RegExp(`(?:@(?: s| ka| ke| ki)?|\\b(?:his|their|her|apn[aei]|usk[aei])) (?:${NTH_LAST}|${NTH}) over\\b`);
const LAST_OVER = /\b(?:last|latest|previous|pichl[aei]|aakhri) (?:(\d|two|three|four) )?overs?\b/;
const BOWLING_WORDS = /\b(?:gives?|gave|given|concede[sd]?|leak(?:s|ed)?|diy[ae]|went for|go(?:ne)? for|bowl(?:s|ed|ing)?)\b/;
const BATTING_WORDS = /\b(?:scored?|scoring|made?|hit|bana[iy]?[ea]|mar[ea]|bat(?:ted|ting)?|fac(?:e|ed|ing))\b/;
function theirOvers(q: string): Pick<Meaning, 'intent' | 'player' | 'over' | 'nth'> | null {
  const { names, shape } = outline(q);
  const one = names.length === 1 ? shape.match(OWN_NTH_OVER) : null;
  // "His third over" is the third one he bowled, not over 3 of the innings.
  if (one) {
    const isRead = [null, 'wickets'].includes(subjectOf(shape)) && !BATTING_WORDS.test(shape) && !WHO.test(shape);
    return isRead ? { intent: 'own_overs', player: names[0]!, over: 1, nth: one[1] ? -toNumber(one[1]) : toNumber(one[2]!) } : { intent: 'unknown', player: null, over: null };
  }
  const found = shape.match(OWN_OVER) ?? (BOWLING_WORDS.test(shape) ? shape.match(LAST_OVER) : null);
  if (names.length !== 1 || !found || BATTING_WORDS.test(shape) || WHO.test(shape)) return null;
  if (ONE_OF_SEVERAL.test(shape)) return null; // "what did Kiran concede in the second last over"
  // Its answer has the runs and the wickets. A question about anything else, such as wides, is refused.
  if (![null, 'wickets'].includes(subjectOf(shape))) return { intent: 'unknown', player: null, over: null };
  return { intent: 'own_overs', player: names[0]!, over: found[1] ? toNumber(found[1]) : 1 };
}

function readWords(asked: string): Meaning | null {
  const question = spelled(asked);
  const q = normalise(question);
  const { scope, rest } = readScope(question);
  const player = findPlayer(question);
  const team = findTeam(question);
  const ball = oneBall(question);
  if (ball) return { intent: 'ball_at', player: null, over: null, team, ...ball };
  if (ABOUT_POWERPLAY.test(q.replace(/[^\p{L}\p{N}]+/gu, ' ').trim())) return { intent: 'powerplay', player: null, over: null, team, scope: {} };
  if (/^(?:is (?:this|it)|are (?:we|they) (?:in|on)) the (?:last|final) over(?: of the innings)?\W*$/.test(q)) return { intent: 'where_now', player: null, over: null, team, scope: {} };
  if (LEFT_IN_OVER.test(q.replace(/[^\p{L}\p{N}]+/gu, ' ').trim())) return { intent: 'balls_left', player: null, over: null, team: null, scope: { overs: { over: 'current' } } };
  const meaning = (intent: Meaning['intent'], more: Partial<Meaning> = {}): Meaning => ({ intent, player: null, over: null, team, scope, ...more });
  const refuse = meaning('unknown');
  if (FAMOUS.test(q)) return meaning('unknown', { stranger: true });
  const own = theirOvers(q);
  if (own) return meaning(own.intent, { ...own, scope: {} });
  if (!scope.overs && !scope.currentBowler && !scope.unreadable) {
    const { names, shape } = outline(rest);
    const two = twoPlayers(shape, names);
    if (two) return meaning(two.intent, two);
    const whole = (said: string, who: string[]): Meaning | null => {
      for (const text of new Set([said, said.replace(ASKED_LAST, '')])) {
        for (const [pattern, read] of TEMPLATES) {
          const found = text.match(pattern);
          if (!found) continue;
          const { intent, ...more } = read(found, who);
          return meaning(intent, more);
        }
      }
      return null;
    };
    // "How did Rane and Sawant get out?" is the same question about each of them.
    const [first, second] = names;
    const [one, also] = names.length === 2 && /@ (?:and|aur) @/.test(shape) ? names.map((name) => whole(shape.replace(/\bboth\b/, ' ').replace(/@ +(?:and|aur) @/, '@').replace(/ +/g, ' '), [name])) : [];
    const found = whole(shape, names) ?? (first !== second && one && also && (one.player || one.bowler) ? { ...one, also: [also] } : null);
    if (found) return found;
  }
  const fromTheEnd = WICKET_FROM_THE_END.exec(rest);
  if (fromTheEnd && !player && !scope.overs) return meaning('fall_of_wicket', { wicket: -toNumber((fromTheEnd[1] ?? fromTheEnd[2])!) });
  if (ONE_OF_SEVERAL.test(rest)) return refuse;
  if (!scope.overs && !scope.innings && !scope.currentBowler && !player && !team) {
    const counted = plainCount(rest);
    // "How many twos have they run?" is about the side batting now.
    if (counted) return meaning(counted, /\bthey\b/.test(rest) ? { scope: { ...scope, innings: 'current' } } : {});
  }
  // "Which team scored more in the powerplay?", "compare the powerplays". "More" is already taken out.
  const sides = scope.overs && !scope.unreadable && !player ? BOTH_SIDES.exec(outline(rest).shape) : null;
  if (sides) return meaning(EACH[sides[1] ?? sides[2] ?? ''] ?? 'runs', { team: null, eachTeam: true });
  // Before the looser rules below, which would answer one half and leave the other out.
  const each = readEach(asked);
  if (each) return each;
  if (NOT_IN_DATA.test(q)) return meaning('unknown', { notHeld: true });
  if (NOT_WORKED_OUT.test(q)) return refuse;
  if (PLAIN_PARTNERSHIP.test(q.replace(/[^\p{L}]+/gu, ' ').trim())) return meaning('partnership');
  if (scope.overs && 'first' in scope.overs && !scope.unreadable && !player && WICKETS_LEFT.test(outline(rest).shape)) return meaning('wickets_left');
  const isToCome = [rest, outline(rest).shape].some((text) => STILL_TO_COME.test(text));
  if ((scope.overs || NTH_WICKET.test(rest) || (scope.currentBowler && !/\bovers?\b/.test(rest))) && (isToCome || TO_WIN.test(rest))) return refuse;
  // "Tell me about over 7", "summarise the last three overs", "what is happening in this over".
  if (scope.overs && !scope.unreadable && /^(?:(?:tell me|what|how) about|what (?:is |s )?(?:happening|going on)|summari[sz]e|recap|talk me through)$/.test(outline(rest).shape)) return meaning('runs');
  // A word nobody here knows may change the question, such as a name that is not in this match.
  if (!allKnown(rest)) return null;
  if (scope.unreadable) return refuse;
  if (scope.innings && isToCome) return scope.innings === 'current' ? null : refuse; // what is left of this innings, the AI can place
  // Two players, and none of the whole questions above: what follows reads one name at most, so its answer would be about neither.
  if (namesIn(question).names.length > 1) return refuse;

  const nth = NTH_WICKET.exec(rest)?.[1];
  if (nth) return player || /partnership|together|stand/.test(rest) ? refuse : meaning('fall_of_wicket', { wicket: toNumber(nth) });
  if (/\bcompare\b/.test(rest) && !/rate/.test(rest) && !scope.overs) return meaning('compare');
  if (/\bwho('s| is)? lead(s|ing)?\b/.test(rest) && !/scor|wicket|run/.test(rest)) return meaning('leaders');

  const subject = subjectOf(rest);
  // "How many singles do they need?", "who needs a six?": how many there have been is no answer to it. A bowler's figures are one.
  if (subject && NEEDED.test(rest) && !/\bruns?\b|\d/.test(rest) && !(player && subject === 'wickets')) return refuse;
  // Who bowled it, or who hit it: "sixes did Pasha concede" is not about Pasha's batting.
  const conceded = /\b(bowl(s|ed)?|concede[sd]?|gives?|gave|given|diy[ae]|leak(s|ed)?|off|against)\b/.test(rest);
  const taken = /\b(taken|took|take|liye|concede[sd]?|gave|given|bowled)\b/.test(rest);
  const counted = (intent: Meaning['intent']) => {
    const bowlingKind = ['wickets', 'wide', 'noball', 'bye', 'legbye', 'extras'].includes(intent);
    if (player) return meaning(intent, bowlingKind || conceded ? { bowler: player, team: null } : { player });
    return meaning(intent, { fielding: Boolean(team && taken) });
  };

  // One player's runs in a part of the match, with the bat or as the bowler.
  const runsOfOne = player && !subject && (scope.overs ? /\b(?:runs?|score)\b/ : /\bruns?\b/).test(rest) && !WHO.test(rest) ? meaning('runs', conceded ? { bowler: player, team: null } : { player }) : null;

  if (scope.overs) {
    if (/\b(need|needs|needed|require|required|chahiye|will|rate|economy|partnership|last|latest|first|least|fewest|lowest)\b/.test(rest) || SUPERLATIVE.test(rest)) return refuse;
    if (subject === 'mixed') return refuse;
    if (WHO.test(rest) && (subject !== 'wickets' || /\b(?:took|taken?|got|picked) (?:up )?(?:a |the |any |most )?wickets?\b/.test(rest)) && !(subject === null && /\bbowl/.test(rest))) return refuse;
    if (subject && !(subject === 'wickets' && /\bruns?\b/.test(rest))) return counted(subject);
    return player && !runsOfOne ? refuse : runsOfOne ?? meaning('runs');
  }
  if (scope.currentBowler) {
    if (SUPERLATIVE.test(rest) || subject === 'mixed') return refuse;
    if (/\bovers?\b.*\b(?:left|remaining|to bowl|bache|baki)\b|\bmore overs?\b/.test(rest)) return meaning('bowler_left');
    if (subject) return counted(subject);
    return meaning(WHO.test(rest) ? 'at_the_crease' : 'player');
  }
  const plain = subject && subject !== 'mixed' && !WHO.test(rest) && !SUPERLATIVE.test(rest) && !/\b(last|latest)\b/.test(rest) ? subject : null;
  if (plain && (scope.innings || ['boundaries', 'singles', 'doubles', 'threes', 'free_hits', 'catches'].includes(plain))) return counted(plain);
  if (scope.innings && !SUPERLATIVE.test(q) && !/\b(?:rate|need(?:s|ed)?|required?|chahiye|target|ball|last|balls|not|and|aur|to)\b/.test(rest)) {
    if (runsOfOne) return runsOfOne;
    if (!player && !subject && /\bruns?\b/.test(rest) && !WHO.test(rest) && !conceded) return meaning(scope.innings === 'all' && !team && !THEY.test(rest) ? 'runs' : 'score');
  }
  if (plain && player && conceded && (plain === 'fours' || plain === 'sixes')) return counted(plain);
  if (plain && team && taken && plain !== 'dot_balls') return counted(plain);

  if (!player && /econom|expensive bowler|\bbowler (?:is |was |has been )?(?:the )?(?:most|least) expensive\b/.test(q)) {
    const isBest = /\bbest\b|lowest|most economical|sabse kam/.test(q) || !/worst|highest|expensive/.test(q);
    // "The least expensive bowler" is the most economical one.
    return meaning(isBest !== /\bleast\b/.test(q) ? 'best_economy' : 'worst_economy');
  }
  if (/\b(worst|lowest|least|fewest|slowest|smallest)\b|sabse kam/.test(q)) return refuse;
  if (!player && /strike.?rate/.test(q)) return meaning('strike_rate');

  const kinds = ([['wide', /\bwides?\b/], ['noball', /\bno[ -]?balls?\b/], ['legbye', /\bleg[ -]?byes?\b/], ['bye', /(?<!leg[ -]?)\bbyes?\b/]] as const)
    .filter(([, word]) => word.test(q)).map(([kind]) => kind);
  const isDots = !player && /\bdot balls?\b|\bdots\b/.test(q);
  if (kinds.length || isDots) {
    if (kinds.length && /\bdot/.test(q)) return refuse; // two things to count
    if (WHO.test(q)) return refuse; // "who bowled the most wides" is not a total
    if (isDots) return meaning('dot_balls');
    if (player && (kinds[0] === 'bye' || kinds[0] === 'legbye')) return refuse;
    return meaning(kinds.length === 1 ? kinds[0]! : 'extras', { player });
  }
  return null;
}

// Every word the keywords below can understand. A question with any other word is refused, because
// it may be asking about something else: "Virat Kohli's score" is not the score.
const KNOWN_WORDS = new Set(`
  a an and any are as at be been being by can did do does for from get gets got had has have he her his how i in is it its
  me much many my of on or our please pls bro so tell that the their them there they this those to us was we were
  completed complete full final whole entire poore pure halfway stage powerplay middle death slog power play ongoing present opening previous past overs bowler's
  wide wides noball noballs leg bye byes legbye legbyes boundaries rate strike best compare leads lead leading
  fell fall when both two dono conceded concede concedes gave given off against from
  worst lowest least fewest slowest smallest maximum during between no after end bane give gives been done
  lose loses losing leak leaked aaye aaya aayi diye diya
  pichle pichli aakhri pehle pehli dusri doosri shuru baad ke se karo kiska accha iss bache mein
  explain describe go went what when which who whom whose will with yet now right currently current today so far s st nd rd th
  score scored scores scoring run runs rate total ball balls over overs last previous latest recent happened
  wicket wickets fallen fall fell gone out lost taken take took batting bowling bowled bowl bowls batter batters
  batsman batsmen bowler bowlers crease strike striker partnership together added
  top highest most best biggest leading scorer scorers expensive economy economical figures stats doing
  single singles doubles twos free legal delivery deliveries catches catch caught opened opener openers opening
  four fours six sixes boundary boundaries hit hits extra extras dot dots
  target need needs needed chase chasing require required left remain remaining
  win won winning winner result match innings team teams first second both compare two
  made make makes came come gave given conceded faced face number player
  kya hai hain tha thi the kitne kitna kitni kisne kaun kon sabse zyada liye liya banaye banaya lage laga
  gire gira chahiye abhi batao bata chhakke chakke chhakka chauke chauka hua hue ab tak ka ki ke mein me se aur
`.trim().split(/\s+/));
// Words only the whole-question templates use. Kept apart, because the keywords cannot read them.
const TEMPLATE_WORDS = new Set(`
  live match required conceded needed most boundaries expensive costliest dismissed caught partnership stand fifty century hundred
  projected expected probability chance chances average summary squad squads lineup duck ducks maiden maidens batted fielding
  openers opened faced fastest quickest scoring economy wickets hand yet bat next list show tell about how dismissed kisne kaise pakde
`.trim().split(/\s+/));
const NAME_WORDS = new Set([...PLAYERS, ...TEAMS.map((t) => t.name)].flatMap((n) => n.toLowerCase().split(' ')));
const allKnown = (text: string) => text.split(/[^\p{L}]+/u).every((word) => !word || KNOWN_WORDS.has(word) || NAME_WORDS.has(word) || NUMBER_WORDS.includes(word));

// Words the keywords cannot read, but which are not part of anyone's name.
const BESIDE_A_NAME = new Set(`
  about show give me us know think say says said see like good bad great well badly really very also just only still even again ever
  play plays played perform performs performed performance numbers number details info stat record form contribution
  bat ball batted fielded catch catches caught dismiss dismissed remove removed face facing hitting sent beat beaten
  look looks looking seem seems mr mister captain brother bro guy player poor our dear hello hey hi ok okay actually
  should would could might must may let lets why because if or not no yes good better any anything something
  bhai yaar yar ji sir ne ko ka ki ke kaisa kaisi kaise khel khela kheli khele raha rahi rahe rha aaj bhi toh to wala na nahi
  live cricket overall whole entire full final
  mera apna hamara haal bolo dikhao aur kab kahan kyun out kar kiya kiye maare mara maara
`.trim().split(/\s+/));

// "Arjun Tendulkar" is a full name. "Rane pachas" is not: a surname has already ended the name.
const FIRST_NAMES = new Set(PLAYERS.map((p) => p.toLowerCase().split(' ')[0]!));

/**
 * True when the question gives somebody else's full name. "Shafali Varma" and "Arjun Tendulkar" are not our
 * Varma and Arjun, and "Suresh Raina" is not our Rane. The AI names our player for these, and a wrong player's figures are worse than none.
 */
export function namesStranger(question: string): boolean {
  const words = question.toLowerCase().replace(QUANTITY_MORE, ' ').split(/\s+/).map((w) => w.replace(/['’]s?\b.*$|[^\p{L}'’]+$/gu, ''));
  const isOurs = (word = '') => PARTS.has(word);
  const isOther = (word = '') => /^\p{L}{3,}$/u.test(word) && !/(ing|ly)$/.test(word)
    && !isOurs(word) && !KNOWN_WORDS.has(word) && !NAME_WORDS.has(word) && !NUMBER_WORDS.includes(word) && !BESIDE_A_NAME.has(word);
  return words.some((word, i) => isOther(word) && (isOther(words[i + 1])
    || (isOurs(words[i + 1]) && !isOurs(words[i + 2])) || (FIRST_NAMES.has(words[i - 1] ?? '') && !isOurs(words[i - 2]))));
}

/** Works without the AI, for when it is slow, busy or switched off. Order matters: specific first. */
export function guessMeaning(asked: string): Meaning {
  const question = spelled(asked);
  const innings = /\b(first|1st|pehli) innings\b/i.test(question) ? 1 : /\b(second|2nd|dusri) innings\b/i.test(question) ? 2 : undefined;
  const read = byKeywords(question);
  return { ...read, innings, scope: read.scope ?? readScope(question).scope };
}

function byKeywords(question: string): Meaning {
  const certain = readByCode(question);
  if (certain) return certain;
  const q = normalise(question);
  // Two players, or two things, and no template for it: any answer would be about only one of them, or neither.
  if (!allKnown(q) || namesIn(question).names.length > 1 || /\S\s*(?:,|&|\b(?:and|aur)\b)\s*\S/.test(q)) return { intent: 'unknown', player: null, over: null };
  const player = findPlayer(question);
  const team = findTeam(question);
  const rules: [RegExp, Meaning['intent']][] = [
    [/\b(will|predict|should|who('s| is) going to|chance|weather|toss|ticket|stadium|umpire|captain|fast|speed|pace|km|kmph|kph)\b/, 'unknown'],
    [/top.?scorer|most runs|highest scor|leading scorer|best bat|(sabse )?zyada run/, 'top_scorer'],
    [/best bowler|most wickets|top bowler|leading wicket|zyada wicket|wickets? kisne/, 'best_bowler'],
    [/(biggest|best|most expensive|highest).{0,12}\bover\b|\bover\b.{0,12}(biggest|most expensive)/, 'biggest_over'],
    [/partnership|together/, 'partnership'],
    [/last wicket|who (got|is|was) out/, 'wickets'],
    [/\b(sixes|six|chh?akk?[ae])\b/, 'sixes'],
    [/\bboundar/, 'boundaries'],
    [/\b(fours|four|chauk[ae])\b/, 'fours'],
    [/last ball|previous ball|latest ball/, 'last_ball'],
    [/\b(target|need(s|ed)?|chas\w+|required|chahiye)\b/, 'chase'],
    [/run.?rate/, 'run_rate'],
    [/\bovers? (have |has |were |are )?(been )?(bowled|gone|done|hue|hua)\b/, 'score'], // the score says how many overs
    [/overs? (are |is )?(left|remain)|remaining overs|how many overs/, 'overs_left'],
    [/\bextras?\b|\bwides?\b|no.?balls?/, 'extras'],
    [/who won|winner|winning|result/, 'result'],
    [/(who|which).{0,20}(batting|bowling|crease|strike)|current (batter|bowler)/, 'at_the_crease'],
  ];
  const intent = rules.find(([pattern]) => pattern.test(q))?.[1];
  // "Most", "highest" and "left" ask for more than a loose rule can tell, unless the rule is about just that.
  if (SUPERLATIVE.test(q) && intent && !['top_scorer', 'best_bowler', 'biggest_over'].includes(intent)) return { intent: 'unknown', player: null, over: null };
  if (/\bconceded?\b|\bgave\b|\bgiven\b|\bover\b/.test(q) && intent === 'top_scorer') return { intent: 'unknown', player: null, over: null };
  if (/\b(?:left|remaining)\b/.test(q) && intent !== 'overs_left' && intent !== 'chase') return { intent: 'unknown', player: null, over: null };
  if (player && /^\s*(?:who|how)\b(?! many).*\b(?:out|wicket)\b/.test(q)) return { intent: 'how_out', player, over: null };
  if (intent === 'unknown') return { intent, player: null, over: null };
  // "Who has scored the most off Shaikh" is not about Shaikh's own figures.
  if (player && WHO.test(q) && (SUPERLATIVE.test(q) || /\b(?:off|against|to)\b/.test(q))) return { intent: 'unknown', player: null, over: null };
  if (player) return { intent: intent === 'fours' || intent === 'sixes' ? intent : 'player', player, over: null };
  if (intent) return { intent, player: null, over: null, team };
  if (/wickets?/.test(q)) return { intent: 'wickets', player: null, over: null, team };
  if (/\bscore\b|how many runs|total/.test(q)) return { intent: 'score', player: null, over: null, team };
  return { intent: 'unknown', player: null, over: null };
}
