import test from 'node:test';
import assert from 'node:assert/strict';

import { GAMES, winningIndex, computeResults } from '../scoring.mjs';

const pick = (game, square, name, paid, id = `${game}-${square}-${name}`) => ({
  pickId: id,
  game,
  square,
  name,
  paidConfirmed: paid,
});

test('game boards have the agreed shape', () => {
  assert.equal(GAMES.time.squares.length, 24);
  assert.equal(GAMES.weight.squares.length, 11);
  assert.equal(GAMES.length.squares.length, 11);
  assert.equal(GAMES.time.squares[0], '12 AM');
  assert.equal(GAMES.time.squares[12], '12 PM');
  assert.equal(GAMES.time.squares[23], '11 PM');
  assert.equal(GAMES.weight.squares[10], '10+ lbs');
  assert.equal(GAMES.length.squares[0], '17.5 in');
  assert.equal(GAMES.length.squares[10], '22.5+ in');
});

test('birth hour maps to its exact square', () => {
  assert.equal(GAMES.time.squares[winningIndex('time', 0)], '12 AM');
  assert.equal(GAMES.time.squares[winningIndex('time', 13)], '1 PM');
  assert.equal(GAMES.time.squares[winningIndex('time', 23)], '11 PM');
});

test('weight falls into the band that contains it', () => {
  assert.equal(GAMES.weight.squares[winningIndex('weight', 7.2)], '7.0-7.5 lbs');
  assert.equal(GAMES.weight.squares[winningIndex('weight', 7.5)], '7.5-8.0 lbs');
  assert.equal(GAMES.weight.squares[winningIndex('weight', 9.99)], '9.5-10.0 lbs');
  assert.equal(GAMES.weight.squares[winningIndex('weight', 10)], '10+ lbs');
  assert.equal(GAMES.weight.squares[winningIndex('weight', 12.4)], '10+ lbs');
  assert.equal(GAMES.weight.squares[winningIndex('weight', 4.1)], '5.0-5.5 lbs');
});

test('length snaps to the nearest half-inch square and clamps at the ends', () => {
  assert.equal(GAMES.length.squares[winningIndex('length', 19)], '19 in');
  assert.equal(GAMES.length.squares[winningIndex('length', 19.2)], '19 in');
  assert.equal(GAMES.length.squares[winningIndex('length', 19.3)], '19.5 in');
  assert.equal(GAMES.length.squares[winningIndex('length', 15)], '17.5 in');
  assert.equal(GAMES.length.squares[winningIndex('length', 26)], '22.5+ in');
});

test('an exact claim on the winning square wins it', () => {
  const picks = [pick('time', '3 AM', 'Ann', true), pick('time', '9 PM', 'Bob', true)];
  const r = computeResults(picks, { time: 3 });
  assert.equal(r.games.time.winningSquare, '3 AM');
  assert.deepEqual(r.games.time.winners.map((w) => w.name), ['Ann']);
  assert.equal(r.games.time.exact, true);
});

test('with the winning square unclaimed, the closest claim wins', () => {
  const picks = [pick('time', '6 AM', 'Ann', true), pick('time', '11 AM', 'Bob', true)];
  const r = computeResults(picks, { time: 8 }); // index 8; Ann at 6 is 2 away, Bob at 11 is 3
  assert.equal(r.games.time.winningSquare, '8 AM');
  assert.deepEqual(r.games.time.winners.map((w) => w.name), ['Ann']);
  assert.equal(r.games.time.exact, false);
});

test('equidistant claims both win and split the game share', () => {
  const picks = [pick('time', '6 AM', 'Ann', true), pick('time', '10 AM', 'Bob', true)];
  const r = computeResults(picks, { time: 8 });
  assert.deepEqual(r.games.time.winners.map((w) => w.name).sort(), ['Ann', 'Bob']);
  assert.equal(r.games.time.winners[0].payoutCents, r.games.time.winners[1].payoutCents);
});

