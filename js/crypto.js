// Prime Chat crypto + wire protocol. No UI here, so it also runs in Node for tests.
// RSA keys from random primes are used only for the handshake; messages use a
// shift cipher keyed by a shared 32-byte secret, written in one of 12 alphabets.
(function (g) {
'use strict';
const rnd = n => g.crypto.getRandomValues(new Uint8Array(n));
const bitlen = n => n.toString(2).length;
const blen = n => Math.ceil(bitlen(n) / 8);
const toBig = b => { let h = ''; for (const v of b) h += v.toString(16).padStart(2, '0'); return h ? BigInt('0x' + h) : 0n; };
const toBytes = (x, k) => { const o = new Uint8Array(k); for (let i = k - 1; i >= 0; i--) { o[i] = Number(x & 255n); x >>= 8n; } return o; };
const b64 = b => { let s = ''; for (const v of b) s += String.fromCharCode(v); return g.btoa(s); };
const unb64 = s => Uint8Array.from(g.atob(s), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const sha = async b => new Uint8Array(await g.crypto.subtle.digest('SHA-256', b));
const hex = (b, n) => [...b.slice(0, n)].map(v => v.toString(16).padStart(2, '0')).join('').match(/.{4}/g).join('·');

// ---- primes and RSA ----
function randBits(bits) { const x = toBig(rnd(Math.ceil(bits / 8))) & ((1n << BigInt(bits)) - 1n); return x | (3n << BigInt(bits - 2)) | 1n; }
function randBelow(m) { return toBig(rnd(Math.ceil((bitlen(m) + 64) / 8))) % m; }
function modPow(b, e, m) { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = r * b % m; e >>= 1n; b = b * b % m; } return r; }
function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }
function modInv(a, m) { let [o, r] = [a, m], [os, s] = [1n, 0n]; while (r) { const q = o / r; [o, r] = [r, o - q * r]; [os, s] = [s, os - q * s]; } return ((os % m) + m) % m; }
const SMALL = []; for (let i = 2; i < 2000; i++) if (SMALL.every(p => i % p)) SMALL.push(i);
const SMALLB = SMALL.map(BigInt);
function isPrime(n, k = 24) {
  if (n < 2n) return false;
  for (const p of SMALLB) { if (n === p) return true; if (n % p === 0n) return false; }
  let d = n - 1n, s = 0; while (!(d & 1n)) { d >>= 1n; s++; }
  for (let i = 0; i < k; i++) {
    let x = modPow(2n + randBelow(n - 3n), d, n);
    if (x === 1n || x === n - 1n) continue;
    let w = false; for (let j = 1; j < s; j++) { x = x * x % n; if (x === n - 1n) { w = true; break; } }
    if (!w) return false;
  }
  return true;
}
const E = 65537n;
async function genPrime(bits, onTick, st) { for (;;) { st.n++; const c = randBits(bits); if (c % E !== 1n && isPrime(c)) return c; if (st.n % 10 === 0) { onTick && onTick(st.n); await new Promise(r => setTimeout(r)); } } }
function build(p, q) { const n = p * q, phi = (p - 1n) * (q - 1n); if (gcd(E, phi) !== 1n) return null; return { p, q, n, d: modInv(E, phi), k: blen(n) }; }
async function makeKeys(bits = 512, onTick) { const st = { n: 0 }; for (;;) { const p = await genPrime(bits, onTick, st), q = await genPrime(bits, onTick, st); const K = p !== q && build(p, q); if (K) { K.tested = st.n; return K; } } }
function rsaEnc(data, n) { const k = blen(n), ps = []; while (ps.length < k - 3 - data.length) { const r = rnd(1)[0]; if (r) ps.push(r); } return toBytes(modPow(toBig([0, 2, ...ps, 0, ...data]), E, n), k); }
function rsaDec(b, K) { const c = toBig(b); if (b.length !== K.k || c >= K.n) return null; const em = toBytes(modPow(c, K.d, K.n), K.k), z = em.indexOf(0, 2); if (em[0] !== 0 || em[1] !== 2 || z < 10) return null; return em.slice(z + 1); }
const skBytes = K => { const h = Math.max(blen(K.p), blen(K.q)); return cat(toBytes(K.p, h), toBytes(K.q, h)); };
function keysFromBytes(b) { const h = b.length / 2; const K = build(toBig(b.slice(0, h)), toBig(b.slice(h))); if (!K || !isPrime(K.p, 8) || !isPrime(K.q, 8)) throw new Error('That backup is damaged.'); return K; }
const fpKey = async n => hex(await sha(toBytes(n, blen(n))), 6);

// ---- alphabets (disjoint, so every character names its alphabet) ----
const R = (a, b, skip = []) => { const o = []; for (let c = a; c <= b; c++) if (!skip.includes(c)) o.push(String.fromCodePoint(c)); return o; };
const STY = {
  mix: { name: 'Everything mixed' },
  ench: { name: 'Enchanting table', chars: ['ᔑ', 'ʖ', 'ᓵ', '↸', 'ᒷ', '⎓', '⊣', '⍑', '╎', '⋮', 'ꖌ', 'ꖎ', 'ᒲ', 'リ', '𝙹', 'ᑑ', '∷', 'ᓭ', '⚍', '⍊', '∴', '⨅'] },
  kana: { name: 'Japanese kana', chars: [...R(0x3041, 0x3096), ...R(0x30A1, 0x30FA, [0x30EA])] },
  hangul: { name: 'Korean', chars: R(0xAC00, 0xD7A3) },
  cjk: { name: 'Chinese', chars: R(0x4E00, 0x4E00 + 16383) },
  hiero: { name: 'Hieroglyphs', chars: R(0x13000, 0x1342E) },
  cune: { name: 'Cuneiform', chars: R(0x12000, 0x12399) },
  emoji: { name: 'Emoji', chars: [...R(0x1F300, 0x1F320), ...R(0x1F32D, 0x1F335), ...R(0x1F337, 0x1F37C), ...R(0x1F37E, 0x1F393), ...R(0x1F400, 0x1F43E), ...R(0x1F440, 0x1F440), ...R(0x1F442, 0x1F4FC), ...R(0x1F600, 0x1F64F), ...R(0x1F680, 0x1F6C5)] },
  braille: { name: 'Braille', chars: R(0x2801, 0x28FF) },
  rune: { name: 'Runes', chars: R(0x16A0, 0x16F0) },
  sym: { name: 'Symbols', chars: [...R(0x2701, 0x27BF), ...R(0x2600, 0x2640)] },
  asc: { name: 'ASCII', chars: R(33, 126, [42, 95, 96, 126]) }
};
const KEYS = Object.keys(STY).filter(k => k !== 'mix'), WHO = new Map();
for (const k of KEYS) { const A = STY[k]; A.map = new Map(A.chars.map((c, i) => [c, i])); A.N = BigInt(A.chars.length); for (const c of A.chars) WHO.set(c, k); }
const PAT = ['sym', 'cjk', 'kana', 'ench', 'hiero', 'braille', 'asc', 'hangul', 'emoji', 'rune', 'cune', 'ench', 'kana', 'cjk', 'braille', 'sym', 'hangul', 'hiero', 'asc', 'cune', 'rune', 'emoji'];
// A style is one alphabet key ('cjk'), three keys (['kana','rune','emoji']) or 'mix' (all eleven).
// Three alphabets take turns in a fixed order (their order in KEYS), so the reader can tell which three.
const triple = st => KEYS.filter(k => st.includes(k));
const patOf = st => (st === 'mix' ? PAT : Array.isArray(st) ? triple(st) : [st]);
function encodeAs(bytes, st, pre = [1]) {
  const pat = patOf(st); let x = toBig(cat(pre, bytes)), i = 0; const out = [];
  while (x > 0n) { const A = STY[pat[i % pat.length]]; out.push(A.chars[Number(x % A.N)]); x /= A.N; i++; }
  return out.reverse().join('');
}
// Random styles: a different single alphabet, or a different set of three, for each message.
const pickRandom = n => { const ks = KEYS.slice(), out = []; while (out.length < n) { const r = rnd(1)[0] % ks.length; out.push(ks.splice(r, 1)[0]); } return n === 1 ? out[0] : out; };
const styleName = st => st === 'mix' ? STY.mix.name : Array.isArray(st) ? triple(st).map(k => STY[k].name).join(' + ') : STY[st].name;
// Object kinds: marker 1 = message, marker 2 + type byte = key, link code, backup, invite or accept
const KINDS = ['', 'pk', 'link', 'sk', 'invite', 'accept', 'sync', 'keyshare', 'gjoin', 'gkey'];
function decodeAny(s) {
  const cs = [...s.normalize('NFC').replace(/[\s︎️​-‍⁠]/g, '')];
  if (!cs.length) throw new Error('Nothing to decode.');
  const kinds = new Set(cs.map(c => WHO.get(c)));
  if (kinds.has(undefined)) throw new Error('Not a Prime Chat message.');
  const m = cs.length;
  let st = kinds.size === 1 ? [...kinds][0] : 'mix';
  if (kinds.size === 3) { const t = triple([...kinds]); if (cs.every((c, j) => WHO.get(c) === t[(m - 1 - j) % 3])) st = t; }
  const pat = patOf(st); let x = 0n;
  cs.forEach((c, j) => { const A = STY[pat[(m - 1 - j) % pat.length]], d = A.map.get(c); if (d === undefined) throw new Error('Changed in transit.'); x = x * A.N + BigInt(d); });
  let h = x.toString(16); if (h.length % 2) h = '0' + h; const b = Uint8Array.from(h.match(/../g), v => parseInt(v, 16));
  if (b[0] === 1) return { kind: 'msg', bytes: b.slice(1), st };
  if (b[0] === 2 && b.length > 2 && KINDS[b[1]]) return { kind: KINDS[b[1]], bytes: b.slice(2), st };
  throw new Error('Damaged or cut off.');
}

// ---- shared-secret links and the shift cipher ----
async function makeLink(s, extra = {}) { const h = await sha(s); return Object.assign({ s, id: h[0], fp: hex(h, 4), t: Date.now() }, extra); }
async function keystream(sec, nonce, len) { const out = new Uint8Array(len); for (let c = 0; c * 32 < len; c++) { const h = await sha(cat(sec, nonce, new Uint8Array([c >>> 24, c >>> 16 & 255, c >>> 8 & 255, c & 255]))); out.set(h.slice(0, Math.min(32, len - c * 32)), c * 32); } return out; }
const tagOf = async (sec, nonce, body) => (await sha(cat(sec, new TextEncoder().encode('tag'), nonce, body))).slice(0, 3);
async function seal(text, L) {
  const p = new TextEncoder().encode(text), nonce = rnd(6), ks = await keystream(L.s, nonce, p.length);
  const body = p.map((v, i) => (v + ks[i]) & 255);
  return cat([L.id], nonce, body, await tagOf(L.s, nonce, body));
}
// Returns {text, link} or null when no link opens it.
async function unseal(b, links) {
  if (b.length < 10) return null;
  const id = b[0], nonce = b.slice(1, 7), body = b.slice(7, -3), tag = b.slice(-3);
  for (const L of links.filter(l => l.id === id)) {
    const t = await tagOf(L.s, nonce, body);
    if (t.every((v, i) => v === tag[i])) { const ks = await keystream(L.s, nonce, body.length); return { text: new TextDecoder().decode(body.map((v, i) => (v - ks[i]) & 255)), link: L }; }
  }
  return null;
}

// ---- Telegram wire protocol ----
const INVITE_LINE = '🔐';
const inviteText = (me, st) => INVITE_LINE + ' ' + encodeAs(toBytes(me.n, me.k), st, [2, 4]);
function acceptText(me, theirN, secret, st) {
  return encodeAs(cat([me.k >> 8, me.k & 255], toBytes(me.n, me.k), rsaEnc(secret, theirN)), st, [2, 5]);
}
const sealText = async (text, L, st) => encodeAs(await seal(text, L), st);
// Classify any Telegram message text. Returns null for ordinary unencrypted text.
function parseWire(text) {
  if (!text) return null;
  const line = text.trim().split('\n').pop().replace(/^🔐\s*/u, '');
  let d; try { d = decodeAny(line); } catch { return null; }
  if (d.kind === 'msg') return d.bytes.length >= 10 ? { type: 'msg', bytes: d.bytes, st: d.st } : null;
  if (d.kind === 'invite') { const n = toBig(d.bytes); return bitlen(n) >= 1000 ? { type: 'invite', n, st: d.st } : null; }
  if (d.kind === 'accept') {
    const b = d.bytes, kn = (b[0] << 8) | b[1]; if (kn < 100 || b.length < 2 + kn) return null;
    return { type: 'accept', n: toBig(b.slice(2, 2 + kn)), enc: b.slice(2 + kn), st: d.st };
  }
  if (d.kind === 'sync' || d.kind === 'keyshare') return { type: d.kind, bytes: d.bytes, st: d.st };
  if (d.kind === 'gjoin') { const n = toBig(d.bytes); return bitlen(n) >= 1000 ? { type: 'gjoin', n, st: d.st } : null; }
  if (d.kind === 'gkey') {
    const b = d.bytes, entries = []; let i = 0;
    try {
      while (i < b.length) { const il = b[i++], id = new TextDecoder().decode(b.slice(i, i + il)); i += il; const el = (b[i] << 8) | b[i + 1]; i += 2; entries.push({ id, enc: b.slice(i, i + el) }); i += el; }
    } catch { return null; }
    return i === b.length ? { type: 'gkey', entries, st: d.st } : null;
  }
  return { type: d.kind, st: d.st };
}

// ---- key rotation: Diffie-Hellman over the RFC 7919 ffdhe2048 safe prime ----
// Each rotation uses fresh private exponents that are thrown away afterwards, so once both
// sides delete an old secret, nothing left anywhere (not even your RSA key) can recover it.
const DH_P = BigInt('0xffffffffffffffffadf85458a2bb4a9aafdc5620273d3cf1d8b9c583ce2d3695a9e13641146433fbcc939dce249b3ef97d2fe363630c75d8f681b202aec4617ad3df1ed5d5fd65612433f51f5f066ed0856365553ded1af3b557135e7f57c935984f0c70e0e68b77e2a689daf3efe8721df158a136ade73530acca4f483a797abc0ab182b324fb61d108a94bb2c8e3fbb96adab760d7f4681d4f42a3de394df4ae56ede76372bb190b07a7c8ee0a6d709e02fce1cdf7e2ecc03404cd28342f619172fe9ce98583ff8e4f1232eef28183c3fe3b1b4c6fad733bb5fcbc2ec22005c58ef1837d1683b2c6f34a26c1b2effa886b423861285c97ffffffffffffffff'), DH_G = 2n;
function dhStart() { const a = toBig(rnd(32)) | (1n << 255n); return { a, A: modPow(DH_G, a, DH_P) }; }
async function dhFinish(a, B) {
  if (B <= 1n || B >= DH_P - 1n) throw new Error('bad DH value');
  return sha(cat(new TextEncoder().encode('pc-rotate'), toBytes(modPow(B, a, DH_P), 256)));
}
// Control messages travel inside normal sealed messages, so they are authenticated by the current secret.
const CTRL = '\u0000PC:';
const ctrlText = o => CTRL + JSON.stringify(o);
const ctrlParse = t => { if (!t.startsWith(CTRL)) return null; try { return JSON.parse(t.slice(CTRL.length)); } catch { return null; } };

// ---- device sync through Saved Messages: chat secrets locked with your own RSA key ----
const SYNC_LINE = '🔐 Prime Chat device sync. Safe to ignore.';
function syncText(me, chatId, secret, exp, st = 'cjk') {
  const id = new TextEncoder().encode(String(chatId)); if (id.length > 40) throw new Error('chat id too long');
  const e = Math.max(0, Math.floor(exp || 0));
  const body = cat([id.length], id, secret, toBytes(BigInt(e), 5));
  return SYNC_LINE + '\n' + encodeAs(rsaEnc(body, me.n), st, [2, 6]);
}
function syncOpen(enc, me) {
  const b = rsaDec(enc, me); if (!b) return null;
  const n = b[0]; if (b.length !== 1 + n + 32 + 5) return null;
  return { chatId: new TextDecoder().decode(b.slice(1, 1 + n)), secret: b.slice(1 + n, 1 + n + 32), exp: Number(toBig(b.slice(1 + n + 32))) };
}

// ---- moving your private key to another device of yours, locked with a passphrase ----
const KEYSHARE_LINE = '🔐 Prime Chat key transfer. Safe to ignore.';
async function passKey(pass, salt) {
  const base = await g.crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return g.crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function keyshareText(me, pass, st = 'cjk') {
  const salt = rnd(16), iv = rnd(12), k = await passKey(pass, salt);
  const ct = new Uint8Array(await g.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, skBytes(me)));
  return KEYSHARE_LINE + '\n' + encodeAs(cat(salt, iv, ct), st, [2, 7]);
}
async function keyshareOpen(bytes, pass) {
  const salt = bytes.slice(0, 16), iv = bytes.slice(16, 28), ct = bytes.slice(28), k = await passKey(pass, salt);
  let pt; try { pt = new Uint8Array(await g.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, k, ct)); } catch { throw new Error('Wrong passphrase.'); }
  return keysFromBytes(pt);
}

