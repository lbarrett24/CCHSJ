import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, act, viewFor, eligible, targets, track, FASCISTS } from '../js/engine.js';

const names = n => Array.from({ length: n }, (_, i) => 'P' + i);
const ok = (g, s, a) => assert.equal(act(g, s, a), null);
const start = (n = 9) => { const g = newGame(names(n)); g.players.forEach((_, i) => ok(g, i, { type: 'ready' })); return g; };
const vote = (g, ja) => { const step = g.step; for (let i = 0; i < g.players.length && g.step === step; i++) if (g.players[i].alive) ok(g, i, { type: 'vote', ja }); };
// Makes someone who is not Hitler chancellor and enacts `card`.
const govern = (g, card) => {
  const c = eligible(g).find(i => g.players[i].role !== 'H');
  ok(g, g.pres, { type: 'nominate', target: c });
  g.deck.splice(0, 3, card, card, card);
  vote(g, true);
  ok(g, g.pres, { type: 'discard', card: 0 });
  if (g.phase === 'chancellor') ok(g, c, { type: 'enact', card: 0 });
};
const nonHitler = g => targets(g).find(i => g.players[i].role !== 'H');

test('nine players: 5 liberals, 3 fascists, Hitler, and the right board', () => {
  const g = start(9), c = r => g.players.filter(p => p.role === r).length;
  assert.deepEqual([c('L'), c('F'), c('H')], [5, 3, 1]);
  assert.deepEqual(track(9), ['investigate', 'investigate', 'special', 'execute', 'execute', null]);
});

test('views never leak what a seat should not know', () => {
  for (let n = 5; n <= 10; n++) for (let k = 0; k < 40; k++) {
    const g = start(n);
    g.players.forEach((p, i) => {
      const v = viewFor(g, i);
      assert.ok(v.players.every(q => q.role === undefined));
      assert.equal(typeof v.deck, 'number');
      if (p.role === 'L') assert.ok(!v.me.team && !v.me.hitler);
      if (p.role === 'F') { assert.equal(v.me.team.length, FASCISTS[n] - 1); assert.ok(v.me.hitler); }
      if (p.role === 'H') assert.equal(!!v.me.team, n <= 6);
    });
  }
});

test('hand is visible only to whoever holds it; votes stay secret until all are in', () => {
  const g = start(9), c = eligible(g).find(i => g.players[i].role !== 'H');
  ok(g, g.pres, { type: 'nominate', target: c });
  ok(g, 0, { type: 'vote', ja: false });
  assert.equal(viewFor(g, 1).lastVote, null);
  assert.equal(viewFor(g, 1).votes, undefined);
  vote(g, true);
  assert.equal(g.phase, 'president');
  g.players.forEach((_, i) => assert.equal(!!viewFor(g, i).hand, i === g.pres));
  ok(g, g.pres, { type: 'discard', card: 1 });
  g.players.forEach((_, i) => assert.equal(!!viewFor(g, i).hand, i === c));
});

test('ties fail and three failures enact the top policy and clear term limits', () => {
  const g = start(10);
  govern(g, 'L');
  assert.equal(eligible(g).length, 10 - 1 - 2 + ([g.lastPres, g.lastChan].includes(g.pres) ? 1 : 0));
  for (let k = 0; k < 3; k++) {
    ok(g, g.pres, { type: 'nominate', target: eligible(g)[0] });
    for (let i = 0; i < 10; i++) ok(g, i, { type: 'vote', ja: i % 2 === 0 });
    if (k < 2) assert.equal(g.tracker, k + 1);
  }
  assert.equal(g.tracker, 0); assert.equal(g.lib + g.fas, 2); assert.equal(g.lastPres, null);
  assert.equal(g.phase, 'nominate');
});

