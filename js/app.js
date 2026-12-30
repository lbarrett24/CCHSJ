import { Room, loadIdentity } from './net.js';
import { Host, cleanName } from './host.js';
import { track, MIN, MAX } from './engine.js';

const $ = s => document.querySelector(s), app = $('#app'), menu = $('#menu');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map(x => ALPHA[x % ALPHA.length]).join('');
const readCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

let id, room, host, view = null, status = 'home', code = '', name = store.get('sh.name') || '';
let hostPub = null, hostSeen = 0, joinedAt = 0, pending = null, lastAid = 0, timers = [], releaseLock = null;
let ui = { pick: null, cards: false, peeked: false, step: null, log: false, revote: false };

/* ---------- icons ---------- */
const svg = (b, inner) => `<svg viewBox="0 0 ${b} ${b}" aria-hidden="true">${inner}</svg>`;
const DOVE = svg(48, '<path fill="currentColor" d="M44 12c-3-3-8-3-10 1l-3 6C26 14 17 9 5 8c1 7 5 13 11 17-4 1-8 1-12 0 3 6 9 9 16 9l-5 8c9-1 18-6 21-15 1-4 1-7 2-9 1-3 3-5 6-6z"/><circle cx="38" cy="13" r="1.4" fill="var(--paper)"/>');
const SKULL = svg(48, '<path fill="currentColor" d="M24 4C13 4 6 11 6 21c0 6 3 10 7 13v6c0 2 1 4 4 4h14c3 0 4-2 4-4v-6c4-3 7-7 7-13C42 11 35 4 24 4z"/><g fill="var(--paper)"><circle cx="16.500" cy="22" r="4.500"/><circle cx="31.500" cy="22" r="4.500"/><path d="M24 27l3 6h-6z"/><path d="M19 38h2v6h-2zM27 38h2v6h-2z"/></g>');
const mark = t => (t === 'L' ? DOVE : SKULL);
const PARTY = { L: 'Liberal', F: 'Fascist', H: 'Hitler' };
const POWER = {
  peek: ['Peek', 'See the next three policies'], investigate: ['Investigate', 'See one player’s party'],
  special: ['Special election', 'Choose the next president'], execute: ['Execute', 'Remove one player'],
};

/* ---------- connection ---------- */
const link = () => `${location.origin}${location.pathname}#${code}`;
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 3200); }
const every = (ms, f) => timers.push(setInterval(f, ms));

