// Which part of the match a question is about. Code reads this, never the AI, so an answer
// cannot quietly ignore "in over 5" or "this innings". What cannot be read is refused.

// `soFar`: "in the powerplay" can be answered before it is over, but "after 6 overs" cannot.
export type Overs = { over: number | 'current' } | { first: number; soFar?: true } | { last: number } | { from: number; to: number } | { lastBalls: number } | { nthLast: number };

export interface Scope {
  overs?: Overs;
  innings?: 1 | 2 | 'current' | 'previous' | 'all';
  currentBowler?: boolean;
  unreadable?: boolean; // it names a part of the match that cannot be worked out
}

const HINDI: Record<string, string> = {
  'स्कोर': 'score', 'रन': 'run', 'विकेट': 'wicket', 'गिरे': 'gire', 'गिरा': 'gira', 'ओवर': 'over', 'ओवरों': 'over',
  'पिछले': 'pichle', 'पिछला': 'pichle', 'आखिरी': 'aakhri', 'आख़िरी': 'aakhri', 'पहले': 'pehle', 'में': 'mein',
  'कितने': 'kitne', 'कितना': 'kitna', 'कितनी': 'kitni', 'क्या': 'kya', 'है': 'hai', 'हैं': 'hain', 'था': 'tha', 'थे': 'the',
  'हुआ': 'hua', 'हुए': 'hue', 'किसने': 'kisne', 'कौन': 'kaun', 'सबसे': 'sabse', 'ज्यादा': 'zyada', 'ज़्यादा': 'zyada',
  'छक्के': 'chhakke', 'छक्का': 'chhakka', 'चौके': 'chauke', 'चौका': 'chauka', 'लगे': 'lage', 'लगा': 'laga',
  'बने': 'bane', 'बनाए': 'banaye', 'बनाये': 'banaye', 'पहली': 'pehli', 'दूसरी': 'dusri', 'पारी': 'innings', 'इस': 'iss',
  'के': 'ke', 'की': 'ki', 'का': 'ka', 'ने': 'ne', 'बाद': 'baad', 'लिए': 'liye', 'लिये': 'liye', 'चाहिए': 'chahiye',
  'गेंदबाज': 'bowler', 'गेंदबाज़': 'bowler', 'गेंद': 'ball', 'और': 'aur', 'अभी': 'abhi', 'अब': 'ab', 'तक': 'tak',
  'वाइड': 'wide', 'डॉट': 'dot', 'बताओ': 'batao', 'मैच': 'match', 'जीता': 'jeeta', 'पिछली': 'pichle',
  'मारे': 'mare', 'मारा': 'mara', 'आउट': 'out', 'टीम': 'team', 'टारगेट': 'target', 'लक्ष्य': 'target', 'कैच': 'catch', 'हुई': 'hui',
  'बाकी': 'baki', 'बचे': 'bache', 'बची': 'bachi', 'पहला': 'first', 'दूसरा': 'second', 'तीसरा': 'third', 'कब': 'kab', 'कैसे': 'kaise', 'किस': 'kis', 'कम': 'kam', 'दिए': 'diye', 'दिये': 'diye',
  'दूसरे': 'second', 'तीसरे': 'third', 'चौथे': 'fourth', 'चौथा': 'fourth', 'पांचवें': 'fifth', 'पाँचवें': 'fifth', 'पांचवा': 'fifth', 'छठे': 'sixth', 'सातवें': 'seventh', 'आठवें': 'eighth', 'नौवें': 'ninth', 'दसवें': 'tenth',
  'जीतने': 'jeetne', 'गया': 'gaya', 'गए': 'gaye', 'गिर': 'gir', 'लिया': 'liya', 'बना': 'bana', 'किसका': 'kiska', 'सध्या': 'abhi',
  'को': 'ko', 'सी': 'si', 'अच्छा': 'accha', 'अच्छी': 'accha', 'पावरप्ले': 'powerplay', 'पर': 'par', 'रेट': 'rate', 'जीत': 'jeet', 'बल्लेबाज': 'batsman', 'बल्लेबाज़': 'batsman', 'गेंदबाजों': 'bowlers', 'फिफ्टी': 'fifty',
  'मुंबई': 'mumbai', 'हैदराबाद': 'hyderabad', 'मानसून': 'monsoons', 'मॉनसून': 'monsoons', 'हॉक्स': 'hawks', 'सा': 'sa', 'चल': 'chal', 'रही': 'rahi', 'गेंदें': 'balls', 'पचास': 'fifty', 'अर्धशतक': 'fifty', 'शतक': 'century', 'साझेदारी': 'partnership',
  'बल्लेबाजी': 'batting', 'बल्लेबाज़ी': 'batting', 'गेंदबाजी': 'bowling', 'गेंदबाज़ी': 'bowling', 'कर': 'kar', 'रहा': 'raha', 'रहे': 'rahe',
  // The players' surnames, and the few Marathi words the everyday questions use.
  'कुलकर्णी': 'kulkarni', 'सावंत': 'sawant', 'राणे': 'rane', 'मर्चेंट': 'merchant', 'पेडणेकर': 'pednekar', 'गोखले': 'gokhale', 'शेख': 'shaikh', 'तांबे': 'tambe',
  'जाधव': 'jadhav', 'मोरे': 'more', 'भोसले': 'bhosle', 'रेड्डी': 'reddy', 'तेजा': 'teja', 'बेग': 'baig', 'राव': 'rao', 'वर्मा': 'varma', 'गौड': 'goud',
  'पाशा': 'pasha', 'किरण': 'kiran', 'नायडू': 'naidu', 'शंकर': 'shankar', 'यादव': 'yadav',
  'स्कोअर': 'score', 'काय': 'kya', 'आहे': 'hai', 'किती': 'kitne', 'धावा': 'runs', 'झाले': 'hue', 'झाल्या': 'hue', 'कोण': 'kaun', 'षटके': 'overs',
};

