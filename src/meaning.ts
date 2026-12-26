// What a question can mean: one of a fixed list of kinds, and the player, team or over it names. The AI may only choose
// from this list. It is given the question and no figures of the match.
import { z } from 'zod';
import type { Scope } from './scope.js';
import type { BallEvent } from './scoring.js';
import type { Tally } from './tally.js';

export const INTENTS = [
  'score', 'chase', 'run_rate', 'wickets', 'top_scorer', 'best_bowler', 'player', 'extras', 'fours', 'sixes',
  'last_ball', 'over', 'biggest_over', 'at_the_crease', 'partnership', 'overs_left', 'result',
  'score_after', 'last_overs', 'best_economy', 'worst_economy', 'wide', 'noball', 'bye', 'legbye', 'dot_balls',
  'boundaries', 'runs', 'strike_rate', 'fall_of_wicket', 'compare', 'leaders',
  'how_out', 'most_boundaries', 'over_wickets', 'highest_partnership', 'last_result',
  'projected', 'win_chance', 'balls_left', 'wickets_left', 'not_out', 'yet_to_bat', 'most_conceded', 'maidens',
  'batted_first', 'fall_of_wickets', 'most_dots', 'ducks', 'most_catches', 'players', 'summary',
  'cheapest_over', 'top_batters', 'top_bowlers', 'own_overs', 'to_milestone', 'ahead', 'teams', 'keepers', 'unknown',
] as const;

export const Meaning = z.object({
  intent: z.enum(INTENTS),
  player: z.string().nullable(),
  over: z.int().nullable(),
  team: z.string().nullish(),
  innings: z.int().nullish(), // 1 or 2, when the question says "first innings" or "second innings"
  wicket: z.int().nullish(), // which wicket, for fall_of_wicket
});
// What follows the list the AI may choose from is only ever set by code.
export type Meaning = Omit<z.infer<typeof Meaning>, 'intent'> & {
  intent: z.infer<typeof Meaning>['intent'] | 'last_boundary' | 'milestone' | 'matchup' | 'score_and_crease' | 'crease_figures'
    | 'victims' | 'dismissals' | 'runs_from' | 'good_score' | 'versus' | 'bowler_left' | 'last_out' | 'last_catch' | 'most_singles' | 'catches' | 'since_wicket' | 'first_ball' | 'openers' | 'opening_stand' | 'most_faced' | 'most_overs' | 'balls_bowled' | 'singles' | 'doubles' | 'threes' | 'free_hits'
    | 'tally' | 'where_now' | 'match_length' | 'batting_at' | 'stand_for' | 'when_hit' | 'runs_ran' | 'order_runs' | 'team_of' | 'last_wickets' | 'powerplay' | 'single_figures' | 'top_scorer_out' | 'own_extreme_over' | 'score_and_chase' | 'scorer_and_bowler' | 'on_track' | 'help' | 'hat_trick' | 'in_a_row' | 'boundary_share' | 'dot_share' | 'stand_of' | 'all_out' | 'part_rate' | 'last_balls' | 'came_in' | 'balls_to_mark' | 'bowlers_used' | 'own_maidens' | 'ball_at' | 'team_mark' | 'on_hat_trick' | 'about' | 'chase_in_hits' | 'wickets_needed';
  runs?: 4 | 6; // for last_boundary and chase_in_hits: a four or a six, and either when left out
  nth?: number; // for last_boundary and own_overs: 1 is the first one, -1 the last
  mark?: 10 | 50 | 100; // for milestone, and 50 or 100 for to_milestone and balls_to_mark. 10 is double figures
  tally?: Tally; // for tally: the most or the least of what, and by whom
  row?: { of: 'sixes' | 'fours' | 'boundaries' | 'dot_balls' | 'wickets'; atLeast: number; isYesNo: boolean }; // for in_a_row
  golden?: boolean; // for ducks: out to the first ball
  isAhead?: boolean; // for win_chance: it asked who will win, not who is winning
  behind?: boolean; // for dismissals: caught by the wicketkeeper
  also?: Meaning[]; // the other whole questions asked together with this one
  cheapest?: boolean; // for own_extreme_over: the cheapest one, not the dearest
  at?: { over: number; ball: number | 'last' } | { back: number }; // for ball_at. The over is counted from 0, as in ball 2.3. `back`: 2 is the second last ball
  how?: Dismissal; // for dismissals, and for catches: what the fielder did
  hit?: 1 | 2 | 3 | 4 | 6; // for runs_from: the runs from fours alone, or from singles
  otherTeam?: boolean; // the side that is not batting now
  eachTeam?: boolean; // count for one team and then the other, as in "which team has more sixes"
  measure?: Measure; // for versus: what the two players are compared on, or both players' figures when left out. For highest_partnership: 'balls' for the longest
  stranger?: boolean; // unknown because it names somebody who is not playing
  notHeld?: boolean; // unknown because no ball records it, not because it was not understood
  scope?: Scope;
  bowler?: string; // the question is about what was bowled by this player
  fielding?: boolean; // the team named was bowling, not batting
  byInnings?: boolean; // the fan named an innings, and code put in the team that batted in it
};

export type Dismissal = NonNullable<BallEvent['wicket']>['kind'];
export type Measure = 'runs' | 'balls' | 'strike rate' | 'wickets' | 'economy' | 'sixes' | 'fours';

export const REFUSAL = "I didn't understand that well enough to answer, or it names someone who is not in this match. Try the score, the top scorer, a player, or an over.";
export const NOT_HELD = "The match data doesn't hold that. It has each ball's runs, wickets, extras, batter and bowler, so ask me about those.";
export const STRANGER = 'That player is not in this match. Ask me about anyone on the scorecard, such as the top scorer.';
export const HELP = 'Ask me anything about this match: the score, a player, a bowler, an over, or who has the most of something. For example: "Who is the top scorer?", "How many sixes in the powerplay?" or "What happened in over 5?" Every number is counted from the balls bowled.';
export const ABOUT = 'This is not a real match. The teams and the players are made up, and the server bowls a new ball every few seconds by fixed odds. Nobody can choose what happens next.';
export const WHICH_PLAYER = 'Which player do you mean? Say the name and I can answer.';
