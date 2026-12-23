import { TEAMS } from '../../src/teams.js';

/** Our own badge for each team: a cloud over a wave, or a hawk. Decoration only, as the name is always beside it. */
export function Badge({ team }: { team: string }) {
  return (
    <svg className="badge" viewBox="0 0 32 32" aria-hidden>
      {team === TEAMS[0].name ? (
        <>
          <circle cx="16" cy="16" r="16" fill="#14549e" />
          <path d="M10 18a4.5 4.5 0 0 1 .4-9 6 6 0 0 1 11.4-.6A4.8 4.8 0 0 1 22 18Z" fill="#fff" />
          <path d="M5 23q2.75-3 5.5 0t5.5 0t5.5 0t5.500 0" fill="none" stroke="#8fdcff" strokeWidth="2.6" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="16" cy="16" r="16" fill="#b85c00" />
          <path d="M3 9c6 1 10 3 11.500 7a3.500 3.500 0 0 1 3 0C19 12 23 10 29 9c-1 3-3 4.500-5 5.500l3 .2c-1.500 2.500-4 3.500-6.500 4L19 21l1.500 6L16 24.500 11.500 27 13 21l-1.500-2.300c-2.500-.5-5-1.500-6.500-4l3-.2C6 13.500 4 12 3 9Z" fill="#fff" />
        </>
      )}
    </svg>
  );
}