// The few Telugu words the everyday questions use, written as the Hinglish that means the same.
const TELUGU: Record<string, string> = {
  'రేట్': 'rate', 'చివరి': 'last', 'ఎవరిది': 'kiska', 'ముంబై': 'mumbai', 'హైదరాబాద్': 'hyderabad', 'స్కోరు': 'score', 'స్కోర్': 'score', 'ఎంత': 'kitna', 'ఎన్ని': 'kitne', 'ఎవరు': 'kaun', 'పరుగులు': 'runs', 'రన్స్': 'runs', 'రన్': 'run',
  'వికెట్లు': 'wickets', 'వికెట్': 'wicket', 'పడ్డాయి': 'gire', 'సిక్సర్లు': 'sixes', 'సిక్స్': 'six', 'ఫోర్లు': 'fours', 'ఫోర్': 'four',
  'కొట్టారు': 'mare', 'ఎక్కువ': 'sabse zyada', 'చేశారు': 'banaye', 'ఓవర్లు': 'overs', 'ఓవర్': 'over', 'అయ్యాయి': 'hue', 'టార్గెట్': 'target', 'లక్ష్యం': 'target',
  'బ్యాటింగ్': 'batting', 'బౌలింగ్': 'bowling', 'చేస్తున్నారు': 'kar rahe', 'మిగిలి': 'left', 'ఉన్నాయి': 'hai', 'బంతులు': 'balls', 'కావాలి': 'chahiye', 'మ్యాచ్': 'match', 'ఇప్పుడు': 'abhi',
};
// "What is the score", "how many wickets" and "who is batting" in Tamil, Kannada, Malayalam, Bengali, Gujarati and Punjabi.
const OTHER_SCRIPTS: Record<string, string> = {
  'பந்து': 'ball', 'வீசுகிறார்': 'dal raha hai', 'மும்பை': 'mumbai', 'ஸ்கோர்': 'score', 'என்ன': 'kya', 'எவ்வளவு': 'kitna', 'எத்தனை': 'kitne', 'யார்': 'kaun', 'ரன்': 'run', 'ரன்கள்': 'runs', 'விக்கெட்': 'wicket', 'ஓவர்': 'over', 'விழுந்தது': 'gire',
  'அதிக': 'sabse zyada', 'எடுத்தார்கள்': 'banaye', 'எடுத்தது': 'banaye', 'பேட்டிங்': 'batting', 'செய்கிறார்': 'kar raha', 'செய்கிறார்கள்': 'kar rahe',
  'ಸ್ಕೋರ್': 'score', 'ಏನು': 'kya', 'ಎಷ್ಟು': 'kitna', 'ಯಾರು': 'kaun', 'ರನ್': 'run', 'ವಿಕೆಟ್': 'wicket', 'ಓವರ್': 'over', 'ಬ್ಯಾಟಿಂಗ್': 'batting', 'ಬೌಲಿಂಗ್': 'bowling', 'ಮಾಡುತ್ತಿದ್ದಾರೆ': 'kar rahe',
  'സ്കോർ': 'score', 'എന്താണ്': 'kya', 'എത്ര': 'kitna', 'ആര്': 'kaun', 'റൺസ്': 'runs', 'വിക്കറ്റ്': 'wicket', 'ഓവർ': 'over',
  'স্কোর': 'score', 'কি': 'kya', 'কী': 'kya', 'কত': 'kitna', 'কে': 'kaun', 'রান': 'run', 'উইকেট': 'wicket', 'ওভার': 'over', 'হয়েছে': 'hue', 'ব্যাটিং': 'batting', 'বোলিং': 'bowling', 'করছে': 'kar raha', 'করছেন': 'kar rahe',
  'સ્કોર': 'score', 'શું': 'kya', 'છે': 'hai', 'કેટલો': 'kitna', 'કેટલા': 'kitne', 'કોણ': 'kaun', 'રન': 'run', 'વિકેટ': 'wicket', 'ઓવર': 'over',
  'ਸਕੋਰ': 'score', 'ਕੀ': 'kya', 'ਹੈ': 'hai', 'ਕਿੰਨਾ': 'kitna', 'ਕਿੰਨੇ': 'kitne', 'ਕੌਣ': 'kaun', 'ਰਨ': 'run', 'ਵਿਕਟ': 'wicket', 'ਓਵਰ': 'over',
};
// "score" and "wicket" with two letters swapped or one missing, as a quick thumb types them.
const TYPOS: [RegExp, string][] = [[/\b(?:scroe|socre|scoer|scor|skore|scoree)\b/g, 'score'], [/\b(?:wikcet|wiket|wicke|wickt|wicet)(s?)\b/g, 'wicket$1'], [/\b(what|who|how)s\b/g, '$1 is'],
  [/\b(?:waht|wht|wat|whta)\b/g, 'what'], [/\bhoo\b/g, 'who'], [/\breqd\b/g, 'required'], [/\b(?:hw|hwo)\b/g, 'how'], [/\b(?:tpo|otp)\b/g, 'top'], [/\bgt\b/g, 'get'], [/\brite\b/g, 'right'], [/%/g, ' percent '], [/\b(?:mny|mnay|mani|manny|meny)\b/g, 'many'], [/\b(?:teh|d|da)\b(?= \p{L}{4})/gu, 'the'], [/\b(\d+)(overs?|balls?|runs?)\b/g, '$1 $2']];