// Only one tab may run a given room, or two copies of the game would fight.
async function lock(key) {
  if (!navigator.locks) return true;
  return new Promise(res => {
    navigator.locks.request(key, { ifAvailable: true }, l => {
      if (l) { res(true); return new Promise(r => { releaseLock = r; }); }
      res(false);
    });
  });
}
let visit = 0;
async function enter(asHost, c, n) {
  const mine = ++visit, gone = () => mine !== visit;
  code = c; name = n; store.set('sh.name', n); store.set('sh.last', c);
  history.replaceState(null, '', '#' + c);
  status = 'connecting'; view = null; hostPub = null; hostSeen = 0; joinedAt = Date.now(); render();
  id ||= await loadIdentity(localStorage);
  let got = false;
  for (let i = 0; i < 4 && !(got = await lock('sh.' + c)); i++) await new Promise(r => setTimeout(r, 400));
  if (gone()) { releaseLock?.(); releaseLock = null; return; }
  if (!got) { status = 'tab'; return render(); }
  room = new Room(id, asHost, { message: asHost ? (m, p) => host?.message(m, p) : fromHost, status: fresh => { if (fresh) (asHost ? host?.beat() : ping()); chrome(); } });
  if (asHost) {
    const s = Host.load(c) || Host.fresh(c, id, n);
    host = new Host(s, room, id, v => gotView(v));
    host.save();
  }
  await room.open(c);
  if (gone()) return;
  if (asHost) host.changed();
  else { every(4000, ping); every(1500, () => { if (pending) sendPending(); }); }
  every(1000, chrome);
  keepAwake();
}
function ping() {
  if (host || !room) return;
  if (!hostPub) return room.announce({ t: 'who' });
  room.secret(hostPub, null, { t: 'ping', name, v: view?.v });
}
function fromHost(m) {
  if (hostPub && m.pub !== hostPub) return;
  if (m.t === 'closed' && hostPub) { quit(); return toast('The host closed the room.'); }
  const first = !hostPub;
  if (m.t === 'host') { hostPub = m.pub; hostSeen = Date.now(); if (first) ping(); return chrome(); }
  if (!m.body || !hostPub) return;
  hostSeen = Date.now();
  if (m.body.kind === 'view') return gotView(m.body);
  if (m.body.kind === 'name') { quit(true); return toast('Someone here already has that name. Pick another.'); }
  if (m.body.kind === 'kicked') { quit(); return toast('The host removed you from the room.'); }
  if (status !== m.body.kind) { status = m.body.kind; view = null; hideSecret(); render(); }
}
function gotView(v) {
  if (view && v.v < view.v) return;
  const was = view; view = v; status = 'room';
  if (v.ack) lastAid = Math.max(lastAid, v.ack.aid);
  if (pending && v.ack?.aid >= pending.aid) { if (v.ack.err) toast(v.ack.err); pending = null; }
  const step = v.game ? v.game.step : null;
  if (step !== ui.step) {
    ui = { ...ui, step, pick: null, cards: false, revote: false, peeked: v.game?.phase === 'roles' && was?.game?.phase === 'roles' && ui.peeked };
    if (pending && pending.step !== step) pending = null;
    if (step !== null && myTurn(v.game) && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(60);
    if (was) scrollTo({ top: 0, behavior: 'instant' });
  }
  if (!v.game || v.game.phase === 'over') hideSecret();
  render();
}
function move(a) {
  if (pending) return;
  const step = view.game.step;
  if (host) { const e = host.myMove(a, step); if (e) toast(e); return; }
  lastAid = Math.max(lastAid + 1, Date.now());
  pending = { aid: lastAid, step, a };
  sendPending(); render();
}
const sendPending = () => { if (hostPub) room.secret(hostPub, null, { t: 'act', ...pending }); };
function quit(keepCode) {
  visit++;
  timers.forEach(clearInterval); timers = [];
  const r = room; if (r) setTimeout(() => r.close(), 400);
  if (host) clearInterval(host.timer);
  releaseLock?.(); releaseLock = null;
  room = host = view = pending = hostPub = null; status = 'home';
  hideSecret(); menu.close();
  if (!keepCode) { code = ''; history.replaceState(null, '', location.pathname); }
  render();
}
let wake;
async function keepAwake() { try { if (room && document.visibilityState === 'visible' && (!wake || wake.released)) wake = await navigator.wakeLock?.request('screen'); } catch { /* unsupported */ } }

/* ---------- secret peek: hold to show, release to hide ---------- */
const secret = $('#secret'), hold = $('#hold');
let holder = null;
function secretHTML(what) {
  const g = view.game, m = g.me, rows = [];
  if (what === 'inv') { const x = m.inv.at(-1); return `<b>${h(x.name)}</b><p>Party: ${PARTY[x.party]}</p><p>Only you can see this.</p>`; }
  if (m.role === 'L') rows.push('You are on the liberal team.', 'You do not know anyone else’s role.');
  else if (m.role === 'H') rows.push('You are on the fascist team.', m.team ? `Your fascist: ${m.team.map(h).join(', ')}` : 'You do not know who the fascists are.');
  else rows.push(m.team.length ? `With: ${m.team.map(h).join(', ')}` : 'You are the only other fascist.', `Hitler: ${h(m.hitler)}`);
  for (const x of m.inv) rows.push(`You checked ${h(x.name)}: ${PARTY[x.party]}`);
  return `<b>${PARTY[m.role]}</b>` + rows.map(r => `<p>${r}</p>`).join('');
}
function showSecret(btn) {
  if (!view?.game) return;
  holder = btn; secret.innerHTML = secretHTML(btn.dataset.hold || 'role'); secret.hidden = false;
  btn.classList.add('held');
  if (view.game.phase === 'roles' && !ui.peeked) ui.peeked = true;
}
function hideSecret() {
  const was = holder; holder = null;
  secret.hidden = true; secret.textContent = '';
  if (was) { was.classList.remove('held'); render(); }
}
const holdBtn = t => t.closest?.('#hold,[data-hold]');
addEventListener('pointerdown', e => { const b = holdBtn(e.target); if (b && e.button === 0) { e.preventDefault(); showSecret(b); } });
for (const ev of ['pointerup', 'pointercancel', 'blur', 'pagehide']) addEventListener(ev, () => holder && hideSecret());
addEventListener('keydown', e => { const b = holdBtn(e.target); if (b && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); if (!e.repeat) showSecret(b); } });
addEventListener('keyup', () => holder && hideSecret());
addEventListener('contextmenu', e => { if (holdBtn(e.target)) e.preventDefault(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (holder) hideSecret(); if (ui.cards) { ui.cards = false; render(); } return; }
  room?.wake(); ping(); host?.beat(); keepAwake();
});
addEventListener('online', () => room?.wake());

