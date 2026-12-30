// Transport: a tiny MQTT 3.1.1 (QoS 0) client over WebSocket, plus end-to-end encryption.
import { RELAYS } from './config.js';
const enc = new TextEncoder(), dec = new TextDecoder();
const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const str = s => { const b = enc.encode(s); return cat([b.length >> 8, b.length & 255], b); };
const packet = (head, body) => { const l = []; let n = body.length; do { let b = n & 127; n >>= 7; if (n) b |= 128; l.push(b); } while (n); return cat([head], l, body); };
export const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const randomHex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(x => x.toString(16).padStart(2, '0')).join('');

class Relay {
  constructor(url, topics, onMessage, onStatus) {
    Object.assign(this, { url, topics, onMessage, onStatus, up: false, tries: 0, dead: false });
    this.timer = setInterval(() => this.tick(), 4000);
    this.open();
  }
  open() {
    if (this.dead) return;
    clearTimeout(this.retry);
    this.drop();
    this.born = this.heard = Date.now(); this.buf = new Uint8Array(0);
    let ws;
    try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch { return this.later(); }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(packet(0x10, cat(str('MQTT'), [4, 2, 0, 40], str('sh' + randomHex(9)))));
    ws.onmessage = e => { this.heard = Date.now(); this.buf = cat(this.buf, new Uint8Array(e.data)); this.parse(); };
    ws.onclose = () => { this.drop(); this.later(); };
  }
  drop() {
    const ws = this.ws; this.ws = null;
    if (ws) { ws.onopen = ws.onmessage = ws.onclose = null; try { ws.close(); } catch { /* already closed */ } }
    if (this.up) { this.up = false; this.onStatus(); }
  }
  later() { clearTimeout(this.retry); if (!this.dead) this.retry = setTimeout(() => this.open(), Math.min(15000, 800 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6)); }
  parse() {
    for (;;) {
      const b = this.buf; let i = 1, len = 0, shift = 0, x;
      do { if (i >= b.length) return; x = b[i++]; len += (x & 127) * 2 ** shift; shift += 7; } while (x & 128 && shift < 28);
      if (b.length < i + len) return;
      const type = b[0] >> 4, body = b.slice(i, i + len);
      this.buf = b.slice(i + len);
      if (type === 2) {
        if (body[1] !== 0) { this.drop(); return this.later(); }
        this.ws.send(packet(0x82, cat([0, 1], ...this.topics.map(t => cat(str(t), [0])))));
      } else if (type === 9) { this.up = true; this.tries = 0; this.onStatus(true); }
      else if (type === 3) {
        const tl = body[0] << 8 | body[1];
        this.onMessage(dec.decode(body.slice(2, 2 + tl)), body.slice(2 + tl + (b[0] & 6 ? 2 : 0)));
      }
      if (!this.ws) return;
    }
  }
  tick() {
    if (!this.ws) return;
    const quiet = Date.now() - this.heard;
    if (quiet > 22000 || (!this.up && Date.now() - this.born > 12000)) { this.drop(); return this.later(); }
    if (this.up && quiet > 8000) this.ping();
  }
  ping() { if (this.ws?.readyState === 1) this.ws.send(Uint8Array.of(0xC0, 0)); }
  // Phones silently kill sockets in the background: check right after waking up.
  wake() {
    this.tries = 0;
    if (!this.up) return this.open();
    const at = Date.now(); this.ping();
    setTimeout(() => { if (this.heard < at) this.open(); }, 2500);
  }
  publish(topic, bytes) { if (this.up && this.ws?.readyState === 1) this.ws.send(packet(0x30, cat(str(topic), bytes))); }
  close() { this.dead = true; clearInterval(this.timer); clearTimeout(this.retry); this.drop(); }
}

const seal = async (key, obj, aad) => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return cat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(JSON.stringify(obj)))));
};
const unseal = async (key, bytes, aad) => JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: enc.encode(aad) }, key, bytes.slice(12))));

const EC = { name: 'ECDH', namedCurve: 'P-256' };
export async function loadIdentity(store) {
  let jwk = null;
  try { jwk = JSON.parse(store.getItem('sh.id')); } catch { /* make a new one */ }
  if (!jwk?.d) {
    const k = await crypto.subtle.generateKey(EC, true, ['deriveKey']);
    jwk = await crypto.subtle.exportKey('jwk', k.privateKey);
    store.setItem('sh.id', JSON.stringify(jwk));
  }
  const priv = await crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }, EC, false, ['deriveKey']);
  const pubKey = await crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, EC, true, []);
  const pub = b64(await crypto.subtle.exportKey('raw', pubKey));
  return { priv, pub, pid: await pidOf(pub) };
}
// A player's id is a hash of their public key, so nobody can claim another player's id.
const pidOf = async pub => b64(await crypto.subtle.digest('SHA-256', enc.encode(pub))).replace(/[^a-z0-9]/gi, '').slice(0, 20);

/* One room. Everything is encrypted with a key derived from the room code; anything
   secret between host and player is encrypted again with a key only those two share. */
export class Room {
  constructor(id, isHost, handlers) { Object.assign(this, { id, isHost, on: handlers, keys: new Map(), seen: new Set(), relays: [] }); }
  async open(code) {
    const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('secret-hitler-pages-v1'), iterations: 150000 }, base, 384));
    this.key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    this.root = 'shp1/' + [...bits.slice(32)].map(x => x.toString(16).padStart(2, '0')).join('');
    if (this.closed) return;
    const topics = this.isHost ? [this.root + '/u'] : [this.root + '/h', this.root + '/d/' + this.id.pid];
    this.relays = RELAYS.map(u => new Relay(u, topics, (t, b) => this.receive(b), fresh => this.on.status(fresh)));
  }
  async pair(pub) {
    if (!this.keys.has(pub)) this.keys.set(pub, (async () => crypto.subtle.deriveKey({ name: 'ECDH', public: await crypto.subtle.importKey('raw', unb64(pub), EC, false, []) }, this.id.priv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']))());
    return this.keys.get(pub);
  }
  async receive(bytes) {
    try {
      const m = await unseal(this.key, bytes, 'room');
      if (this.seen.has(m.id)) return;
      this.seen.add(m.id);
      if (this.seen.size > 800) this.seen.delete(this.seen.values().next().value);
      if (m.box) m.body = await unseal(await this.pair(m.pub), unb64(m.box), this.isHost ? 'up' : 'down');
      const pid = m.pub && await pidOf(m.pub);
      if (!this.closed) this.on.message(m, pid);
    } catch { /* not for us, or tampered with */ }
  }
  async send(topic, msg) {
    const bytes = await seal(this.key, { id: randomHex(8), pub: this.id.pub, ...msg }, 'room');
    for (const r of this.relays) r.publish(`${this.root}/${topic}`, bytes);
  }
  announce(msg) { return this.send(this.isHost ? 'h' : 'u', msg); }
  async secret(pub, pid, body) {
    const sealed = b64(await seal(await this.pair(pub), body, this.isHost ? 'down' : 'up'));
    return this.send(this.isHost ? 'd/' + pid : 'u', { box: sealed });
  }
  get up() { return this.relays.filter(r => r.up).length; }
  wake() { this.relays.forEach(r => r.wake()); }
  close() { this.closed = true; this.relays.forEach(r => r.close()); }
}
