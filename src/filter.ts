// The instant layer of moderation: no network, no budget, the same answer every time. The AI judges
// what gets past it (see chat.ts). Pure functions, so every rule has a test.
import { TEAMS } from './teams.js';

/** Why a message cannot be posted, or null if these rules see nothing wrong with it. */
export type Refusal = 'abusive' | 'self-harm' | 'contact';

/** Matched as whole words, after disguises have been undone. */
const ABUSE = [
  // English profanity, including common respellings
  'f+u+c*k+\\w*', 'f+v+c*k+\\w*', 'phu+c*k\\w*', 'f+c+k+\\w*', 'f ck', 'mother ?f\\w*', 'mofo', 'wtf', 'stfu', 'gtfo',
  's+h+i+t+(?:y|s|ting|head|face)?', 'bull ?shit', 'b+i+t+c+h+\\w*', 'bastards?', 'a+ss+', 'a+ss+holes?', 'dumb ?ass\\w*', 'jack ?ass\\w*', 'dickheads?', 'pricks?', 'twat', 'wanker', 'cunts?',
  // Insults and threats aimed at a person
  'idiots?', 'idiotic', 'idioo+t', 'morons?', 'imbeciles?', 'dumbo', '(?:you|u|tu) losers?', '(?:you|u) suck', 'suck my', 'screw (?:you|u)', 'piss(?:ed)? off',
  'stupid (?:fool|idiot|fan|fans|umpire|people|captain|guy|man)', '(?:you|u) (?:are |r )?(?:so )?(?:stupid|ugly)',
  '(?:you|u) (?:are |r )?(?:a )?(?:pigs?|dogs?|donkey)', 'people are (?:pigs|dogs|animals)',
  'kys', 'kill (?:yourself|urself|your self)', 'go die', 'hang yourself', 'drink (?:poison|bleach)', '(?:i )?hope (?:you|u) die', 'son of a (?:bitch|b)',
  // Hate and slurs
  'fagg?ots?', 'retards?', 'retarded', 'nigg?(?:er|a)s?', 'chinki', 'paki', 'nazis?', 'hitler', 'terrorists?', 'jihadi', 'monkeys?', 'hijr?[da]a?', 'rape\\w*',
  // Sexual
  'whores?', 'sluts?', 'porn\\w*', 'nudes?', 'sex (?:chat|video)', 'penis', 'vagina', 'boobs?', 'xxx',
  // Hindi and Hinglish
  'mada?e?r ?ch?o[dt]\\w*', 'madar\\w*ch\\w*', 'b(?:h?ai|h?[ea]h?[ea]?|h)n ?ch?o+[dt]\\w*', 'maa ?ch?od\\w*', 'maa ki ch(?:u|oo)t', 'beti ?ch?od\\w*', 'bhosd\\w*', 'bhosad\\w*',
  'ch+u+t+i+y*a\\w*', 'ch+u+t+i+y+\\w*', 'ch?utiy\\w*', 'chutya\\w*', 'chu tiya\\w*', 'chodu', 'chodna', 'chudai', 'gaa?nd(?:u|oo)?', 'randi', 'randwa\\w*',
  'harami\\w*', 'haraam\\w*', 'haramkhor', 'kamin[aei]\\w*', 'lund', 'lau[dr]a', 'lavda', 'lawda', 'lawd[ae]', 'laude', 'lodu', 'lode',
  'bsdk', 'bkl', 'mkc', 'bc', 'mc', 'kutt[aei](?:ya)?', 'kutiya', 'suar', 'jhant\\w*', 'tatti',
  // Telugu and Tamil, written in English letters
  'lanja\\w*', 'modda', 'dengey\\w*', 'thevidiya\\w*', 'punda',
  // Threats and insults in phrases, because "chhakke maarunga" is only about sixes.
  '(?:i|we) (?:will |ll |am going to |m going to |gonna |m gonna )(?:kill|find|hurt) (?:you|u)(?! an? )',
  '(?:tujhe|tumhe|tereko) (?:jaan se )?maar ?(?:u|d|dal)\\w*', 'jaan se maar\\w*',
  '(?:you are|you re|ur|u r) (?:a |such a )?(?:worthless|pathetic|useless)(?! (?:at|with|review|shot))',
  '(?:tu|tum|tum log) (?:\\w+ ){0,3}(?:bewaku?o*f|gadh[ae]) (?:ho|hai)',
  '(?:hates|nobody likes|no one likes) (?:you|u)', '(?:nikamm?[ae]|ghatiya) (?:insaan|aadmi|admi|ladka|ladki)',
];