/* ---------- screens ---------- */
const myTurn = g => {
  if (!g || !g.players[g.seat].alive || g.phase === 'over') return false;
  if (g.phase === 'roles' || g.phase === 'vote') return !g.players[g.seat].done;
  return g.seat === (g.phase === 'chancellor' ? g.chan : g.pres);
};
const list = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1));
const btn = (act, label, cls = '', attrs = '') => `<button type="button" data-act="${act}" class="${cls}" ${attrs}>${label}</button>`;

function homeHTML() {
  const last = store.get('sh.last'), mineToo = last && Host.load(last);
  const invited = code.length === 6;
  return `<main class="home">
    <header><div class="envelope" aria-hidden="true"><i></i><i></i><i></i></div><h1>Secret Hitler</h1><p>For 5 to 10 players, each on their own phone or computer.</p></header>
    <form id="joinform" class="sheet">
      <label for="name">Your name</label>
      <input id="name" maxlength="14" autocomplete="nickname" value="${h(name)}" placeholder="What your friends call you" required>
      ${invited ? `<button class="main" type="submit">Join room ${h(code)}</button>${btn('forget', 'Use a different room', 'plain')}`
      : `${btn('create', 'Start a new room', 'main')}
        <div class="or"><span>or join a friend’s room</span></div>
        <label for="code">Room code</label>
        <div class="row"><input id="code" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="6 characters"><button type="submit">Join</button></div>
        ${last ? btn('rejoin', `Go back to room ${h(last)}${mineToo ? ' (you host)' : ''}`, 'plain') : ''}`}
    </form>${credits}</main>`;
}
const credits = `<footer>An unofficial adaptation of <a href="https://www.secrethitler.com" target="_blank" rel="noopener">Secret Hitler</a> by Mike Boxleiter, Tommy Maranges, Max Temkin and Mac Schubert, used under <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a>. Free and non-commercial.</footer>`;

function waitHTML() {
  const T = {
    connecting: ['Connecting…', `Looking for room ${h(code)}.`],
    waiting: ['A game is in progress', 'If you were playing, ask the host to give you your seat back. Otherwise you will join when the next game starts.'],
    full: ['This room is full', `It already has ${MAX} players. You will join if a seat opens.`],
    tab: ['Already open in another tab', 'This room is open in another tab in this browser. Use that one, or close it and reload this page.'],
  }[status];
  const slow = status === 'connecting' && Date.now() - joinedAt > 9000;
  return `<main class="home"><section class="sheet center"><h2>${T[0]}</h2><p>${T[1]}</p>${slow ? `<p>${room?.up ? 'No answer from that room yet. Check the code, and make sure the host has the game open on their screen.' : 'Can’t reach the game relays. Check your internet connection, or try another network.'}</p>` : ''}${btn('leave', 'Back', 'plain')}</section></main>`;
}

const topbar = () => `<div class="top"><button type="button" data-act="menu" class="room" aria-label="Room ${h(code)}, invite and menu"><i id="dot"></i><span>Room</span> <b>${h(code)}</b></button>${btn('menu', 'Menu', 'small')}</div><div id="link"></div>`;

