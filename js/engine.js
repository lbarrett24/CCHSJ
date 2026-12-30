// Secret Hitler rules. Pure logic: no DOM, no network. Runs only on the host's device.
export const MIN = 5, MAX = 10;
export const FASCISTS = { 5: 1, 6: 1, 7: 2, 8: 2, 9: 3, 10: 3 }; // not counting Hitler
const TRACKS = {
  small: [null, null, 'peek', 'execute', 'execute', null],
  mid: [null, 'investigate', 'special', 'execute', 'execute', null],
  big: ['investigate', 'investigate', 'special', 'execute', 'execute', null],
};
export const track = n => (n <= 6 ? TRACKS.small : n <= 8 ? TRACKS.mid : TRACKS.big);

const secureRand = n => {
  const lim = Math.floor(2 ** 32 / n) * n, b = new Uint32Array(1);
  do crypto.getRandomValues(b); while (b[0] >= lim);
  return b[0] % n;
};
export function shuffle(a, rand = secureRand) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function newGame(names, rand = secureRand) {
  const n = names.length;
  if (n < MIN || n > MAX) throw new Error(`Needs ${MIN} to ${MAX} players`);
  const f = FASCISTS[n];
  const roles = shuffle(['H', ...Array(f).fill('F'), ...Array(n - f - 1).fill('L')], rand);
  const g = {
    players: names.map((name, i) => ({ name, role: roles[i], alive: true, investigated: false, cleared: false })),
    deck: shuffle([...Array(6).fill('L'), ...Array(11).fill('F')], rand), discard: [],
    lib: 0, fas: 0, tracker: 0, step: 1, round: 0,
    phase: 'roles', ready: [], rotation: rand(n), special: null,
    pres: null, chan: null, lastPres: null, lastChan: null,
    votes: {}, lastVote: null, hand: [], vetoRefused: false,
    inv: [], news: null, log: [], winner: null, reason: '',
  };
  return g;
}

const party = r => (r === 'L' ? 'L' : 'F');
const alive = g => g.players.map((_, i) => i).filter(i => g.players[i].alive);
const say = (g, text, tone = '') => { g.news = { text, tone }; g.log.push({ round: g.round, text, tone }); };
const go = (g, phase) => { g.phase = phase; g.step++; };
const nextAlive = (g, i) => { do i = (i + 1) % g.players.length; while (!g.players[i].alive); return i; };

export function eligible(g) {
  const live = alive(g);
  return live.filter(i => i !== g.pres && i !== g.lastChan && !(live.length > 5 && i === g.lastPres));
}
export function targets(g) {
  return alive(g).filter(i => i !== g.pres && !(g.phase === 'investigate' && g.players[i].investigated));
}

function win(g, side, reason) {
  g.winner = side; g.reason = reason; g.hand = [];
  say(g, reason, side);
  go(g, 'over');
}
function nextRound(g) {
  if (g.special !== null) { g.pres = g.special; g.special = null; }
  else g.pres = g.rotation = nextAlive(g, g.rotation);
  g.chan = null; g.hand = []; g.vetoRefused = false; g.votes = {}; g.round++;
  go(g, 'nominate');
}
function reshuffleIfLow(g, rand) {
  if (g.deck.length < 3) {
    g.deck = shuffle([...g.deck, ...g.discard], rand); g.discard = [];
    g.log.push({ round: g.round, text: 'The policy deck was reshuffled.', tone: '' });
  }
}
// Returns true when the game ended.
function enact(g, card) {
  g.tracker = 0;
  if (card === 'L') g.lib++; else g.fas++;
  if (g.lib === 5) { win(g, 'L', 'Five liberal policies are in place. Liberals win.'); return true; }
  if (g.fas === 6) { win(g, 'F', 'Six fascist policies are in place. Fascists win.'); return true; }
  return false;
}
function failGovernment(g, text, rand) {
  g.tracker++;
  if (g.tracker < 3) { say(g, text); reshuffleIfLow(g, rand); return nextRound(g); }
  const card = g.deck.shift();
  g.log.push({ round: g.round, text, tone: '' });
  g.lastPres = g.lastChan = null;
  say(g, `Three failed governments. The top policy was enacted: ${card === 'L' ? 'liberal' : 'fascist'}.`, card);
  if (enact(g, card)) return;
  reshuffleIfLow(g, rand);
  nextRound(g);
}