// What fans say, in the plain words the rules know: "the most maximums" are sixes, and "back in the hut" is out.
const IDIOMS: [RegExp, string][] = [
  [/\bmaximums\b/g, 'sixes'], [/\b(?:clear(?:ed|ing)?|gone over) the ropes the most\b/g, 'hit the most sixes'], [/\bclear(?:ed)? the ropes\b/g, 'hit a six'],
  [/\b(?:gone )?back (?:to|in) the (?:hut|pavilion|dugout|dressing room)\b/g, 'got out'], [/\bwalk(?:ed)? back\b/g, 'get out'], [/\bsent ([\p{L} ]+?) (?:packing|back)\b/gu, 'got $1 out'],
  [/\bout (?:there )?in the middle\b|\bin the middle\b(?! (?:overs?|of)\b)/g, 'at the crease'], [/\bgot the ball(?: in hand)?\b/g, 'bowling'], [/\b(?:tonked|smashed|smacked) for\b/g, 'hit for'],
  [/\b(?:been )?taken to the cleaners\b/g, 'conceded the most runs'], [/\b(?:miserly|stingy|frugal)\b/g, 'economical'], [/\bstingiest\b/g, 'most economical'], [/\bfreebies\b/g, 'extras'],
  [/\bscoreline\b|\bstate of (?:the )?(?:play|match|game)\b/g, 'score'], [/\b(?:got out|out|fell) cheaply\b/g, 'out for single figures'], [/\bgot out just now\b/g, 'got out last'], [/\b(?:bring|brought) up\b/g, 'reach'], [/\bnudging\b/g, 'close to'], [/\bwhich (?:guy|bloke|man|one)\b/g, 'who'],
  [/\bout there\b(?= ?(?:now|right now)?[\s?.!]*$)/g, 'at the crease'], [/\bbowling (?:performance|display|effort|spell)\b/g, 'bowling figures'], [/\bbest (?:batting (?:performance|display|effort)|knock|innings)\b/g, 'top score'],
  [/\bworst (?:bowler|(?:bowling )?figures)\b|\bsabse (?:kharab|bekaa?r|ghatiya) bowler\b/g, 'most expensive bowler'], [/\b(the|their) total(?= (?:at|after|by|when)\b)/g, '$1 score'], [/\btotal (sixes|fours|wickets|extras|wides|boundaries)\b/g, '$1'],
  [/\bkis bowler k[oi] (?:sabse (?:zyada|jyada|jada) )?(?:pit(?:ay|aa?)i|dhulai|dhunai)(?: hui| hua| ki)?\b/g, 'who conceded the most runs'], [/\bkaun s([aei])\b/g, 'kauns$1'],
  [/\bme(?:h|he)n?ga\b/g, 'expensive'], [/\bsabse expensive\b/g, 'most expensive'], [/\bsabse sasta\b/g, 'cheapest'], [/\bsabse bada\b/g, 'biggest'], [/\bslowest strike rate\b/g, 'lowest strike rate'], [/\baaj\b/g, 'today'],
];