function lobbyHTML() {
  const s = view.seats, need = MIN - s.length;
  return `<div class="lobby"><section class="invite sheet"><h2>Invite your friends</h2>
      <div class="qr">${qr()}</div>
      <p class="bigcode">${h(code)}</p>
      ${btn('share', 'Share invite link', 'main')}
      <p>They can also scan this, or enter the code on the home page.</p></section>
    <section><h2>${s.length} of ${MAX} players</h2>
      <p>${host ? 'Put players in the order you’re sitting. Turns go down this list.' : 'Turns go down this list.'}</p>
      <ol class="seats">${s.map((p, i) => `<li><span class="nm">${h(p.name)}${i === view.seat ? ' <em>you</em>' : ''}${i === view.host ? ' <em>host</em>' : ''}${p.online ? '' : ' <em>away</em>'}</span>${host ? `<span class="ctl">
        ${btn('up', '↑', 'small', `data-i="${i}" aria-label="Move ${h(p.name)} up" ${i ? '' : 'disabled'}`)}
        ${btn('down', '↓', 'small', `data-i="${i}" aria-label="Move ${h(p.name)} down" ${i < s.length - 1 ? '' : 'disabled'}`)}
        ${btn('kick', '×', 'small', `data-i="${i}" aria-label="Remove ${h(p.name)}" ${i === view.host ? 'disabled' : ''}`)}</span>` : ''}</li>`).join('')}</ol>
      ${host ? `${btn('start', need > 0 ? `Waiting for ${need} more` : `Start with ${s.length} players`, 'main', need > 0 ? 'disabled' : '')}${s.length > 2 ? btn('mix', 'Shuffle the order', 'plain') : ''}`
      : `<p class="note">${need > 0 ? `Waiting for ${need} more.` : `Waiting for ${h(s[view.host]?.name)} to start the game.`}</p>`}
    </section></div>`;
}
let qrCache = {};
function qr() {
  if (qrCache.code !== code) { const q = window.qrcode(0, 'M'); q.addData(link()); q.make(); qrCache = { code, svg: q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) }; }
  return qrCache.svg;
}

const cardHTML = (c, i, pickable) => `<button type="button" class="policy ${c} ${ui.pick === i ? 'on' : ''}" ${pickable ? `data-act="pick" data-i="${i}" aria-pressed="${ui.pick === i}"` : 'disabled'}>${mark(c)}<b>${PARTY[c]}</b></button>`;
function handHTML(g, pickable) {
  if (!ui.cards) return `<div class="hand">${g.hand.map(() => '<div class="policy back"></div>').join('')}</div>${btn('cards', 'Show the policies', 'main')}`;
  return `<div class="hand">${g.hand.map((c, i) => cardHTML(c, i, pickable)).join('')}</div>`;
}
const pickList = g => `<div class="picks">${g.options.map(i => btn('pick', h(g.players[i].name), ui.pick === i ? 'on' : '', `data-i="${i}" aria-pressed="${ui.pick === i}"`)).join('')}</div>`;
const confirmBtn = (act, label, idle) => btn(act, ui.pick === null ? idle : label, 'main', ui.pick === null || pending ? 'disabled' : '');