// ---- groups: a join message carries your public key; a key message carries the group secret
// locked separately for each member with their own public key ----
const gjoinText = (me, st) => INVITE_LINE + ' ' + encodeAs(toBytes(me.n, me.k), st, [2, 8]);
function gkeyTexts(members, secret, st, perMsg = 20) {
  const out = [];
  for (let i = 0; i < members.length; i += perMsg) {
    const parts = members.slice(i, i + perMsg).map(({ id, n }) => { const ib = new TextEncoder().encode(String(id)), e = rsaEnc(secret, n); return cat([ib.length], ib, [e.length >> 8, e.length & 255], e); });
    out.push(INVITE_LINE + ' ' + encodeAs(cat(...parts), st, [2, 9]));
  }
  return out;
}

// ---- files and photos: a fresh random key per file, AES-256-GCM (built into the browser) ----
// The file on Telegram is iv (12 bytes) + ciphertext; its key travels inside a sealed message.
async function encryptFile(bytes) {
  const key = rnd(32), iv = rnd(12);
  const k = await g.crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await g.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, bytes));
  return { key, blob: cat(iv, ct) };
}
async function decryptFile(blob, key) {
  const k = await g.crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
  try { return new Uint8Array(await g.crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.slice(0, 12) }, k, blob.slice(12))); }
  catch { throw new Error('The file was changed or does not match its key.'); }
}
const fileName = () => [...rnd(6)].map(v => v.toString(16).padStart(2, '0')).join('');

g.PC = { rnd, b64, unb64, toBig, toBytes, blen, bitlen, makeKeys, keysFromBytes, skBytes, fpKey, rsaEnc, rsaDec, STY, KEYS, PAT, encodeAs, decodeAny, makeLink, seal, unseal, sealText, inviteText, acceptText, parseWire, INVITE_LINE, dhStart, dhFinish, ctrlText, ctrlParse, syncText, syncOpen, keyshareText, keyshareOpen, isPrime, DH_P, gjoinText, gkeyTexts, encryptFile, decryptFile, fileName, pickRandom, styleName };
})(typeof window !== 'undefined' ? window : globalThis);