// Words said around a question that are no part of it, at the start and at the end.
const HELLO = `(?:hey|hi|hello|ok|okay|so|and|bro|bhai|yaar|yar|dude|sir|guys|please|pls|plz|just|also|actually|abhi|batao|bhai batao|(?:can|could|will|would) (?:you|u) (?:please )?(?:tell|show|give) me|(?:do|did) you know|i (?:want|wanna|would like) to know|(?:please )?tell me(?! about\\b)|let me know|(?:i )?(?:have |ve )?(?:just )?(?:joined|tuned in|got here)|gimme|give me(?= (?:the |a )?(?:\\w+ )?(?:score|update|state))|today(?: ka| ke| ki)?|(?:what|how) about)`;
const SMALL_TALK: [RegExp, string][] = [[new RegExp(`^[\\s,.!]*(?:${HELLO}\\b[\\s,.!:]*)+(?=[^\\s,.!?:])`), ''], [/(?:[\s,.!?]+(?:bro|bhai|yaar|yar|dude|sir|guys|please|pls|plz|thanks|thank you|today|right now|now|currently|at the moment|as of now|so far|till now)\b)+(?=[\s,.!?]*$)/, '']];

// "Teesre over mein" is in the third over. "Pehle 5 overs" are the first five, and stay as they are.
const HINGLISH_NTH: [RegExp, string][] = [
  [/\bpehl[aei](?= (?:over|wicket)\b)/g, 'first'], [/\b(?:dusr|doosr|dusar)[aei](?= (?:over|wicket)\b)/g, 'second'], [/\b(?:t[ei]+sr)[aei](?= (?:over|wicket)\b)/g, 'third'],
  [/\b(?:chauth|choth)[aei](?= (?:over|wicket)\b)/g, 'fourth'], [/\bpa+n?chv[aei]+n?(?= (?:over|wicket)\b)/g, 'fifth'],
];

