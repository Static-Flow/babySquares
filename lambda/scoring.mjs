// Pure game logic: the boards, which square an actual measurement lands on,
// who wins, and how the pot divides. No AWS, no I/O — all of it unit tested.

const HOURS = Array.from({ length: 24 }, (_, h) => {
  const suffix = h < 12 ? 'AM' : 'PM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12} ${suffix}`;
});

const WEIGHTS = [
  '5.0-5.5 lbs', '5.5-6.0 lbs', '6.0-6.5 lbs', '6.5-7.0 lbs', '7.0-7.5 lbs',
  '7.5-8.0 lbs', '8.0-8.5 lbs', '8.5-9.0 lbs', '9.0-9.5 lbs', '9.5-10.0 lbs',
  '10+ lbs',
];

const LENGTHS = [
  '17.5 in', '18 in', '18.5 in', '19 in', '19.5 in', '20 in',
  '20.5 in', '21 in', '21.5 in', '22 in', '22.5+ in',
];

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export const GAMES = {
  time: {
    key: 'time',
    label: 'Birth Time',
    blurb: 'What hour will Briana arrive? Exact hour wins.',
    squares: HOURS,
    adminLabel: 'Hour of birth (0-23)',
    adminStep: '1',
    format: (v) => HOURS[clamp(Math.floor(v), 0, 23)],
  },
  weight: {
    key: 'weight',
    label: 'Birth Weight',
    blurb: 'How heavy? The band holding the real weight wins.',
    squares: WEIGHTS,
    adminLabel: 'Weight in pounds (e.g. 7.4)',
    adminStep: '0.01',
    format: (v) => `${Number(v).toFixed(2)} lbs`,
  },
  length: {
    key: 'length',
    label: 'Birth Length',
    blurb: 'How long? Nearest half-inch square wins.',
    squares: LENGTHS,
    adminLabel: 'Length in inches (e.g. 20.25)',
    adminStep: '0.25',
    format: (v) => `${Number(v)} in`,
  },
};

export const GAME_KEYS = Object.keys(GAMES);

/** Index of the square that the actual measurement lands on. */
export function winningIndex(game, value) {
  const v = Number(value);
  if (!Number.isFinite(v)) throw new Error(`invalid value for ${game}: ${value}`);
  switch (game) {
    case 'time':
      return clamp(Math.floor(v), 0, 23);
    case 'weight':
      // Half-pound bands starting at 5.0; anything at or over 10 is the top square.
      return clamp(Math.floor((v - 5) / 0.5), 0, WEIGHTS.length - 1);
    case 'length':
      // Half-inch points from 17.5; snap to the nearest and clamp at both ends.
      return clamp(Math.round((v - 17.5) / 0.5), 0, LENGTHS.length - 1);
    default:
      throw new Error(`unknown game: ${game}`);
  }
}

export function isValidSquare(game, square) {
  return Boolean(GAMES[game]) && GAMES[game].squares.includes(square);
}

const isPublished = (v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v));

/**
 * Work out winners and payouts.
 *
 * The pot is every confirmed-paid square at the buy-in. Ten percent goes to
 * diapers. What is left splits evenly across the games that have a paid winner,
 * and each game's share splits evenly among its paid winners. Unpaid winners
 * are still named but take nothing, and rounding leftovers stay in the diaper
 * fund so the books always balance.
 */
export function computeResults(picks, results = {}, opts = {}) {
  const buyInCents = opts.buyInCents ?? 500;
  const cutRate = opts.cutRate ?? 0.1;

  const potCents = picks.filter((p) => p.paidConfirmed).length * buyInCents;
  const distributableCents = Math.round(potCents * (1 - cutRate));

  const games = {};
  for (const key of GAME_KEYS) {
    const squares = GAMES[key].squares;
    const actualRaw = results?.[key];
    const published = isPublished(actualRaw);
    const gamePicks = picks.filter((p) => p.game === key && squares.includes(p.square));

    let winningSquare = null;
    let exact = false;
    let winning = [];

    if (published) {
      const idx = winningIndex(key, actualRaw);
      winningSquare = squares[idx];
      winning = gamePicks.filter((p) => p.square === winningSquare);
      exact = winning.length > 0;
      if (!exact && gamePicks.length > 0) {
        const distance = (p) => Math.abs(squares.indexOf(p.square) - idx);
        const nearest = Math.min(...gamePicks.map(distance));
        winning = gamePicks.filter((p) => distance(p) === nearest);
      }
    }

    games[key] = {
      key,
      label: GAMES[key].label,
      published,
      actual: published ? Number(actualRaw) : null,
      actualLabel: published ? GAMES[key].format(actualRaw) : null,
      winningSquare,
      exact,
      shareCents: 0,
      winners: winning.map((p) => ({
        pickId: p.pickId,
        name: p.name,
        square: p.square,
        paidConfirmed: Boolean(p.paidConfirmed),
        payoutCents: 0,
      })),
    };
  }

  const funded = GAME_KEYS
    .map((k) => games[k])
    .filter((g) => g.published && g.winners.some((w) => w.paidConfirmed));

  if (funded.length > 0) {
    const share = Math.floor(distributableCents / funded.length);
    for (const g of funded) g.shareCents = share;
  }

  for (const g of Object.values(games)) {
    const paidCount = g.winners.filter((w) => w.paidConfirmed).length;
    const per = paidCount > 0 ? Math.floor(g.shareCents / paidCount) : 0;
    for (const w of g.winners) w.payoutCents = w.paidConfirmed ? per : 0;
  }

  const paidOutCents = Object.values(games).reduce(
    (sum, g) => sum + g.winners.reduce((s, w) => s + w.payoutCents, 0),
    0,
  );

  return {
    potCents,
    distributableCents,
    paidOutCents,
    diaperCutCents: potCents - paidOutCents,
    paidSquares: picks.filter((p) => p.paidConfirmed).length,
    games,
  };
}

export const formatUsd = (cents) =>
  `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