/** Indian scripts have no \b in regular expressions, so these are matched between non-letters. */
const ABUSE_IN_INDIAN_SCRIPTS = [
  'भोसड़ी', 'भोसड़ीके', 'भोसडी', 'भोसडीके', 'मादरचोद', 'बहनचोद', 'भेनचोद', 'चूतिया', 'चूतिये', 'चुतिया', 'गांडू', 'गाँडू', 'रंडी', 'कुत्ता', 'कुत्ते', 'कुतिया',
  'हरामी', 'हरामखोर', 'लौड़ा', 'लौड़े', 'लंड', 'कमीना', 'कमीने', 'भड़वा', 'भड़वे', 'లంజ', 'దెంగు', 'పూకు', 'தேவடியா', 'ஓத்தா', 'புண்டை',
];

const SELF_HARM = [
  'kill(?:ing)? myself', 'end my (?:own )?life', '(?:want|wanna) (?:to )?die', 'want to end it all', 'cut(?:ting)? myself',
  '(?:commit(?:ting)?|thinking (?:of|about)) suicide', '(?:i am|i m|im|feel|feeling) (?:very |so )?suicidal', // "a suicidal run" is cricket
  'marna chah?t\\w+', 'mar jana chah?t\\w+', 'khudkushi', 'aatmahatya', 'jeene ka mann? nahi',
];
const SELF_HARM_IN_INDIAN_SCRIPTS = ['आत्महत्या', 'खुदकुशी', 'मरना चाहता', 'मरना चाहती'];

