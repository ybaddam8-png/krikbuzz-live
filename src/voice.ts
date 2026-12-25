import type { BallEvent } from './scoring.js';

// Lines written for this app by reading them aloud. The AI says one again in its own words, and a fan reads one
// as it is when the AI has nothing. {B} batter, {W} bowler, {F} fielder, {P} place, {L} "a yorker", {hits} "drives", {Hit} "Driven".
// Each uses only what a ball stores: length, shot, place, fielder, runs and how the wicket fell.

type Kind = 'leave' | 'block' | 'stopped' | 'beaten' | 'one' | 'two' | 'three' | 'four' | 'six'
  | 'bowled' | 'lbw' | 'caught' | 'behind' | 'stumped' | 'runout' | 'wide' | 'bye' | 'legbye';

export const VOICE: Record<Kind, string[]> = {
  leave: [
    'No shot from {B}, and that is a sensible decision.',
    '{B} has a good look at it and lets it go.',
    'Not interested! {B} leaves that one well alone.',
    '{W} offers {L}, and {B} wants nothing to do with it.',
    'Bat up high from {B}, eyes on the ball, and he lets it pass.',
    '{B} knows exactly what to leave, and that was one of them.',
    'Patience from {B}. He lets it go by, and {W} walks back to his mark.',
    'Tempting, but no. {B} leaves it alone.',
    'Well left by {B}, who is in no hurry at all.',
    '{W} would have loved a shot at that. {B} just leaves it.',
  ],
  block: [
    'Solid as you like from {B}, blocked to {P}.',
    '{B} blocks it, {F} picks it up at {P}, and nobody is going anywhere.',
    'Good ball from {W}, and an even better answer from {B}.',
    '{W} asks the question, and {B} has the answer. No run.',
    'A nice straight bat from {B}, and {W} will have to keep waiting.',
    '{B} is not taking any chances with that one. Blocked to {P}.',
    'That one had to be played, and {B} was up to the job.',
    'Dead bat from {B}, and it rolls away gently to {F} at {P}.',
    'You will not get past {B} with that. Blocked, no run.',
    '{B} shows that one plenty of respect. No run.',
    'No fuss from {B}, just a calm block and on we go.',
    '{W} has {B} defending, and he will be happy with that.',
    'Watchful from {B}. It trickles to {P}, and {F} is there to tidy up.',
    'Nothing to hit from {W}, so {B} is happy just to block.',
  ],
  stopped: [
    'Oh, he hit that well, but {F} is right there at {P}!',
    '{B} {hits} it hard, and straight at {F}. No run.',
    'Great shot, wrong place! {F} does not have to move at {P}.',
    '{F} is quickly onto it at {P}, and {B} has to stay at home.',
    'They think about running, take one look at {F}, and stay put.',
    '{B} {hits} it to {P}, and {F} is having none of it.',
    'That looked like runs off the bat, until {F} got there.',
    'Lovely sound off the bat, but all it does is find {F} at {P}.',
    'Good stop! {F} was moving early at {P}, and it saves his side a run.',
    '{Hit} to {P}, and there is no run while {F} is standing there.',
    '{B} goes for the runs, and {F} says no.',
    '{W} can thank {F} for that one. Well stopped at {P}.',
    'Of all the places to hit it, {B} finds {F}. No run.',
    'Plenty of power from {B}, not much luck. {F} is in the way at {P}.',
    '{F} is switched on at {P}, and {W} will thank him for that.',
  ],
  beaten: [
    'Past the bat! {B} had a go at that and got nothing on it.',
    'Beaten! That is a lovely ball from {W}.',
    '{B} plays, {B} misses, and {W} cannot believe it.',
    'Oh, so close! {W} beats {B} all ends up.',
  ],
  one: [
    '{B} {hits} it to {P}, and that is an easy single.',
    'Quick call, quick legs, and they have pinched one to {F}.',
    '{B} works it to {P} and strolls through for one.',
    'Just the single, with {F} on patrol at {P}.',
    'That will do nicely for {B}. One run, no risk.',
    'Nice and easy from {B}, who gets off strike with a run to {P}.',
    '{Hit} to {P}, and they are through before {F} can do anything about it.',
    'They will take that all day. A single to {P}.',
    '{F} is onto it at {P}, but there is always one there.',
    'Smart batting from {B}. He sees the single, and he takes it.',
    '{B} gets it away to {P}, and one is all there is.',
    'Well run! {F} was closing in at {P}, but they had it covered.',
    'He wanted more for that, but {F} at {P} keeps it to one.',
    '{W} keeps it to a single, and he will settle for that.',
    'Off they go, and they are home in comfort. One to {B}.',
    '{B} does not try to hit it too hard, and there is a single at {P}.',
  ],
  two: [
    '{B} {hits} it to {P}, and they are quick enough for two.',
    'Good running! {F} is a long jog from it at {P}, and two is no trouble.',
    'Is there a second? There is! {B} is home before the throw comes in.',
    '{Hit} towards {P}, and two was always on.',
    'They take on the arm of {F}, and they get two with ease.',
    'Two more to {B}, and it is the running that did it.',
    '{F} has a lot of work to do at {P}, and he keeps it to two.',
    '{B} calls early, turns quickly, and comes back for a second.',
    'Lovely placement from {B}, and that is a couple all day long.',
    'Not quite enough on it to reach the fence, but {B} has two for it.',
  ],
  three: [
    'Three! They just kept running, and {F} could not get it back in time.',
    '{B} {hits} it to {P}, and they have run three. Great legs!',
    'They want the third, and they get it! {F} is too far away to stop them.',
    'You do not see many threes, but {B} has earned that one.',
  ],
  four: [
    'FOUR! {B} {hits} it past {P}, and nobody is getting near that.',
    'FOUR! Oh, that is a beautiful shot from {B}.',
    'FOUR! {W} will not want to see the replay. {B} was all over that.',
    'FOUR! {B} has found the gap, and it was in no doubt from the moment he hit it.',
    'FOUR! Hit it, admire it, and do not bother running. Super stuff from {B}.',
    'FOUR! {L} from {W}, and {B} puts it away past {P}.',
    'FOUR! {B} does not hit that, he hammers it.',
    'FOUR! Off the bat, past {P}, and into the fence. Easy as that for {B}.',
    'FOUR! That was the one {B} was waiting for, and he puts it away in style.',
    'FOUR! That is as good a shot as you will see. Take a bow, {B}.',
    'FOUR! You can stop running, lads. {B} {hits} it past {P}, and it is gone.',
    'FOUR! {W} was off by a fraction, and {B} made him pay.',
    'FOUR! Timing, not muscle, from {B}, and away it goes past {P}.',
  ],
  six: [
    'SIX! {B} {hits} it over {P}, and that is miles over the rope!',
    'SIX! Oh my word, {B} has hit that a long, long way.',
    'SIX! Do not bother chasing that one. {B} has sent it into the stands.',
    'SIX! {W} can only stand and watch as {B} sends it over {P}.',
    'SIX! Up, up and gone! {B} got every bit of that.',
    'SIX! That is brutal from {B}. Somebody in the stands will be bringing that one back.',
    'SIX! {L} from {W}, and {B} treats it with no respect at all.',
    'SIX! {B} took it on, and there was only ever going to be one winner.',
    'SIX! High over {P}, and {B} does not even need to look.',
    'SIX! Clean as a whistle from {B}, and you could hear that one from the stands.',
  ],
  bowled: [
    'OUT! The stumps are flying! {W} gets one past {B}, and that is a beauty.',
    'OUT! Bowled him! {L} from {W}, and {B} was nowhere near it.',
    'OUT! That is a gem from {W}. {B} is bowled, and he cannot believe it.',
    'OUT! You miss, I hit! {W} knocks {B} over, and what a sight that is for a bowler.',
    'OUT! The stumps are in a heap, and so are the hopes of {B}.',
  ],
  lbw: [
    'OUT! Up goes the finger! {B} is lbw, and {W} is thrilled.',
    'OUT! Plumb! {L} from {W}, and {B} was stuck right in front.',
    'OUT! {B} missed it, the umpire did not. That is lbw to {W}.',
    'OUT! Trapped in front! {W} knew it straight away, and {B} is on his way.',
  ],
  caught: [
    'OUT! {B} goes for it, and he has hit it straight to {F} at {P}!',
    'OUT! In the air, and {F} is under it at {P}. Taken! {B} has to go.',
    'OUT! {W} has his man! {B} {hits} it to {P}, and {F} takes the catch.',
    'OUT! Oh no, {B}! He has found {F} at {P}, and that is a simple catch.',
    'OUT! {F} takes it at {P}, {W} throws his arms up, and {B} is gone.',
    'OUT! He had to clear {F}, and he has not. {B} is caught at {P}.',
  ],
  behind: [
    'OUT! Caught behind! {B} had a go at it, and {F} does the rest.',
    'OUT! {F} takes the catch behind, and {W} has got {B}.',
    'OUT! {B} chases {L}, gets a touch, and {F} says thank you very much.',
  ],
  stumped: [
    'OUT! Quick work from {F}! {B} was out of his ground, and he has been stumped.',
    'OUT! {B} misses, {F} does not. Stumped, and {W} has his man.',
    'OUT! Lovely bit of teamwork. {W} beats the bat, and {F} has {B} stumped.',
  ],
  runout: [
    'OUT! He is not going to make it! {F} throws from {P}, and {B} is run out.',
    'OUT! There was never time for that. {F} pounces at {P}, and {B} is run out.',
    'OUT! Oh, what a mix-up! {F} keeps his head at {P}, and {B} is run out.',
  ],
  wide: [
    'Wide! {W} has let that one get away from him.',
    '{B} would have needed a longer bat for that one. Wide.',
    '{W} will not like that. Wide, and he has to bowl one more.',
    'The umpire spreads his arms, and that is a wide from {W}.',
    '{B} lets it go, the umpire calls it wide, and {W} shakes his head.',
    'No chance of reaching that. Wide, and {W} knows it.',
  ],
  bye: [
    'Past everyone, and they sneak a bye.',
    '{B} never touched it, but they run anyway. One bye.',
    'Past the bat, past the keeper, and they pinch a bye.',
  ],
  legbye: [
    'No bat on that from {B}, but they scamper a leg-bye.',
    'Off the body and away, and {B} is quick to see the leg-bye.',
    'No bat from {B}, but they pinch a leg-bye all the same.',
  ],
};