function countVotes(g, rand) {
  const live = alive(g), ja = live.filter(i => g.votes[i]).length, nein = live.length - ja;
  const passed = ja > nein, P = g.players[g.pres].name, C = g.players[g.chan].name;
  g.lastVote = { votes: g.votes, ja, nein, passed, pres: g.pres, chan: g.chan };
  g.votes = {};
  if (!passed) return failGovernment(g, `${P} and ${C} were voted down, ${ja} to ${nein}.`, rand);
  g.lastPres = g.pres; g.lastChan = g.chan;
  say(g, `${P} and ${C} were elected, ${ja} to ${nein}.`);
  if (g.fas >= 3) {
    if (g.players[g.chan].role === 'H') return win(g, 'F', `${C} is Hitler and was elected chancellor. Fascists win.`);
    g.players[g.chan].cleared = true;
    g.log.push({ round: g.round, text: `${C} is confirmed not Hitler.`, tone: '' });
  }
  g.hand = g.deck.splice(0, 3);
  go(g, 'president');
}

// Applies an action. Returns an error string, or null when it worked.
export function act(g, seat, a, rand = secureRand) {
  const p = g.players[seat], isPres = seat === g.pres, isChan = seat === g.chan;
  if (!p) return 'You are not in this game.';
  if (g.phase === 'over') return 'The game is over.';
  if (!p.alive) return 'You are out of the game.';
  switch (`${g.phase}:${a.type}`) {
    case 'roles:ready':
      if (!g.ready.includes(seat)) g.ready.push(seat);
      if (g.ready.length === g.players.length) nextRound(g);
      return null;
    case 'nominate:nominate':
      if (!isPres) return 'Only the president can nominate.';
      if (!eligible(g).includes(a.target)) return 'That player cannot be chancellor right now.';
      g.chan = a.target; g.votes = {}; g.lastVote = null;
      say(g, `${p.name} nominated ${g.players[g.chan].name} for chancellor.`);
      go(g, 'vote');
      return null;
    case 'vote:vote':
      if (typeof a.ja !== 'boolean') return 'Pick Ja or Nein.';
      g.votes[seat] = a.ja;
      if (alive(g).every(i => i in g.votes)) countVotes(g, rand);
      return null;
    case 'president:discard':
      if (!isPres) return 'Only the president can do that.';
      if (![0, 1, 2].includes(a.card)) return 'Pick a policy.';
      g.discard.push(...g.hand.splice(a.card, 1));
      go(g, 'chancellor');
      return null;
    case 'chancellor:enact': {
      if (!isChan) return 'Only the chancellor can do that.';
      if (![0, 1].includes(a.card)) return 'Pick a policy.';
      const [card] = g.hand.splice(a.card, 1);
      g.discard.push(...g.hand.splice(0));
      say(g, `${g.players[g.pres].name} and ${p.name} enacted a ${card === 'L' ? 'liberal' : 'fascist'} policy.`, card);
      if (enact(g, card)) return null;
      reshuffleIfLow(g, rand);
      const power = card === 'F' ? track(g.players.length)[g.fas - 1] : null;
      if (power) go(g, power); else nextRound(g);
      return null;
    }
    case 'chancellor:veto':
      if (!isChan) return 'Only the chancellor can do that.';
      if (g.fas < 5 || g.vetoRefused) return 'A veto is not available.';
      say(g, `${p.name} asked to veto both policies.`);
      go(g, 'veto');
      return null;
    case 'veto:answer':
      if (!isPres) return 'Only the president can do that.';
      if (a.agree === true) {
        g.discard.push(...g.hand.splice(0));
        failGovernment(g, `${p.name} agreed to the veto. No policy was enacted.`, rand);
      } else {
        g.vetoRefused = true;
        say(g, `${p.name} refused the veto. The chancellor must enact a policy.`);
        go(g, 'chancellor');
      }
      return null;
    case 'peek:done':
      if (!isPres) return 'Only the president can do that.';
      say(g, `${p.name} looked at the top three policies.`);
      nextRound(g);
      return null;
    case 'investigate:target':
      if (!isPres) return 'Only the president can do that.';
      if (!targets(g).includes(a.target)) return 'That player cannot be investigated.';
      g.players[a.target].investigated = true;
      g.inv.push({ by: seat, target: a.target, party: party(g.players[a.target].role) });
      say(g, `${p.name} investigated ${g.players[a.target].name}.`);
      go(g, 'investigated');
      return null;
    case 'investigated:done':
      if (!isPres) return 'Only the president can do that.';
      nextRound(g);
      return null;
    case 'special:target':
      if (!isPres) return 'Only the president can do that.';
      if (!targets(g).includes(a.target)) return 'Pick another living player.';
      g.special = a.target;
      say(g, `${p.name} called a special election. ${g.players[a.target].name} is the next president.`);
      nextRound(g);
      return null;
    case 'execute:target': {
      if (!isPres) return 'Only the president can do that.';
      if (!targets(g).includes(a.target)) return 'Pick another living player.';
      const t = g.players[a.target];
      t.alive = false;
      say(g, `${p.name} executed ${t.name}.`, 'X');
      if (t.role === 'H') { win(g, 'L', `${t.name} was Hitler and has been executed. Liberals win.`); return null; }
      t.cleared = true;
      g.log.push({ round: g.round, text: `${t.name} was not Hitler.`, tone: '' });
      nextRound(g);
      return null;
    }
  }
  return 'That move is not available right now.';
}