test('multiple claimants of one square split that square evenly', () => {
  const picks = [
    pick('time', '3 AM', 'Ann', true),
    pick('time', '3 AM', 'Bob', true),
    pick('weight', '7.0-7.5 lbs', 'Cid', true),
    pick('length', '20 in', 'Dee', true),
  ];
  const r = computeResults(picks, { time: 3, weight: 7.2, length: 20 });
  // pot 4 * $5 = $20, minus 10% = $18, three games = $6 each, Ann and Bob split time.
  assert.equal(r.potCents, 2000);
  assert.equal(r.games.time.shareCents, 600);
  assert.equal(r.games.time.winners[0].payoutCents, 300);
  assert.equal(r.games.time.winners[1].payoutCents, 300);
  assert.equal(r.games.weight.winners[0].payoutCents, 600);
});

test('the pot is 10% lighter for diapers', () => {
  const picks = [
    pick('time', '3 AM', 'Ann', true),
    pick('weight', '7.0-7.5 lbs', 'Ann', true, 'w1'),
    pick('length', '20 in', 'Ann', true, 'l1'),
  ];
  const r = computeResults(picks, { time: 3, weight: 7.2, length: 20 });
  assert.equal(r.potCents, 1500);
  assert.equal(r.distributableCents, 1350);
  const paidOut = Object.values(r.games).reduce(
    (sum, g) => sum + g.winners.reduce((s, w) => s + w.payoutCents, 0),
    0,
  );
  assert.equal(paidOut, 1350);
  assert.equal(r.diaperCutCents, r.potCents - paidOut);
});

test('unpaid winners are listed but paid nothing', () => {
  const picks = [
    pick('time', '3 AM', 'Freeloader', false),
    pick('weight', '7.0-7.5 lbs', 'Payer', true),
    pick('length', '20 in', 'Payer', true, 'l1'),
  ];
  const r = computeResults(picks, { time: 3, weight: 7.2, length: 20 });
  const free = r.games.time.winners[0];
  assert.equal(free.name, 'Freeloader');
  assert.equal(free.paidConfirmed, false);
  assert.equal(free.payoutCents, 0);
  // Time has no paid winner, so its share goes to weight and length: $10 pot,
  // $9 distributable, split two ways.
  assert.equal(r.games.weight.winners[0].payoutCents, 450);
  assert.equal(r.games.length.winners[0].payoutCents, 450);
});

test('a game with no picks at all forfeits its share', () => {
  const picks = [pick('weight', '7.0-7.5 lbs', 'Ann', true)];
  const r = computeResults(picks, { time: 3, weight: 7.2, length: 20 });
  assert.deepEqual(r.games.time.winners, []);
  assert.equal(r.games.weight.winners[0].payoutCents, 450);
});

test('nobody paying yields a zero pot without dividing by zero', () => {
  const picks = [pick('time', '3 AM', 'Ann', false)];
  const r = computeResults(picks, { time: 3 });
  assert.equal(r.potCents, 0);
  assert.equal(r.games.time.winners[0].payoutCents, 0);
});

test('results are only computed for games with a published actual value', () => {
  const picks = [pick('time', '3 AM', 'Ann', true), pick('weight', '7.0-7.5 lbs', 'Bob', true)];
  const r = computeResults(picks, { time: 3 });
  assert.equal(r.games.time.published, true);
  assert.equal(r.games.weight.published, false);
  assert.deepEqual(r.games.weight.winners, []);
  // Only the published game can take a share: $10 pot, $9 distributable, all to time.
  assert.equal(r.games.time.winners[0].payoutCents, 900);
});

test('rounding leftovers fall to the diaper fund, never to thin air', () => {
  // 7 paid squares = $35 pot, $31.50 distributable, /3 games = $10.50 each,
  // and the time game splits three ways at $3.50.
  const picks = [
    pick('time', '3 AM', 'A', true, 't1'),
    pick('time', '3 AM', 'B', true, 't2'),
    pick('time', '3 AM', 'C', true, 't3'),
    pick('weight', '7.0-7.5 lbs', 'D', true),
    pick('weight', '6.0-6.5 lbs', 'E', true),
    pick('length', '20 in', 'F', true),
    pick('length', '18 in', 'G', true),
  ];
  const r = computeResults(picks, { time: 3, weight: 7.2, length: 20 });
  const paidOut = Object.values(r.games).reduce(
    (sum, g) => sum + g.winners.reduce((s, w) => s + w.payoutCents, 0),
    0,
  );
  assert.equal(r.potCents, 3500);
  assert.equal(paidOut + r.diaperCutCents, r.potCents);
  assert.ok(r.diaperCutCents >= 350);
});