/** More for one shot or one length, where a special word says it better. Added to the lines above. */
export const SPECIAL: { when: Partial<{ shot: string; length: string; kind: Kind }>; lines: string[] }[] = [
  { when: { kind: 'block', length: 'yorker' }, lines: ['Yorker! {B} gets the bat down just in time.', 'That is a mighty good yorker, and {B} does well just to block it.', '{W} gets the yorker spot on, and {B} is equal to it.'] },
  { when: { kind: 'leave', length: 'short' }, lines: ['{W} digs it in short, and {B} is happy to let it go.', 'Short from {W}, and {B} sways away from it nicely.'] },
  { when: { kind: 'one', length: 'yorker' }, lines: ['A yorker, and {B} still finds a way to get one off it.', '{W} nails the yorker, but {B} still squeezes a single from it.'] },
  { when: { kind: 'four', shot: 'cut' }, lines: ['FOUR! Short from {W}, and {B} cuts it away. That is a proper cricket shot.', 'FOUR! Give {B} one to cut, and that is what he will do.'] },
  { when: { kind: 'four', shot: 'drive' }, lines: ['FOUR! Lean on it, and let it go. That is a gorgeous drive from {B}.', 'FOUR! You could frame that one. {B} drives past {P}.'] },
  { when: { kind: 'four', shot: 'pull' }, lines: ['FOUR! Short, and {B} was onto it in a flash. Pulled past {P}.', 'FOUR! That was short enough to pull, and {B} needs no invitation.'] },
  { when: { kind: 'four', shot: 'flick' }, lines: ['FOUR! All wrists from {B}, and it flies past {P}.', 'FOUR! Just a flick from {B}, and look how quickly it gets there.'] },
  { when: { kind: 'four', shot: 'sweep' }, lines: ['FOUR! Down on one knee, and {B} sweeps it past {P}.', 'FOUR! That is some sweep from {B}, and he hit it like he meant it.'] },
  { when: { kind: 'six', shot: 'pull' }, lines: ['SIX! Short ball, big pull, no argument. {B} has sent that into the stands.'] },
  { when: { kind: 'six', shot: 'flick' }, lines: ['SIX! He has just flicked that for six! Outrageous from {B}.'] },
  { when: { kind: 'six', shot: 'drive' }, lines: ['SIX! He drives, and it just keeps going. What a hit from {B}!'] },
  { when: { kind: 'stopped', shot: 'cut' }, lines: ['{B} cuts hard, and {F} gets down well at {P} to stop it.'] },
  { when: { kind: 'stopped', shot: 'drive' }, lines: ['Lovely drive from {B}, but {F} at {P} has read it all the way.', 'That is a handsome drive, and a very good stop from {F}.'] },
  { when: { kind: 'one', shot: 'flick' }, lines: ['Just a turn of the wrists from {B}, and that is one more.', '{B} tucks it away to {P} for a single.'] },
  { when: { kind: 'one', shot: 'sweep' }, lines: ['Down goes the front knee, and {B} sweeps it to {P} for a single.'] },
  { when: { kind: 'one', shot: 'drive' }, lines: ['{B} drives, and only the man at {P} keeps it to one.', 'Sweetly driven to {P}, and {B} has a single for it.'] },
];