// Everything one seat is allowed to know, and nothing more.
export function viewFor(g, seat) {
  const me = g.players[seat], over = g.phase === 'over', n = g.players.length;
  const others = r => g.players.map((q, i) => (q.role === r && i !== seat ? q.name : null)).filter(Boolean);
  const v = {
    step: g.step, round: g.round, phase: g.phase, seat, n,
    lib: g.lib, fas: g.fas, tracker: g.tracker, deck: g.deck.length, discard: g.discard.length,
    pres: g.pres, chan: g.chan, vetoRefused: g.vetoRefused, lastVote: g.lastVote,
    news: g.news, log: g.log, winner: g.winner, reason: g.reason,
    players: g.players.map((q, i) => ({
      name: q.name, alive: q.alive, cleared: q.cleared, investigated: q.investigated,
      limited: g.phase !== 'roles' && !over && q.alive && (i === g.lastChan || (i === g.lastPres && alive(g).length > 5)),
      done: g.phase === 'vote' ? i in g.votes : g.phase === 'roles' ? g.ready.includes(i) : false,
      role: over ? q.role : undefined,
    })),
    me: { role: me.role, inv: g.inv.filter(x => x.by === seat).map(x => ({ name: g.players[x.target].name, party: x.party })) },
  };
  if (me.role === 'F') v.me.team = others('F'), v.me.hitler = others('H')[0];
  if (me.role === 'H' && n <= 6) v.me.team = others('F');
  if (seat === g.pres && g.phase === 'nominate') v.options = eligible(g);
  if (seat === g.pres && ['investigate', 'special', 'execute'].includes(g.phase)) v.options = targets(g);
  if (seat === g.pres && g.phase === 'president') v.hand = g.hand;
  if (seat === g.pres && g.phase === 'peek') v.hand = g.deck.slice(0, 3);
  if (seat === g.chan && g.phase === 'chancellor') v.hand = g.hand;
  return v;
}