function actionHTML(g) {
  const nm = i => h(g.players[i]?.name), P = nm(g.pres), C = nm(g.chan), mine = myTurn(g), picked = ui.pick !== null ? nm(ui.pick) : '';
  const dead = !g.players[g.seat].alive;
  const waitFor = who => {
    const away = view.seats[who]?.online === false;
    return away ? `<p>${nm(who)} looks away from the game. Give them a nudge.</p>` : '';
  };
  let t = '', b = '';
  switch (g.phase) {
    case 'roles': {
      const left = g.players.filter(p => !p.done).map(p => h(p.name));
      if (mine) { t = 'Check your role'; b = `<p>Shield your screen, then press and hold the button at the bottom. Let go to hide it. You can check again at any time.</p>${btn('ready', ui.peeked ? 'I know my role' : 'Check your role first', 'main', ui.peeked && !pending ? '' : 'disabled')}`; }
      else { t = 'Waiting for everyone'; b = `<p>${list(left)} still need${left.length === 1 ? 's' : ''} to check their role.</p>`; }
      break;
    }
    case 'nominate':
      if (mine) { t = 'Choose your chancellor'; b = `<p>You are the president. Talk it over, then nominate someone.</p>${pickList(g)}${confirmBtn('nominate', `Nominate ${picked}`, 'Pick a player')}`; }
      else { t = `${P} is choosing a chancellor`; b = `<p>${P} is the president this round.</p>${waitFor(g.pres)}`; }
      break;
    case 'vote': {
      const left = g.players.filter(p => p.alive && !p.done).map(p => h(p.name));
      t = `Vote on ${P} and ${C}`;
      const duo = `<div class="duo"><span>President<b>${P}</b></span><span>Chancellor<b>${C}</b></span></div>`;
      if (dead) b = duo + `<p>Waiting for ${list(left)}.</p>`;
      else if (mine || ui.revote) b = duo + `<div class="ballot">${btn('vote', '<b>Ja!</b>Yes', '', `data-ja="1" ${pending ? 'disabled' : ''}`)}${btn('vote', '<b>Nein!</b>No', '', `data-ja="" ${pending ? 'disabled' : ''}`)}</div><p>Nobody sees any vote until everyone has voted.</p>`;
      else b = duo + `<p>Your vote is in. Waiting for ${list(left)}.</p>${btn('revote', 'Change my vote', 'plain')}`;
      break;
    }
    case 'president':
      if (mine) { t = 'Discard one policy'; b = `<p>The other two go to ${C}. Don’t let anyone see.</p>${handHTML(g, true)}${ui.cards ? confirmBtn('discard', 'Discard this policy', 'Pick one to discard') + btn('cards', 'Hide the policies', 'plain') : ''}`; }
      else { t = `${P} is discarding a policy`; b = `<p>Then ${C} will choose which of the last two to enact.</p>${waitFor(g.pres)}`; }
      break;
    case 'chancellor':
      if (mine) { t = 'Enact one policy'; b = `<p>${g.vetoRefused ? `${P} refused the veto. You must enact one.` : 'The other one is discarded face down.'}</p>${handHTML(g, true)}${ui.cards ? confirmBtn('enact', 'Enact this policy', 'Pick one to enact') + btn('cards', 'Hide the policies', 'plain') : ''}${g.fas === 5 && !g.vetoRefused ? btn('veto', 'Ask to veto both', '', pending ? 'disabled' : '') : ''}`; }
      else { t = `${C} is enacting a policy`; b = waitFor(g.chan); }
      break;
    case 'veto':
      if (mine) { t = `${C} wants to veto`; b = `<p>If you agree, both policies are discarded and the government counts as failed.</p><div class="pair">${btn('agree', 'Agree to veto', 'main', pending ? 'disabled' : '')}${btn('refuse', 'Refuse', '', pending ? 'disabled' : '')}</div>`; }
      else { t = `${P} is deciding on a veto`; b = `<p>${C} asked to discard both policies.</p>${waitFor(g.pres)}`; }
      break;
    case 'peek':
      if (mine) { t = 'Look at the next three policies'; b = `<p>They will be drawn in this order. You can tell the truth about them, or lie.</p>${handHTML(g, false)}${ui.cards ? btn('done', 'Done', 'main', pending ? 'disabled' : '') : ''}`; }
      else { t = `${P} is looking at the next three policies`; b = waitFor(g.pres); }
      break;
    case 'investigate':
      if (mine) { t = 'Investigate a player'; b = `<p>You will see their party, but not whether they are Hitler.</p>${pickList(g)}${confirmBtn('target', `Investigate ${picked}`, 'Pick a player')}`; }
      else { t = `${P} is choosing someone to investigate`; b = waitFor(g.pres); }
      break;
    case 'investigated':
      if (mine) { t = 'Your investigation'; b = `<p>Shield your screen, then hold to see the party of ${h(g.me.inv.at(-1).name)}. It stays in your role check for later.</p><button type="button" data-hold="inv" class="holdbtn">Hold to see the result</button>${btn('done', 'Continue', 'main', pending ? 'disabled' : '')}`; }
      else { t = `${P} is reading a party card`; b = waitFor(g.pres); }
      break;
    case 'special':
      if (mine) { t = 'Choose the next president'; b = `<p>Pick anyone. After their turn, the order goes back to normal.</p>${pickList(g)}${confirmBtn('target', `Make ${picked} president`, 'Pick a player')}`; }
      else { t = `${P} is choosing the next president`; b = waitFor(g.pres); }
      break;
    case 'execute':
      if (mine) { t = 'Execute a player'; b = `<p>They are out of the game. If they are Hitler, liberals win.</p>${pickList(g)}${confirmBtn('target', `Execute ${picked}`, 'Pick a player')}`; }
      else { t = `${P} is choosing someone to execute`; b = waitFor(g.pres); }
      break;
    case 'over':
      t = g.winner === 'L' ? 'Liberals win' : 'Fascists win';
      b = `<p>${h(g.reason)}</p>${host ? btn('again', 'Play again', 'main') : `<p>Waiting for ${h(view.seats[view.host]?.name)} to start another game.</p>`}`;
  }
  const news = g.news && !['roles', 'over'].includes(g.phase) && g.phase !== 'vote' ? `<p class="news">${h(g.news.text)}</p>` : '';
  return `${news}<section class="action ${g.phase === 'over' ? 'won ' + g.winner : mine ? 'mine' : ''}">${dead && g.phase !== 'over' ? '<p class="out">You’re out. Keep quiet and enjoy the show.</p>' : ''}<h2>${t}</h2>${b}${pending ? '<p class="sending">Sending…</p>' : ''}</section>`;
}