const wholeWords = (list: string[]) => new RegExp(`\\b(?:${list.join('|')})\\b`);
const between = (list: string[]) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${list.map((w) => w.normalize('NFKD')).join('|')})(?![\\p{L}\\p{M}])`, 'u');
const abuse = wholeWords(ABUSE);
const abuseIndian = between(ABUSE_IN_INDIAN_SCRIPTS);
const selfHarm = wholeWords(SELF_HARM);
const selfHarmIndian = between(SELF_HARM_IN_INDIAN_SCRIPTS);

// Letters from other alphabets that look the same, then digits and signs used in place of letters.
const TWINS: Record<string, string> = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ѕ: 's', ο: 'o', α: 'a', υ: 'u', ι: 'i' };
const LOOKALIKES: Record<string, string> = { '@': 'a', '4': 'a', '3': 'e', '1': 'i', '!': 'i', '0': 'o', $: 's', '5': 's', '7': 't' };
/** What a star may be hiding, as in "f**k". */
const MASKABLE = ['fuck', 'fucks', 'fucker', 'fucking', 'shit', 'shitty', 'bitch', 'cunt', 'bastard', 'asshole', 'slut', 'whore', 'chutiya', 'madarchod', 'gandu'];

/** The different ways the same message can be read. */
function readings(text: string): string[] {
  // NFKD turns full-width letters into plain ones. Then drop accents and invisible characters.
  const plain = text.normalize('NFKD').replace(/[\u0300-\u036f\p{Cf}]/gu, '').toLowerCase()
    .replace(/[аеорсхуіѕοαυι]/g, (c) => TWINS[c]!);
  // Only in words that have a letter, so a score such as 455 stays a number.
  const letters = plain.replace(/\S+/g, (word) => (/\p{L}/u.test(word) ? word.replace(/[@431!0$57]/g, (c) => LOOKALIKES[c]!) : word));
  // Join runs of single letters, so "f u c k" is read as one word but "a big hit" is left alone.
  const joined = letters.replace(/\b[a-z](?:[\s._*-]+[a-z]\b)+/g, (run) => run.replace(/[^a-z]/g, ''));
  const unmasked = letters.replace(/[a-z]+\*[a-z*]*/g, (word) => {
    const shape = new RegExp(`^${word.replaceAll('*', '.')}$`);
    return MASKABLE.find((m) => shape.test(m)) ?? word;
  });
  // Stretched letters, as in "asssss", cut back to two and to one.
  const squeezed = [letters.replace(/(\p{L})\1{2,}/gu, '$1$1'), letters.replace(/(\p{L})\1{2,}/gu, '$1')];
  return [plain, letters, joined, unmasked, ...squeezed].map((t) => t.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim());
}

// A phone number is written in one of a few shapes. A list of scores such as "1 4 6 0 1" is none of them.
const LINK_OR_CONTACT = /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|xyz|ly|io)\b|\S+@\S+\.\S+|(?<!\d)(?:\d{10,}|\d{5}[\s.-]\d{5}|\d{3}[\s.-]\d{3}[\s.-]\d{4})(?!\d)/i;
const RUDE_EMOJI = /[\u{1F595}\u{1F346}\u{1F351}]/u;

// These are also real initials and surnames ("B C Roy", "Erik Lund", "Randi Kaur").
const ALSO_IN_NAMES = /\b(?:bc|mc|lund|randi)\b/g;
// A sign-up name may hold them beside another name, but not alone, and not as "tera ..." aimed at someone.
function asName(reading: string): string {
  const rest = reading.replace(ALSO_IN_NAMES, '');
  return /\p{L}{3}/u.test(rest) && !/\b(?:tera|teri|tere|mera|meri)\b/.test(rest) ? rest : reading;
}

export function screen(text: string, kind: 'chat' | 'name' = 'chat'): Refusal | null {
  const all = kind === 'name' ? readings(text).map(asName) : readings(text);
  if (all.some((t) => selfHarm.test(t) || selfHarmIndian.test(t))) return 'self-harm';
  if (RUDE_EMOJI.test(text) || all.some((t) => abuse.test(t) || abuseIndian.test(t))) return 'abusive';
  return LINK_OR_CONTACT.test(text) ? 'contact' : null;
}

export const hasBlockedWord = (text: string) => screen(text) === 'abusive';

// When the AI cannot answer, only messages made of these words are posted. No abuse can be built
// from them, so the chat stays safe and stays open.
const CHEER_WORDS = new Set([
  ...`a an the go come on what shot six sixer four wicket out not great good nice well bowled played catch run runs over overs ball match game team
  win won winning today now this that is are was will we i you it he they to of for in by at and or so very too just
  hi hello hey everyone all guys lets let s yes wow amazing super brilliant superb awesome fantastic love best big huge boundary century fifty
  batting bowling fielding chase target score last next first final again please thanks thank congrats congratulations hope can do
  test testing message check phone laptop finished hai kya bhai mast zabardast shandar chalo jeet jeetega jeetenge aaja wah waah maza aa gaya
  accha acha bahut yaar dekho chauka chakka monsoons hawks mumbai hyderabad mum hyd शानदार वाह बहुत अच्छा
  need needs needed balls left off from more required rate wickets sixes fours dot single`.split(/\s+/),
  ...TEAMS.flatMap((team) => team.players).flatMap((name) => name.toLowerCase().split(' ')),
].map((word) => word.normalize('NFKD')));

// Grumbling about play, allowed only when nobody is addressed, so it cannot be turned on a person.
const GRUMBLE_WORDS = new Set('terrible bad poor slow tight wake up lads boys'.split(' '));
const ADDRESSED = new Set(['you', 'he', 'she', 'they', 'them']);

export function isSimpleCheer(text: string): boolean {
  if (screen(text) !== null) return false;
  const words = readings(text)[0]!.split(' ').filter(Boolean);
  const aimed = words.some((word) => ADDRESSED.has(word));
  return words.every((word) => /^\d+$/.test(word) || CHEER_WORDS.has(word) || (!aimed && GRUMBLE_WORDS.has(word)));
}
