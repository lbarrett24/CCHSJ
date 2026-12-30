// The host's browser is the game server: it owns the room, the rules and the secrets.
import { newGame, act, viewFor, shuffle, MIN, MAX } from './engine.js';
const AWAY = 15000;
export const cleanName = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 14);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export class Host {
  constructor(state, room, me, onView) {
    Object.assign(this, { s: state, room, me, onView, seen: new Map(), waiting: new Map(), lastBeat: 0 });
    this.timer = setInterval(() => this.tick(), 2500);
  }
  static load(code) { try { return JSON.parse(localStorage.getItem('sh.host.' + code)); } catch { return null; } }
  static fresh(code, me, name) { return { code, v: 1, seats: [{ pid: me.pid, pub: me.pub, name }], kicked: [], acks: {}, game: null }; }
  save() { localStorage.setItem('sh.host.' + this.s.code, JSON.stringify(this.s)); }
  online(pid) { return pid === this.me.pid || Date.now() - (this.seen.get(pid) || 0) < AWAY; }

  view(pid) {
    const s = this.s, seat = s.seats.findIndex(x => x.pid === pid);
    const v = { kind: 'view', v: s.v, code: s.code, seat, ack: s.acks[pid], host: s.seats.findIndex(x => x.pid === this.me.pid),
      seats: s.seats.map(x => ({ name: x.name, online: this.online(x.pid) })), game: s.game && viewFor(s.game, seat) };
    if (pid === this.me.pid) v.admin = { waiting: [...this.waiting].map(([id, w]) => ({ pid: id, name: w.name })) };
    return v;
  }
  changed() {
    this.s.v++; this.save();
    this.onView(this.view(this.me.pid));
    for (const x of this.s.seats) if (x.pid !== this.me.pid) this.push(x);
    this.beat();
  }
  push(x) { return this.room.secret(x.pub, x.pid, this.view(x.pid)); }
  beat() { this.lastBeat = Date.now(); return this.room.announce({ t: 'host' }); }
  presence() {
    const now = this.s.seats.map(x => +this.online(x.pid)).join('');
    if (now !== this.lastPresence) { this.lastPresence = now; this.changed(); return true; }
  }
  tick() {
    for (const [id, w] of this.waiting) if (Date.now() - w.at > AWAY) { this.waiting.delete(id); this.lastPresence = null; }
    if (!this.presence() && Date.now() - this.lastBeat > 2300) this.beat();
  }
  reply(pub, pid, kind) { return this.room.secret(pub, pid, { kind }); }

  message(m, pid) {
    if (m.t === 'who') { if (Date.now() - this.lastBeat > 400) this.beat(); return; }
    if (!m.body || pid === this.me.pid) return;
    const b = m.body, s = this.s, seat = s.seats.findIndex(x => x.pid === pid);
    if (seat < 0) return b.t === 'ping' && this.knock(m.pub, pid, cleanName(b.name));
    this.seen.set(pid, Date.now());
    if (b.t === 'leave') {
      if (s.game) this.seen.delete(pid); else s.seats.splice(seat, 1);
      return this.changed();
    }
    if (b.t === 'act') {
      const last = s.acks[pid]?.aid || 0;
      if (!(Number.isSafeInteger(b.aid) && b.aid > last)) return b.aid === last ? this.push(s.seats[seat]) : undefined;
      s.acks[pid] = { aid: b.aid, err: this.play(seat, b) };
      return this.changed();
    }
    if (b.t === 'ping') {
      if (this.presence()) return;
      if (b.v !== s.v) this.push(s.seats[seat]);
      if (Date.now() - this.lastBeat > 2300) this.beat();
    }
  }
  play(seat, b) {
    const g = this.s.game;
    if (!g) return 'The game has not started.';
    if (b.step !== g.step) return 'The game already moved on.';
    return act(g, seat, b.a || {});
  }
  knock(pub, pid, name) {
    const s = this.s;
    if (s.kicked.includes(pid)) return this.reply(pub, pid, 'kicked');
    if (!name) return;
    if (s.game) {
      const isNew = !this.waiting.has(pid);
      this.waiting.set(pid, { pub, name, at: Date.now() });
      if (isNew) this.changed();
      return this.reply(pub, pid, 'waiting');
    }
    const twin = s.seats.findIndex(x => same(x.name, name));
    if (twin >= 0 && this.online(s.seats[twin].pid)) return this.reply(pub, pid, 'name');
    if (twin < 0 && s.seats.length >= MAX) return this.reply(pub, pid, 'full');
    this.seen.set(pid, Date.now());
    if (twin >= 0) s.seats[twin] = { pid, pub, name }; else s.seats.push({ pid, pub, name });
    this.changed();
  }

  // Host-only controls
  myMove(a, step) { const e = this.play(this.s.seats.findIndex(x => x.pid === this.me.pid), { a, step }); if (!e) this.changed(); return e; }
  start() {
    if (this.s.seats.length < MIN) return `You need at least ${MIN} players.`;
    this.s.game = newGame(this.s.seats.map(x => x.name)); this.changed();
  }
  toLobby() { this.s.game = null; this.waiting.clear(); this.changed(); }
  move(i, d) { const a = this.s.seats, j = i + d; if (this.s.game || !a[i] || !a[j]) return; [a[i], a[j]] = [a[j], a[i]]; this.changed(); }
  mix() { if (!this.s.game) { this.s.seats = shuffle(this.s.seats); this.changed(); } }
  kick(i) {
    const x = this.s.seats[i]; if (this.s.game || !x || x.pid === this.me.pid) return;
    this.s.kicked.push(x.pid); this.s.seats.splice(i, 1); this.reply(x.pub, x.pid, 'kicked'); this.changed();
  }
  handOver(pid, i) {
    const w = this.waiting.get(pid), x = this.s.seats[i];
    if (!w || !x || x.pid === this.me.pid) return 'They are no longer waiting.';
    this.s.seats[i] = { pid, pub: w.pub, name: x.name };
    this.waiting.delete(pid); this.seen.set(pid, Date.now()); this.changed();
  }
  async shut() { clearInterval(this.timer); localStorage.removeItem('sh.host.' + this.s.code); await this.room.announce({ t: 'closed' }); }
}
