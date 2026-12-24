import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { lookAhead } from '../src/commentary.js';
import { FAR, OFF_SIDE, PLACES } from '../src/play.js';
import { applyBall, newMatch } from '../src/scoring.js';
import { nextDelivery, rngFor } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';

const balls = lookAhead(newMatch(TEAMS, 20), 'fingerprint', 'demo', 1500);

// This fingerprint was taken before plays existed. It fails if they ever change a score, a wicket or a result.
it('leaves every score and result as it was', () => {
  const results = balls.map((b) => [b.seq, b.batRuns, b.extraType, b.wicket?.kind, b.wicket?.fielder, b.score.runs, b.score.wickets, b.result].join());
  expect(createHash('sha256').update(results.join('\n')).digest('hex'))
    .toBe('42340903d2f320e6bb76ad7ca9b6148205ceb5be65cc356aba54a53404bc1a0f');
});
it('adds nothing to a ball but the play', () => {
  let s = newMatch(TEAMS, 20);
  for (const { play, ...ball } of balls) {
    const { event, next } = applyBall(s, 'demo', nextDelivery(s, rngFor('fingerprint', s.lastSeq + 1)));
    expect(ball).toEqual(event);
    expect(play).toBeDefined();
    s = next;
  }
});

it('agrees with what happened on the ball', () => {
  for (const b of balls) {
    const { length, shot, place, fielder } = b.play!;
    const why = JSON.stringify(b);
    const fielding = TEAMS.find((t) => t.name !== b.battingTeam)!.players;
    if (fielder) expect(fielding, why).toContain(fielder);
    expect(fielder === b.bowler, why).toBe(false);
    if (place) expect(PLACES, why).toContain(place);

    expect(length === null, why).toBe(b.extraType === 'wide');
    if (b.wicket) {
      expect(fielder, why).toBe(b.wicket.fielder);
      const batted = b.wicket.kind === 'caught' || b.wicket.kind === 'runout';
      expect(shot !== null, why).toBe(batted);
      if (batted && fielder !== fielding[0]) expect(place, why).not.toBeNull();
    } else if (b.batRuns >= 4) {
      expect(FAR.has(place!), why).toBe(true);
      expect(fielder, why).toBeNull();
    } else if (b.batRuns > 0) expect([place, fielder], why).not.toContain(null);
    if (b.batRuns > 0) expect(['defend', 'leave', null], why).not.toContain(shot);
    if (shot === 'leave') expect([place, fielder, b.freeHit], why).toEqual([null, null, false]);
    if (b.extraType === 'bye' || b.extraType === 'legbye') expect(shot, why).toBeNull();
  }
  for (const place of OFF_SIDE) expect(PLACES).toContain(place);
});