test('nine player powers run in order, special election returns to rotation', () => {
  const g = start(9);
  govern(g, 'F'); assert.equal(g.phase, 'investigate');
  const pr = g.pres, t = nonHitler(g);
  ok(g, pr, { type: 'target', target: t });
  assert.deepEqual(viewFor(g, pr).me.inv, [{ name: 'P' + t, party: g.players[t].role === 'L' ? 'L' : 'F' }]);
  assert.deepEqual(viewFor(g, t).me.inv, []);
  ok(g, pr, { type: 'done' });
  govern(g, 'F'); assert.ok(!targets(g).includes(t));
  ok(g, g.pres, { type: 'target', target: nonHitler(g) }); ok(g, g.pres, { type: 'done' });
  govern(g, 'F'); assert.equal(g.phase, 'special');
  const caller = g.pres, sp = (caller + 5) % 9;
  ok(g, caller, { type: 'target', target: sp }); assert.equal(g.pres, sp);
  govern(g, 'L'); assert.equal(g.pres, (caller + 1) % 9);
  govern(g, 'F'); assert.equal(g.phase, 'execute');
  const victim = nonHitler(g);
  ok(g, g.pres, { type: 'target', target: victim });
  assert.equal(g.players[victim].alive, false); assert.ok(act(g, victim, { type: 'vote', ja: true }));
  govern(g, 'F'); assert.equal(g.phase, 'execute');
  ok(g, g.pres, { type: 'target', target: g.players.findIndex(p => p.role === 'H') === g.pres ? nonHitler(g) : g.players.findIndex(p => p.role === 'H') });
  if (g.phase === 'over') assert.equal(g.winner, 'L');
});

test('Hitler elected after three fascist policies ends the game', () => {
  const g = start(9), h = g.players.findIndex(p => p.role === 'H');
  g.fas = 3; if (g.pres === h) g.pres = (h + 1) % 9;
  ok(g, g.pres, { type: 'nominate', target: h }); vote(g, true);
  assert.equal(g.winner, 'F'); assert.equal(viewFor(g, 0).players[h].role, 'H');
});

test('veto needs both, advances the tracker, and can be refused once', () => {
  const g = start(9); g.fas = 5; g.tracker = 1;
  const seat = () => { const c = eligible(g).find(i => g.players[i].role !== 'H'); ok(g, g.pres, { type: 'nominate', target: c }); vote(g, true); ok(g, g.pres, { type: 'discard', card: 0 }); return c; };
  let c = seat();
  ok(g, c, { type: 'veto' }); ok(g, g.pres, { type: 'answer', agree: true });
  assert.equal(g.tracker, 2); assert.equal(g.phase, 'nominate');
  c = seat(); ok(g, c, { type: 'veto' }); ok(g, g.pres, { type: 'answer', agree: false });
  assert.ok(act(g, c, { type: 'veto' })); ok(g, c, { type: 'enact', card: 0 });
});

test('thousands of random games always finish with all 17 policies accounted for', () => {
  const wins = { L: 0, F: 0 }, r = n => Math.floor(Math.random() * n), pick = a => a[r(a.length)];
  for (let k = 0; k < 3000; k++) {
    const g = newGame(names(5 + k % 6)); let moves = 0;
    while (g.phase !== 'over') {
      assert.ok(++moves < 5000, 'stuck in ' + g.phase);
      const ph = g.phase;
      if (ph === 'roles') g.players.forEach((_, i) => ok(g, i, { type: 'ready' }));
      else if (ph === 'nominate') { assert.ok(eligible(g).length); ok(g, g.pres, { type: 'nominate', target: pick(eligible(g)) }); }
      else if (ph === 'vote') { const s = g.step; for (let i = 0; i < g.players.length && g.step === s; i++) if (g.players[i].alive) ok(g, i, { type: 'vote', ja: r(3) > 0 }); }
      else if (ph === 'president') { assert.equal(g.hand.length, 3); ok(g, g.pres, { type: 'discard', card: r(3) }); }
      else if (ph === 'chancellor') ok(g, g.chan, g.fas === 5 && !g.vetoRefused && r(2) ? { type: 'veto' } : { type: 'enact', card: r(2) });
      else if (ph === 'veto') ok(g, g.pres, { type: 'answer', agree: r(2) === 0 });
      else if (['peek', 'investigated'].includes(ph)) ok(g, g.pres, { type: 'done' });
      else ok(g, g.pres, { type: 'target', target: pick(targets(g)) });
      if (g.phase !== 'over') assert.equal(g.deck.length + g.discard.length + g.hand.length + g.lib + g.fas, 17);
      g.players.forEach((_, i) => viewFor(g, i));
    }
    wins[g.winner]++;
  }
  assert.ok(wins.L > 100 && wins.F > 100);
});