function boardHTML(g) {
  const tr = track(g.n);
  const slot = (side, i, n, label, extra = '') => `<li class="${i < n ? 'full' : ''} ${extra}">${i < n ? mark(side) : `<span>${label}</span>`}</li>`;
  return `<section class="board"><div class="track lib"><h3>Liberal policies <b>${g.lib} of 5</b></h3><ol>${[0, 1, 2, 3, 4].map(i => slot('L', i, g.lib, i === 4 ? 'Win' : '')).join('')}</ol></div>
    <div class="track fas"><h3>Fascist policies <b>${g.fas} of 6</b></h3><ol>${tr.map((p, i) => slot('F', i, g.fas, i === 5 ? 'Win' : p ? POWER[p][0] : '')).join('')}</ol>
    ${g.fas >= 3 && g.phase !== 'over' ? `<p>Fascists win if Hitler is elected chancellor.${g.fas === 5 ? ' Vetoes are allowed.' : ''}</p>` : ''}</div>
    <div class="meta"><div>Failed governments <span class="dots" role="img" aria-label="${g.tracker} of 3">${[0, 1, 2].map(i => `<i class="${i < g.tracker ? 'on' : ''}"></i>`).join('')}</span></div><div>Draw pile <b>${g.deck}</b></div><div>Discards <b>${g.discard}</b></div></div></section>`;
}
function playersHTML(g) {
  const lv = g.phase !== 'vote' && g.phase !== 'roles' && g.lastVote;
  return `<section class="players"><h3>Players${lv ? ' and last vote' : ''}</h3><ol>${g.players.map((p, i) => {
    const tags = [];
    if (g.phase === 'over') tags.push(`<em class="r${p.role}">${PARTY[p.role]}</em>`);
    else if (g.phase !== 'roles') {
      if (i === g.pres) tags.push('<em class="pres">President</em>');
      if (i === g.chan) tags.push('<em class="chan">Chancellor</em>');
    }
    if (!p.alive) tags.push('<em>Executed</em>');
    else {
      if (p.limited && i !== g.pres && i !== g.chan) tags.push('<em>Term limited</em>');
      if (p.cleared && g.phase !== 'over') tags.push('<em>Not Hitler</em>');
    }
    if (view.seats[i]?.online === false) tags.push('<em>Away</em>');
    let end = '';
    if (lv && i in lv.votes) end = `<span class="v ${lv.votes[i] ? 'ja' : 'nein'}">${lv.votes[i] ? 'Ja' : 'Nein'}</span>`;
    else if (['vote', 'roles'].includes(g.phase) && p.alive) end = `<span class="v">${p.done ? (g.phase === 'vote' ? 'Voted' : 'Ready') : '…'}</span>`;
    return `<li class="${p.alive ? '' : 'dead'} ${i === g.pres && g.phase !== 'roles' && g.phase !== 'over' ? 'cur' : ''}"><span class="nm">${h(p.name)}${i === g.seat ? ' <small>(you)</small>' : ''}</span><span class="tags">${tags.join('')}</span>${end}</li>`;
  }).join('')}</ol></section>`;
}
const logHTML = g => (g.log.length ? `<details id="log" ${ui.log ? 'open' : ''}><summary>What has happened so far</summary><ol>${[...g.log].reverse().map(l => `<li><span>${l.round || ''}</span>${h(l.text)}</li>`).join('')}</ol></details>` : '');
const adminHTML = () => (view.game && host ? view.admin.waiting : []).map(w => {
  const guess = view.seats.findIndex(s => s.name.toLowerCase() === w.name.toLowerCase());
  return `<section class="knock"><p><b>${h(w.name)}</b> is waiting to get in. If they switched device or lost their page, give them their seat. They will see that player’s role.</p><div class="row"><select id="seat-${h(w.pid)}" aria-label="Seat for ${h(w.name)}"><option value="">Choose a seat</option>${view.seats.map((s, i) => (i === view.host ? '' : `<option value="${i}" ${i === guess ? 'selected' : ''}>${h(s.name)}${s.online ? '' : ' (away)'}</option>`)).join('')}</select>${btn('seat', 'Give seat', '', `data-pid="${h(w.pid)}"`)}</div></section>`;
}).join('');