/** Lower case, with Hindi written the way Hinglish writes it, so one set of patterns reads both. */
export function normalise(question: string): string {
  const say = (text: string, words: [RegExp, string][]) => words.reduce((all, [said, meant]) => all.replace(said, meant), text);
  const plain = say(question.toLowerCase(), TYPOS)
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/[\p{Script=Devanagari}]+/gu, (word) => HINDI[word.replace(/[।॥]/g, '')] ?? word.replace(/[।॥]/g, ''))
    .replace(/[\p{Script=Telugu}]+/gu, (word) => TELUGU[word] ?? word)
    .replace(/[\p{Script=Tamil}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}]+/gu, (word) => OTHER_SCRIPTS[word] ?? word)
    .replace(/\b(iss|is) (over|innings|bowler)\b(?= (mein|me|ke|ki|ka|ne)\b)/g, 'this $2')
    .replace(/\biss (over|innings|bowler)\b/g, 'this $1');
  return say(plain, [...HINGLISH_NTH, ...IDIOMS, ...OTHER_WORDS_FOR_IT, ...SMALL_TALK]);
}

const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
export const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
export const NUMBER_WORDS = [...NUMBERS, ...ORDINALS];
const N = `(\\d+(?:st|nd|rd|th|ve|we)?|${[...ORDINALS, ...NUMBERS].join('|')})`;
export const NTH = `(\\d+(?:st|nd|rd|th|ve|we)|${ORDINALS.join('|')})`;
export const toNumber = (word: string) => Number.parseInt(word, 10) || NUMBERS.indexOf(word) + 1 || ORDINALS.indexOf(word) + 1;

// How far back from the end something is: "second last", "last but one" and "penultimate" are the same place.
export const NTH_LAST = `${NTH}[\\s-]+(?:to[\\s-]+)?last`;
const OTHER_WORDS_FOR_IT: [RegExp, string][] = [
  [/\b(?:penultimate|next to last)\b/g, 'second last'], [/\blast but one\b/g, 'second last'], [/\blast but two\b/g, 'third last'], [/\blast over but one\b/g, 'second last over'],
  [/\b(first|second) power ?play\b/g, 'power play in the $1 innings'], [/\bover before (?:the )?(?:last|previous)(?: one| over)?\b/g, 'second last over'], [/\bball before (?:the )?(?:last|previous)(?: one| ball)?\b/g, 'second last ball'],
];

// Tried in this order: the longer phrases first, so "first 6 overs" is not read as "6 over".
const OVERS: [RegExp, (n: number[]) => Overs][] = [
  [new RegExp(`\\b(?:(?:off|from|in)\\s+)?(?:the\\s+)?${NTH_LAST}\\s+(?:(?:complete|completed|full)\\s+)?over\\b`), ([n]) => ({ nthLast: n! })],
  [new RegExp(`\\b(?:between\\s+)?overs?\\s+${N}\\s*(?:to|-|se)\\s*(?:over\\s+)?${N}\\b`), ([a, b]) => ({ from: a!, to: b! })],
  // "and" joins two ends only after "between": "over 1 and over 3" is not overs 1 to 3
  [new RegExp(`\\bbetween\\s+overs?\\s+${N}\\s+and\\s+(?:over\\s+)?${N}\\b`), ([a, b]) => ({ from: a!, to: b! })],
  [new RegExp(`\\b(?:(?:off|from|in)\\s+)?(?:the\\s+)?(?:last|previous|past|aakhri|pichl[ei])\\s+${N}\\s+(?:legal\\s+)?(?:balls?|deliveries|gend)\\b`), ([n]) => ({ lastBalls: n! })],
  [new RegExp(`\\b(?:last|previous|past|aakhri|pichle)\\s+(?:${N}\\s+)?(?:(?:complete|completed|full)\\s+)?overs?\\b`), ([n]) => ({ last: n ?? 1 })],
  [new RegExp(`\\b(?:first|opening|pehle|shuru ke)\\s+${N}\\s+overs?\\b`), ([n]) => ({ first: n!, soFar: true })],
  [new RegExp(`\\b(?:after|at the end of|by the end of)\\s+(?:the\\s+)?(?:${N}\\s+overs?|overs?\\s+${N})\\b`), ([n]) => ({ first: n! })],
  [new RegExp(`\\b(?:at|by)\\s+(?:the\\s+)?${N}\\s+overs?(?:\\s+(?:mark|stage))?\\b`), ([n]) => ({ first: n! })],
  [new RegExp(`\\b${N}\\s+overs?\\s+(?:ke\\s+)?baad\\b`), ([n]) => ({ first: n! })],
  [/\bsince (?:the )?power ?play(?: ended| finished)?\b/, () => ({ from: 7, to: 20 })],
  [/\bpower ?plays?\b/, () => ({ first: 6, soFar: true })],
  [/\b(?:at |by )?(?:the )?half ?way(?: (?:stage|mark|point|line))?\b/, () => ({ first: 10 })],
  [/\bmiddle overs\b/, () => ({ from: 7, to: 15 })],
  [/\b(?:death|slog) overs\b/, () => ({ from: 16, to: 20 })],
  [/\bfinal over\b/, () => ({ over: 20 })],
  [/\b(?:this|current|ongoing|present) over\b/, () => ({ over: 'current' })],
  // "Over 30 runs" is more than 30 runs.
  [new RegExp(`\\bover\\s+(?:number\\s+|no\\.?\\s+)?(\\d+|${NUMBERS.join('|')})\\b(?!\\s+(?:runs?|balls|deliveries|wickets|sixes|fours|boundaries|dots?|wides|extras)\\b)`), ([n]) => ({ over: n! })],
  [new RegExp(`\\b${NTH}\\s+over\\b`), ([n]) => ({ over: n! })],
];