const SHOWN = { drive: ['drives', 'driven'], pull: ['pulls', 'pulled'], cut: ['cuts', 'cut'], flick: ['flicks', 'flicked'], sweep: ['sweeps', 'swept'], defend: ['blocks', 'blocked'], leave: ['leaves', 'left'] } as const;
const BALL = { yorker: 'a yorker', full: 'a full ball', 'good length': 'a good length ball', short: 'a short ball' } as const;
const surname = (name: string) => name.split(' ').at(-1)!;
const cap = (text: string) => text[0]!.toUpperCase() + text.slice(1);

function kindOf(b: BallEvent): Kind | null {
  if (b.wicket) return b.wicket.kind === 'caught' && !b.play?.place ? 'behind' : b.wicket.kind;
  if (b.extraType === 'wide' || b.extraType === 'bye' || b.extraType === 'legbye') return b.extraType;
  if (b.batRuns === 6) return 'six';
  if (b.batRuns === 4) return 'four';
  if (b.batRuns >= 1) return (['one', 'two', 'three'] as const)[b.batRuns - 1] ?? null;
  const shot = b.play?.shot;
  return shot === 'leave' ? 'leave' : shot === 'defend' ? 'block' : shot ? 'stopped' : 'beaten';
}

/** Every line that is true of this ball, with its names in. */
export function voiceLines(b: BallEvent): string[] {
  const kind = kindOf(b);
  if (!kind || !b.play) return [];
  const { shot, length, place, fielder } = b.play;
  const [hits, hit] = shot ? SHOWN[shot] : ['plays', 'played'];
  const words: Record<string, string | null | undefined> = {
    B: surname(b.wicket?.batter ?? b.striker), W: surname(b.bowler), F: fielder && surname(fielder), P: place,
    L: length && BALL[length], hits, Hit: cap(hit),
  };
  const lines = [...VOICE[kind], ...SPECIAL.filter(({ when }) => when.kind === kind && (!when.shot || when.shot === shot) && (!when.length || when.length === length)).flatMap((s) => s.lines)];
  return lines
    .filter((line) => [...line.matchAll(/\{(\w+)\}/g)].every(([, slot]) => words[slot!]))
    .map((line) => line.replace(/\{(\w+)\}/g, (_, slot: string) => words[slot]!).replace(/(^|[!.?] )([a-z])/g, (_, gap: string, letter: string) => gap + letter.toUpperCase()))
    .map((line) => (b.extraType === 'noball' ? `No-ball from ${surname(b.bowler)}! ${line}` : line));
}