/* ---------- rendering: only touch the parts that changed ---------- */
const drawn = new WeakMap();
function put(el, html) {
  if (!el || drawn.get(el) === html) return;
  const f = el.contains(document.activeElement) ? document.activeElement : null;
  const key = f && (f.id ? '#' + CSS.escape(f.id) : f.dataset.act ? `[data-act="${f.dataset.act}"]${f.dataset.i ? `[data-i="${f.dataset.i}"]` : ''}` : null);
  const val = f && 'value' in f && f.tagName !== 'BUTTON' ? f.value : null;
  el.innerHTML = html; drawn.set(el, html);
  const again = key && el.querySelector(key);
  if (again) { if (val !== null) again.value = val; again.focus({ preventScroll: true }); }
}
function render() {
  // Replacing a button under someone's finger would end their peek, so wait for release.
  if (holder && holder !== hold) return;
  const g = status === 'room' ? view?.game : null;
  document.body.className = g ? 'playing' : '';
  $('#bar').hidden = !g || g.phase === 'over';
  if (status === 'home') put(app, homeHTML());
  else if (status !== 'room') put(app, waitHTML());
  else {
   
    put(app, g ? `${topbar()}<main class="game"><div id="left"><div id="admin"></div><div id="action"></div><div id="players"></div></div><div id="right"><div id="board"></div><div id="logbox"></div></div></main>` : `${topbar()}<main id="lobby"></main>`);
    if (g) { put($('#admin'), adminHTML()); put($('#action'), actionHTML(g)); put($('#players'), playersHTML(g)); put($('#board'), boardHTML(g)); put($('#logbox'), logHTML(g)); }
    else put($('#lobby'), lobbyHTML());
  }
  document.title = g && myTurn(g) ? 'Your turn · Secret Hitler' : 'Secret Hitler';
  chrome();
}
function chrome() {
  if (status === 'connecting') { if (!holder) put(app, waitHTML()); return; }
  if (status !== 'room' || !room) return;
  const lost = !room.up, gone = !host && Date.now() - hostSeen > 14000;
  const dot = $('#dot'); if (dot) dot.className = lost || gone ? 'bad' : 'good';
  const hostName = h(view.seats[view.host]?.name);
  put($('#link'), lost ? '<p class="lost">Reconnecting… Your game is saved.</p>' : gone ? `<p class="lost">Waiting for ${hostName}’s device. The game runs there, so it needs to stay open.</p>` : '');
  const r = $('#relays'); if (r) r.textContent = `${room.up} of ${room.relays.length} connected`;
}