// Ways of saying "over" that do not pick out a part of the match.
const NOT_A_PART = /\b(?:overs?\s+(?:are\s+|is\s+)?(?:left|remaining|bache)|remaining overs?|how many (?:more )?overs?|kitne overs?|(?:which|what|konsa|kaunsa) overs?|(?:in )?(?:an|one) over(?= (?:with|without|that))|overs (?:with|without|that|which|where|had|have|having)|(?:bowled|finished|completed) \d+ overs|over \d+(?= (?:runs?|balls|wickets|sixes|fours)\b)|(?:biggest|most expensive|best|highest|cheapest|tightest|most economical|lowest)(?: scoring)? over|(?:per|an|each|every) over|over was (?:the )?(?:biggest|most expensive))\b/g;

/** The scope, and the question with those words taken out, so that "after six overs" is not about sixes. */
export function readScope(question: string): { scope: Scope; rest: string } {
  let rest = normalise(question);
  const scope: Scope = {};
  const take = (pattern: RegExp) => {
    const found = pattern.exec(rest);
    if (found) rest = rest.replace(pattern, ' ');
    return found;
  };

  if (take(/\b(?:in (?:the )?)?(?:first|1st|pehli|pahli) innings\b/)) scope.innings = 1;
  if (take(/\b(?:in (?:the )?)?(?:second|2nd|dusri|doosri) innings\b/)) scope.innings = scope.innings ? 'all' : 2;
  if (take(/\b(?:this|current|ongoing|present) innings\b|\b(?:in|of) the innings\b/)) scope.innings = 'current';
  if (take(/\b(?:in (?:the )?)?(?:last|previous|pichl[aei]) innings\b/)) scope.innings = 'previous';
  if (take(/\b(?:both|the two|two|dono) innings\b|\b(?:in the|in this|whole|entire|poore|pure) (?:match|game)\b|\bmatch mein\b/)) scope.innings = 'all';
  if (take(/\b(?:current|this|present) bowler(?:'s)?\b/)) scope.currentBowler = true;

  for (const [pattern, overs] of OVERS) {
    const found = take(pattern);
    if (!found) continue;
    if (scope.overs) scope.unreadable = true; // two different parts at once
    scope.overs = overs(found.slice(1).filter(Boolean).map((w) => toNumber(w!)));
  }
  const leftover = rest.replace(NOT_A_PART, ' ');
  // An over, a run of balls, or another innings that nothing above could place.
  if (/\bovers?\b/.test(leftover) && (scope.overs || /\b(in|during|mein|of|from|middle|death|final|between)\b|\d/.test(leftover))) scope.unreadable = true;
  if (new RegExp(`\\b(?:last|previous|past|first|pichle|pehli)\\s+(?:${N}\\s+)balls?\\b|(?<!(?:who faced|what was|what happened o(?:n|ff)) (?:the )?)\\bfirst ball\\b|\\b\\d+\\.\\d\\b`).test(rest)) scope.unreadable = true;
  if (/\bnext innings\b/.test(rest)) scope.unreadable = true;
  return { scope, rest: rest.replace(/\s+/g, ' ').trim() };
}