const RULES = n => {
  const tr = track(n);
  return `<details><summary>How to play</summary><div class="rules">
  <p><b>Teams.</b> Most players are liberals. The rest are fascists, and one of them is Hitler. Fascists know each other and Hitler. With 7 or more players, Hitler does not know who the fascists are.</p>
  <p><b>Liberals win</b> by enacting five liberal policies or executing Hitler.</p>
  <p><b>Fascists win</b> by enacting six fascist policies, or by electing Hitler chancellor once three fascist policies are in place.</p>
  <p><b>Each round,</b> the president nominates a chancellor and everyone votes. A tie fails. If elected, the president draws three policies and discards one, and the chancellor enacts one of the other two.</p>
  <p><b>Failed governments.</b> After three in a row, the top policy is enacted automatically.</p>
  <p><b>Term limits.</b> The last elected president and chancellor can’t be the next chancellor. With five or fewer players alive, only the last chancellor is limited.</p>
  <p><b>Lying is allowed.</b> You can say anything about the policies you saw. Never show anyone your screen.</p>
  <p><b>Presidential powers with ${n} players:</b></p><ul>${tr.map((p, i) => (p ? `<li>Fascist policy ${i + 1}: ${POWER[p][1].toLowerCase()}</li>` : '')).join('')}</ul>
  <p>After five fascist policies, the president and chancellor can agree to veto both policies.</p></div></details>`;
};
function openMenu() {
  const g = view?.game;
  menu.innerHTML = `<div class="mh"><h2>Room ${h(code)}</h2>${btn('close', 'Close', 'small')}</div>
    ${g ? `<div class="qr">${qr()}</div>` : ''}${btn('share', 'Share invite link', 'main')}
    ${RULES(g ? g.n : Math.max(MIN, view?.seats.length || MIN))}
    <details><summary>Connection</summary><div class="rules"><p>Relays: <b id="relays"></b></p><p>${host ? 'This device runs the game. Keep this page open and the screen on. If it reloads, the game picks up where it left off.' : 'The game runs on the host’s device. If you reload this page, you get your seat back.'}</p></div></details>
    ${host && g ? btn('again', 'End this game, back to lobby') : ''}
    ${btn('leave', host ? 'Close the room' : 'Leave the room', 'danger')}${credits}`;
  menu.showModal(); chrome();
}
async function share() {
  const url = link();
  if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({ title: 'Secret Hitler', text: `Join my Secret Hitler room: ${code}`, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('Invite link copied.'); } catch { prompt('Copy this link:', url); }
}
const needName = () => { const n = cleanName($('#name').value); if (!n) { $('#name').focus(); toast('Enter your name first.'); } return n; };
function begin(c) { const n = needName(); if (n) enter(!!Host.load(c), c, n); }

/* ---------- input ---------- */
const actions = {
  create() {
    const n = needName(); if (!n) return;
    for (const k of Object.keys(localStorage)) if (k.startsWith('sh.host.') && k !== 'sh.host.' + store.get('sh.last')) localStorage.removeItem(k);
    enter(true, newCode(), n);
  },
  rejoin() { begin(store.get('sh.last')); },
  forget() { name = $('#name').value; code = ''; history.replaceState(null, '', location.pathname); render(); },
  menu: openMenu, close() { menu.close(); }, share,
  async leave() {
    if (host) { if (!confirm('Close the room for everyone? The game will be lost.')) return; await host.shut(); store.set('sh.last', ''); }
    else if (view) { if (view.game && !confirm('Leave the room? Your seat is kept until this game ends.')) return; if (hostPub) await room.secret(hostPub, null, { t: 'leave' }); if (!view?.game) store.set('sh.last', ''); }
    quit();
  },
  start() { const e = host.start(); if (e) toast(e); },
  again() { if (view.game?.phase !== 'over' && !confirm('End this game for everyone and go back to the lobby?')) return; menu.close(); host.toLobby(); },
  up(d) { host.move(+d.i, -1); }, down(d) { host.move(+d.i, 1); }, mix() { host.mix(); },
  kick(d) { if (confirm(`Remove ${view.seats[d.i].name}?`)) host.kick(+d.i); },
  seat(d) { const v = $('#seat-' + CSS.escape(d.pid)).value; if (v === '') return toast('Choose a seat first.'); const e = host.handOver(d.pid, +v); if (e) toast(e); },
  pick(d) { ui.pick = ui.pick === +d.i ? null : +d.i; render(); },
  cards() { ui.cards = !ui.cards; ui.pick = null; render(); },
  revote() { ui.revote = true; render(); },
  ready() { move({ type: 'ready' }); },
  vote(d) { ui.revote = false; move({ type: 'vote', ja: !!d.ja }); },
  nominate() { move({ type: 'nominate', target: ui.pick }); },
  target() { move({ type: 'target', target: ui.pick }); },
  discard() { move({ type: 'discard', card: ui.pick }); },
  enact() { move({ type: 'enact', card: ui.pick }); },
  veto() { move({ type: 'veto' }); }, agree() { move({ type: 'answer', agree: true }); }, refuse() { move({ type: 'answer', agree: false }); },
  done() { move({ type: 'done' }); },
};
document.addEventListener('click', e => {
  if (e.target === menu) return menu.close();
  const b = e.target.closest('[data-act]'); if (b && !b.disabled) actions[b.dataset.act](b.dataset);
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const c = code.length === 6 ? code : readCode($('#code').value);
  if (c.length !== 6) { $('#code').focus(); return toast('Enter the 6-character room code.'); }
  begin(c);
});
document.addEventListener('toggle', e => { if (e.target.id === 'log') { ui.log = e.target.open; if (view?.game) drawn.set($('#logbox'), logHTML(view.game)); } }, true);
addEventListener('hashchange', () => { const c = readCode(location.hash); if (c && c !== code) location.reload(); });

code = readCode(location.hash);
if (!window.isSecureContext || !crypto.subtle) app.innerHTML = '<main class="home"><section class="sheet"><h2>Open this page over https</h2><p>The game encrypts secret roles, which browsers only allow on secure pages.</p></section></main>';
else if (code.length === 6 && code === store.get('sh.last') && cleanName(name)) enter(!!Host.load(code), code, cleanName(name));
else render();
