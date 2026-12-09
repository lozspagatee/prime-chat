// Prime Chat app: UI, chat state, multi-device sync, key rotation, and the Telegram transport (GramJS).
(() => {
'use strict';
const P = window.PC, $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => Date.now();
const MIN = 60e3, GRACE = 5 * MIN;
// Only the device you are looking at does key rotation, so two of your devices don't both answer.
const focused = () => document.visibilityState === 'visible' && document.hasFocus();

// ---------- storage: "remember" uses localStorage; "forget" keeps secrets in sessionStorage ----------
const ALWAYS = ['pc.cfg', 'pc.mode', 'pc.style', 'pc.notify', 'pc.prefs'];
const ls = (window.primeDesktop && window.primeDesktop.store) || (() => { try { return window.localStorage; } catch { return null; } })();
const ss = (() => { try { return window.sessionStorage; } catch { return null; } })();
let MODE = (ls && ls.getItem('pc.mode')) || 'remember';
const where = k => (MODE === 'forget' && !ALWAYS.includes(k) ? ss : ls);
const store = {
  get(k) { try { return where(k).getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? where(k).removeItem(k) : where(k).setItem(k, v); } catch {} },
  json(k, d) { try { return JSON.parse(where(k).getItem(k)) ?? d; } catch { return d; } }
};
const SECRET_KEYS = ['pc.me', 'pc.chats', 'pc.session'];
function setMode(m) {
  if (m === MODE) return;
  const vals = SECRET_KEYS.map(k => store.get(k));
  for (const k of SECRET_KEYS) store.set(k, null);
  MODE = m; try { ls.setItem('pc.mode', m); } catch {}
  SECRET_KEYS.forEach((k, i) => store.set(k, vals[i]));
}

const say = (id, t, cls = '') => { const e = $(id); if (e) { e.textContent = t; e.className = 'msg ' + cls; } };
const busy = t => { $('busy').hidden = !t; if (t) $('busyText').textContent = t; };
const show = v => { for (const id of ['vSetup', 'vLogin', 'vKeys', 'vApp']) $(id).hidden = id !== v; };
const hhmm = d => new Date(d * 1000).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' });
const COLORS = ['#2457d6', '#0f8a5f', '#b4461c', '#7b3fd0', '#0b7a8c', '#a3337a', '#5c6b12'];
const LIFE = [[0, 'Keep keys forever'], [604800, 'Rotate keys weekly'], [86400, 'Rotate keys daily'], [3600, 'Rotate keys hourly'], [600, 'Rotate every 10 minutes']];
const lifeName = v => { const f = LIFE.find(l => l[0] === v); return f ? f[1].replace('Rotate keys ', '').replace('Rotate every ', 'every ').replace('Keep keys forever', 'never') : v + ' s'; };
async function copy(text, id) { try { await navigator.clipboard.writeText(text); say(id, 'Copied.', 'ok'); } catch { say(id, 'Copy was blocked. Select the text and copy it by hand.', 'bad'); } }

// ---------- Telegram transport (replaceable for tests via window.PC_TRANSPORT) ----------
const uname = u => u ? ([u.firstName, u.lastName].filter(Boolean).join(' ') || u.title || u.username || '') : '';
const norm = m => ({ id: m.id, out: !!m.out, text: m.message || '', media: !!m.media && !m.message, date: m.date, from: m.senderId != null ? String(m.senderId) : null, fromName: uname(m.sender), raw: m });
const RealTG = {
  async connect(cfg, session, ask) {
    const { TelegramClient, StringSession } = window.GramJS;
    const c = new TelegramClient(new StringSession(session || ''), Number(cfg.apiId), cfg.apiHash, { connectionRetries: 5, useWSS: true });
    c.setParseMode(undefined);
    await c.start({ phoneNumber: () => ask('phone'), phoneCode: () => ask('code'), password: hint => ask('password', hint), onError: e => { ask.error(e); return false; } });
    this.c = c; return c.session.save();
  },
  async whoami() { const u = await this.c.getMe(); return { id: String(u.id), name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'you' }; },
  async dialogs() {
    const ds = await this.c.getDialogs({ limit: 200 });
    return ds.filter(d => d.entity && ((d.isUser && !d.entity.bot && !d.entity.self && !d.entity.deleted) || d.isGroup))
      .map(d => ({ id: String(d.id), title: d.title || d.name || 'Unknown', entity: d.entity, group: !!d.isGroup, date: d.date || 0 }));
  },
  async history(d) { return (await this.c.getMessages(d.entity, { limit: 100 })).reverse().map(norm); },
  async send(d, text) { return norm(await this.c.sendMessage(d.entity, { message: text, parseMode: false, linkPreview: false })); },
  // Encrypted photos go up as a plain file with a random name and no extension.
  async sendFile(d, bytes, caption) {
    const { CustomFile, Buffer } = window.GramJS;
    const f = new CustomFile(P.fileName(), bytes.length, '', Buffer.from(bytes));
    return norm(await this.c.sendFile(d.entity, { file: f, caption, forceDocument: true, parseMode: false }));
  },
  async download(d, m) { return new Uint8Array(await this.c.downloadMedia(m.raw)); },
  async participants(d) { return (await this.c.getParticipants(d.entity, { limit: 500 })).map(u => String(u.id)); },
  async selfHistory() { return (await this.c.getMessages('me', { limit: 200 })).reverse().map(norm); },
  async selfSend(text) { return norm(await this.c.sendMessage('me', { message: text, parseMode: false, linkPreview: false })); },
  async selfDelete(ids) { await this.c.deleteMessages('me', ids, { revoke: true }); },
  onMessage(fn) { this.c.addEventHandler(ev => { const m = ev.message; if (m && m.chatId != null) fn(String(m.chatId), norm(m)); }, new window.GramJS.NewMessage({})); },
  async logout() { try { await this.c.invoke(new window.GramJS.Api.auth.LogOut()); } catch {} }
};
const TG = window.PC_TRANSPORT || RealTG;

// ---------- state ----------
// chats[cid] = { links:[{s,id,fp,t,rsa,syncId}], theirN, invitedAt, pending, life, rots:[{id,a,t}], done:[msg ids] }
const S = { cfg: store.json('pc.cfg', null), me: null, myId: null, name: '', chats: {}, dialogs: [], open: null, view: {}, unread: {}, style: null, selfDone: new Set(), keyshare: null, keyshares: [] };
async function loadChats() {
  const raw = store.json('pc.chats', {});
  for (const [cid, c] of Object.entries(raw)) {
    const links = [];
    for (const l of c.links || []) links.push(await P.makeLink(P.unb64(l.s), { t: l.t, rsa: !!l.rsa, syncId: l.syncId || null }));
    S.chats[cid] = { links, theirN: c.theirN ? BigInt(c.theirN) : null, invitedAt: c.invitedAt || 0, pending: c.pending ? { n: BigInt(c.pending.n), date: c.pending.date } : null, life: c.life || 0, rots: c.rots || [], done: c.done || [], members: c.members || {}, keyOwner: c.keyOwner || null, keyed: c.keyed || {}, wait: c.wait || {}, joinedAt: c.joinedAt || 0, offer: c.offer || null };
  }
}
function saveChats() {
  const o = {};
  for (const [cid, c] of Object.entries(S.chats)) o[cid] = { links: c.links.map(l => ({ s: P.b64(l.s), t: l.t, rsa: l.rsa, syncId: l.syncId })), theirN: c.theirN ? c.theirN.toString() : null, invitedAt: c.invitedAt, pending: c.pending ? { n: c.pending.n.toString(), date: c.pending.date } : null, life: c.life, rots: c.rots, done: c.done.slice(-300), members: c.members, keyOwner: c.keyOwner, keyed: c.keyed, wait: c.wait, joinedAt: c.joinedAt, offer: c.offer };
  store.set('pc.chats', JSON.stringify(o));
}
// ---------- output style: single alphabet, mix of three, or everything; single and three can be random ----------
function loadStyle() {
  const raw = store.get('pc.style');
  try { const o = JSON.parse(raw); if (o && o.mode) return o; } catch {}
  if (raw && raw !== 'mix' && P.STY[raw]) return { mode: 'single', one: raw, three: ['kana', 'hangul', 'cjk'] };
  return { mode: 'all', one: 'cjk', three: ['kana', 'hangul', 'cjk'] };
}
S.style = loadStyle();
// Per-chat preferences on this device: muted (no notifications) and hidden (ignored by Prime Chat).
S.prefs = Object.assign({ muted: {}, hidden: {} }, store.json('pc.prefs', {}));
const savePrefs = () => store.set('pc.prefs', JSON.stringify(S.prefs));
const muted = cid => !!S.prefs.muted[cid], hidden = cid => !!S.prefs.hidden[cid];
S.lastAt = {}; S.showHidden = false;
function setDialogs(ds) { ds.forEach((d, i) => { d.idx = i; if (d.date && !(S.lastAt[d.id] > d.date)) S.lastAt[d.id] = d.date; }); S.dialogs = ds; }
const bump = (cid, date) => { if (date && !(S.lastAt[cid] >= date)) S.lastAt[cid] = date; };
const saveStyle = () => store.set('pc.style', JSON.stringify(S.style));
// The concrete style for one message (random modes pick afresh every time).
function stNow() {
  const y = S.style;
  if (y.mode === 'single') return y.one === 'random' ? P.pickRandom(1) : y.one;
  if (y.mode === 'three') return y.three === 'random' ? P.pickRandom(3) : y.three;
  return 'mix';
}
function styleSummary() {
  const y = S.style;
  if (y.mode === 'single') return y.one === 'random' ? 'Random single' : P.STY[y.one].name;
  if (y.mode === 'three') return y.three === 'random' ? 'Random mix of 3' : P.styleName(y.three);
  return 'Everything mixed';
}
const chat = cid => S.chats[cid] || (S.chats[cid] = { links: [], theirN: null, invitedAt: 0, pending: null, life: 0, rots: [], done: [], members: {}, keyOwner: null, keyed: {}, wait: {}, joinedAt: 0, offer: null });
const isGroup = cid => !!(dlg(cid) || {}).group;
S.names = {};
const who = id => id === S.myId ? 'You' : (S.names[id] || ((S.dialogs.find(d => d.id === id) || {}).title) || 'A member');
const allLinks = cid => [...chat(cid).links, ...Object.entries(S.chats).filter(([k]) => k !== cid).flatMap(([, c]) => c.links)];
const activeLink = cid => { const l = chat(cid).links; return l.length ? l.reduce((a, b) => (b.t >= a.t ? b : a)) : null; };
const dlg = cid => S.dialogs.find(d => d.id === cid);
const nameOf = cid => (dlg(cid) || {}).title || 'They';

// Add a chat secret. Secrets made here are copied to your other devices through Saved Messages.
async function addLink(cid, s, { rsa = false, fromSync = null, t = now() } = {}) {
  const c = chat(cid), L = await P.makeLink(s, { t, rsa, syncId: fromSync });
  const old = c.links.find(l => l.fp === L.fp);
  if (old) { if (fromSync && !old.syncId) { old.syncId = fromSync; saveChats(); } return old; }
  c.links.push(L); c.pending = null; saveChats();
  if (!fromSync && S.me) {
    try { const exp = c.life ? Math.floor(L.t / 1000) + c.life + 3600 : 0; const m = await TG.selfSend(P.syncText(S.me, cid, s, exp)); L.syncId = m.id; S.selfDone.add(m.id); saveChats(); }
    catch (e) { console.warn('device sync failed', e); }
  }
  return L;
}

// ---------- Saved Messages: secrets from your other devices, and key transfers ----------
async function handleSelf(m) {
  if (S.selfDone.has(m.id)) return; S.selfDone.add(m.id);
  const w = P.parseWire(m.text); if (!w) return;
  if (w.type === 'keyshare') { S.keyshares.push(m.id); S.keyshare = { id: m.id, bytes: w.bytes }; return; }
  if (w.type !== 'sync' || !S.me) return;
  const o = P.syncOpen(w.bytes, S.me); if (!o) return;
  if (o.exp && o.exp * 1000 < now()) { TG.selfDelete([m.id]).catch(() => {}); return; }
  const had = chat(o.chatId).links.length;
  await addLink(o.chatId, o.secret, { fromSync: m.id, t: m.date * 1000 });
  if (!had) renderList();
  if (S.open === o.chatId) await reprocessOpen();
}
async function importSelf() { try { for (const m of await TG.selfHistory()) await handleSelf(m); } catch (e) { console.warn('Saved Messages read failed', e); } }

// ---------- key lifetime: rotate with Diffie-Hellman, then delete old secrets ----------
// Use the chosen output style, unless the result would be too long for Telegram; then the shortest (Chinese).
async function sealStyled(text, L, limit) { const t = await P.sealText(text, L, stNow()); return t.length <= limit ? t : P.sealText(text, L, 'cjk'); }
function gkeyStyled(members, secret) { const ts = P.gkeyTexts(members, secret, stNow()); return ts.every(t => t.length <= 4096) ? ts : P.gkeyTexts(members, secret, 'cjk', 15); }
async function sendCtrl(cid, obj, L) { const m = await TG.send(dlg(cid), await sealStyled(P.ctrlText(obj), L || activeLink(cid), 4096)); chat(cid).done.push(m.id); saveChats(); return m; }
async function maybeRotate(cid, userAction) {
  const c = chat(cid), L = activeLink(cid);
  if (!c.life || !L || !dlg(cid) || (!userAction && !focused())) return;
  const due = L.rsa || now() - L.t > c.life * 1000;
  const cooldown = Math.min(c.life, 86400) * 1000;
  if (!due || c.rots.some(r => now() - r.t < cooldown)) return;
  if (isGroup(cid)) { c.rots.push({ id: 'g', a: '', t: now() }); c.rots = c.rots.slice(-5); saveChats(); return rotateGroup(cid); }
  const { a, A } = P.dhStart(), id = P.b64(P.rnd(6));
  c.rots.push({ id, a: a.toString(16), t: now() }); c.rots = c.rots.filter(r => now() - r.t < 2 * 86400e3).slice(-5); saveChats();
  try { await sendCtrl(cid, { t: 'rk1', id, A: A.toString(16) }, L); } catch (e) { console.warn('rotation not sent', e); }
}
function expire(cid) {
  const c = chat(cid); if (!c.life || c.links.length < 2) return [];
  const newest = activeLink(cid), gone = [];
  if (now() - newest.t < GRACE) return [];
  c.links = c.links.filter(l => { const kill = l !== newest && now() - l.t > c.life * 1000; if (kill) gone.push(l); return !kill; });
  if (gone.length) {
    saveChats();
    const ids = gone.map(l => l.syncId).filter(Boolean); if (ids.length) TG.selfDelete(ids).catch(() => {});
    const fps = new Set(gone.map(l => l.fp));
    for (const it of (S.view[cid] || new Map()).values()) if (it && it.fp && fps.has(it.fp)) {
      if (it.kind === 'img') { const k = cid + ':' + it.id; if (IMG.has(k)) { URL.revokeObjectURL(IMG.get(k)); IMG.delete(k); } it.src = null; }
      it.kind = 'fail'; it.text = EXPIRED; it.fp = null;
    }
  }
  return gone;
}
const EXPIRED = '🔒 Key expired or not on this device';
const lastCheck = {};
async function groupDuties(cid) {
  const c = chat(cid); if (!activeLink(cid)) return;
  // hand the key to members who joined, if the key holder hasn't within 2 minutes
  const late = Object.entries(c.wait).filter(([id, t]) => !(c.keyed[id] >= t) && (c.keyOwner === S.myId || now() - t * 1000 > 2 * MIN)).map(([id]) => id);
  if (late.length) await handOut(cid, late);
  // someone left the Telegram group: new key for everyone still there
  if (TG.participants && now() - (lastCheck[cid] || 0) > 4 * MIN) {
    lastCheck[cid] = now();
    try {
      const here = new Set(await TG.participants(dlg(cid)));
      const gone = Object.keys(c.members).filter(id => id !== S.myId && !here.has(id));
      if (gone.length) { for (const id of gone) { delete c.members[id]; delete c.wait[id]; } saveChats(); await rotateGroup(cid, gone); }
    } catch (e) { console.warn('member check failed', e); }
  }
}
async function tick() {
  for (const cid of Object.keys(S.chats)) {
    if (!dlg(cid) || hidden(cid)) continue;
    if (isGroup(cid)) await groupDuties(cid).catch(console.warn);
    const gone = expire(cid); await maybeRotate(cid);
    if (gone.length && S.open === cid) { renderHead(); renderLog(); }
  }
}

// ---------- turning a Telegram message into a chat item ----------
async function process(cid, m, live) {
  if (m.from && m.fromName) S.names[m.from] = m.fromName;
  const base = { id: m.id, out: m.out, date: m.date, who: m.out ? null : m.from };
  if (m.media) return { ...base, kind: 'plain', text: '(photo, sticker or file)' };
  const w = P.parseWire(m.text), c = chat(cid);
  if (!w) return { ...base, kind: 'plain', text: m.text };
  if (w.type === 'invite') {
    if (m.out) { c.invitedAt = Math.max(c.invitedAt, m.date); saveChats(); return { ...base, kind: 'sys', text: 'You sent an encrypted-chat invite' }; }
    c.theirN = w.n;
    if (!c.links.some(l => l.t / 1000 >= m.date) && (!c.pending || c.pending.date <= m.date)) c.pending = { n: w.n, date: m.date };
    saveChats(); return { ...base, kind: 'sys', text: nameOf(cid) + ' sent an encrypted-chat invite' };
  }
  if (w.type === 'accept') {
    if (m.out) { if (c.pending && c.pending.date <= m.date) { c.pending = null; saveChats(); } return { ...base, kind: 'sys', text: 'You accepted. Encrypted chat started.' }; }
    const s = S.me && P.rsaDec(w.enc, S.me);
    if (!s) return { ...base, kind: 'sys', text: nameOf(cid) + ' accepted an invite this device can\'t open: it was made with other keys. If you changed keys, send a new invite.' };
    c.theirN = w.n;
    if (c.life && now() / 1000 - m.date > c.life) return { ...base, kind: 'sys', text: nameOf(cid) + ' accepted. That first key has since expired.' };
    const L = await addLink(cid, s, { rsa: true, t: m.date * 1000 });
    return { ...base, kind: 'sys', text: nameOf(cid) + ' accepted. Encrypted chat started, secret ' + L.fp };
  }
  if (w.type === 'sync' || w.type === 'keyshare') return null;
  if (w.type === 'gjoin' || w.type === 'gkey') return groupMsg(cid, m, w, base);
  if (w.type === 'msg') {
    const r = await P.unseal(w.bytes, allLinks(cid));
    if (!r) return { ...base, kind: 'fail', text: EXPIRED };
    const o = P.ctrlParse(r.text);
    if (!o) return { ...base, kind: 'text', text: r.text, st: w.st, fp: r.link.fp };
    return control(cid, m, o, r.link, live);
  }
  return { ...base, kind: 'sys', text: 'A Prime Chat ' + ({ pk: 'public key', sk: 'private key backup', link: 'link code' }[w.type] || 'item') + ' was posted here.' };
}
async function control(cid, m, o, viaLink) {
  const c = chat(cid), base = { id: m.id, out: m.out, date: m.date }, fresh = now() / 1000 - m.date < 2 * 86400;
  if (o.t === 'img') { const key = cid + ':' + m.id; return { ...base, kind: 'img', meta: o, fp: viaLink.fp, msg: m, state: IMG.has(key) ? 'ready' : 'idle', src: IMG.get(key) || null }; }
  if (o.t === 'life') {
    if (typeof o.v === 'number') { c.life = o.v; saveChats(); }
    return { ...base, kind: 'sys', text: (m.out ? 'You' : nameOf(cid)) + (o.v ? ' set keys to rotate ' + lifeName(o.v) : ' set keys to be kept forever') };
  }
  if (o.t === 'rk1') {
    if (!m.out && fresh && !c.done.includes(m.id) && focused()) {
      c.done.push(m.id);
      // Both sides started a rotation at once: the lower Telegram user id wins, the other side answers.
      const mine = c.rots.filter(r => now() - r.t < Math.min(c.life || 86400, 86400) * 1000);
      if (mine.length && BigInt(S.myId) < BigInt(cid)) { saveChats(); return null; }
      if (mine.length) c.rots = c.rots.filter(r => !mine.includes(r));
      saveChats();
      try {
        const { a, A } = P.dhStart(), s = await P.dhFinish(a, BigInt('0x' + o.A));
        await sendCtrl(cid, { t: 'rk2', id: o.id, B: A.toString(16) }, viaLink);
        await addLink(cid, s);
      } catch (e) { console.warn('rotation answer failed', e); }
    }
    return null;
  }
  if (o.t === 'rk2') {
    if (!m.out && !c.done.includes(m.id)) {
      const r = c.rots.find(x => x.id === o.id);
      c.done.push(m.id); saveChats();
      if (r) { try { await addLink(cid, await P.dhFinish(BigInt('0x' + r.a), BigInt('0x' + o.B))); } catch (e) { console.warn(e); } }
    }
    return { ...base, kind: 'sys', text: '🔄 Keys rotated' };
  }
  return null;
}

// ---------- group chats ----------
async function groupMsg(cid, m, w, base) {
  const c = chat(cid), from = m.out ? S.myId : m.from;
  if (w.type === 'gjoin') {
    const first = !Object.keys(c.members).some(k => k !== from) && !c.links.some(l => l.t / 1000 < m.date - 5);
    const updated = from && c.members[from] && c.members[from] !== w.n.toString(16) && c.links.length;
    if (from) c.members[from] = w.n.toString(16);
    if (m.out) { c.joinedAt = Math.max(c.joinedAt, m.date); c.offer = null; }
    else {
      if (!c.links.length && !c.joinedAt) c.offer = { from, date: m.date };
      if (c.links.length && !(c.keyed[from] >= m.date)) { c.wait[from] = m.date; if (c.keyOwner === S.myId) handOut(cid, [from]).catch(console.warn); }
    }
    saveChats();
    return { ...base, kind: 'sys', text: who(from) + (updated ? (from === S.myId ? ' updated your keys' : ' updated their keys') : first ? ' started an encrypted group' : ' joined the encrypted group') };
  }
  // gkey: find our own entry and open it with our private key
  for (const e of w.entries) { c.keyed[e.id] = Math.max(c.keyed[e.id] || 0, m.date); if (c.wait[e.id] && c.wait[e.id] <= m.date) delete c.wait[e.id]; }
  const mine = w.entries.find(e => e.id === S.myId), names = w.entries.filter(e => e.id !== S.myId).map(e => who(e.id));
  let text = names.length === 1 && !mine ? names[0] + ' got the group key' : '🔄 Group key updated';
  if (mine) {
    const s = S.me && P.rsaDec(mine.enc, S.me);
    if (s) { const had = c.links.length; await addLink(cid, s, { t: m.date * 1000 }); c.keyOwner = from; c.offer = null; if (!had) text = 'You\'re in: the group is now encrypted for you'; else if (w.entries.length === 1) text = 'You got the group key for your new keys'; }
    else text = 'A group key arrived for other keys of yours. If you changed keys, press Join again.';
  }
  saveChats(); return { ...base, kind: 'sys', text };
}
const memberList = (cid, ids) => { const c = chat(cid); return (ids || Object.keys(c.members)).filter(id => c.members[id]).map(id => ({ id, n: BigInt('0x' + c.members[id]) })); };
async function sendGroupKey(cid, secret, ids) {
  for (const t of gkeyStyled(memberList(cid, ids), secret)) { const m = await sendRaw(cid, t); put(cid, await process(cid, { ...m, from: S.myId })); }
}
async function handOut(cid, ids) {
  const L = activeLink(cid); if (!L) return;
  await sendGroupKey(cid, L.s, ids);
  if (S.open === cid) renderLog();
}
async function rotateGroup(cid, removed) {
  const c = chat(cid), s = P.rnd(32);
  if (S.me) c.members[S.myId] = S.me.n.toString(16);
  await addLink(cid, s); c.keyOwner = S.myId; saveChats();
  await sendGroupKey(cid, s);
  if (removed && removed.length) put(cid, { id: -now(), out: true, date: Math.floor(now() / 1000), kind: 'sys', text: removed.map(who).join(', ') + ' left: new group key sent to everyone else' });
  if (S.open === cid) { renderHead(); renderLog(); }
}
async function startGroup() {
  const cid = S.open, c = chat(cid);
  try {
    c.members[S.myId] = S.me.n.toString(16);
    await addLink(cid, P.rnd(32)); c.keyOwner = S.myId; saveChats();
    const m = await sendRaw(cid, P.gjoinText(S.me, stNow())); put(cid, await process(cid, { ...m, from: S.myId }));
    renderAll();
  } catch (e) { say('barMsg', e.message, 'bad'); }
}
async function joinGroup() {
  const cid = S.open;
  try { const m = await sendRaw(cid, P.gjoinText(S.me, stNow())); put(cid, await process(cid, { ...m, from: S.myId })); renderAll(); }
  catch (e) { say('barMsg', e.message, 'bad'); }
}

// ---------- rendering ----------
function status(cid) {
  const c = S.chats[cid];
  if (c && (c.pending || (c.offer && !c.links.length))) return '<span class="chip inv">Invite</span>';
  if (c && c.links.length) return '<span class="chip on">Encrypted</span>';
  if (c && c.invitedAt) return '<span class="chip">Invited</span>';
  return '';
}
function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const order = (a, b) => (S.lastAt[b.id] || 0) - (S.lastAt[a.id] || 0) || a.idx - b.idx;
  const match = d => !q || d.title.toLowerCase().includes(q);
  const ds = S.dialogs.filter(d => !hidden(d.id) && match(d)).sort(order);
  const hs = S.dialogs.filter(d => hidden(d.id) && match(d)).sort(order);
  const item = d => {
    const col = COLORS[Math.abs([...d.id].reduce((h, ch) => h * 31 + ch.charCodeAt(0) | 0, 7)) % COLORS.length];
    const dot = S.unread[d.id] ? `<span class="dot${muted(d.id) ? ' quiet' : ''}" aria-label="New messages"></span>` : '';
    return `<button class="item" data-id="${esc(d.id)}" aria-current="${S.open === d.id}"><span class="av" style="background:${col}">${esc([...d.title][0] || '?')}</span><span class="t"><b>${esc(d.title)}${muted(d.id) ? ' <span class="muted" title="Muted">🔕</span>' : ''}</b>${status(d.id)}</span>${dot}</button>`;
  };
  const hiddenPart = hs.length ? `<button class="hidtoggle" id="hidToggle" aria-expanded="${S.showHidden}">${S.showHidden ? '▾' : '▸'} Hidden chats (${hs.length})</button>` +
    (S.showHidden ? hs.map(d => `<div class="hidrow"><span>${esc(d.title)}</span><button class="unhide" data-id="${esc(d.id)}">Unhide</button></div>`).join('') : '') : '';
  $('list').innerHTML = (ds.length ? ds.map(item).join('') : `<p class="hint" style="padding:14px">${q ? 'No chats match.' : 'No chats found.'}</p>`) + hiddenPart;
}
function renderHead() {
  const cid = S.open; if (!cid) return;
  const L = activeLink(cid), c = chat(cid);
  const lifeSel = L ? `<select id="life" aria-label="Key lifetime">${LIFE.map(([v, n]) => `<option value="${v}"${v === c.life ? ' selected' : ''}>${n}</option>`).join('')}</select>` : '';
  const G = isGroup(cid), nMem = Object.keys(c.members).length;
  const sub = L ? (G ? 'Encrypted group · ' + nMem + ' with Prime Chat' : 'Encrypted') + ' · secret <span class="mono">' + esc(L.fp) + '</span>' + (c.life ? ' · rotates ' + esc(lifeName(c.life)) : '') : 'Not encrypted yet';
  $('convHead').innerHTML = `<button class="back" id="back" aria-label="Back to chats">←</button><div class="t"><b>${esc(nameOf(cid))}</b><small>${sub}</small></div>${lifeSel}<button id="chatMenuBtn" aria-label="Chat options" title="Chat options">⋯</button>`;
  $('back').onclick = () => { $('vApp').classList.remove('chatopen'); S.open = null; renderList(); };
  $('chatMenuBtn').onclick = () => openChatMenu(cid);
  if ($('life')) $('life').onchange = e => setLife(Number(e.target.value));
}
function renderLog() {
  const cid = S.open, items = [...(S.view[cid] || new Map()).values()].filter(Boolean).sort((a, b) => a.date - b.date || a.id - b.id);
  const el = $('log'), atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  el.innerHTML = items.length ? items.map(it => {
    if (it.kind === 'sys') return `<div class="sys">${esc(it.text)} · ${hhmm(it.date)}</div>`;
    const cls = (it.out ? 'out' : 'in') + (it.kind === 'plain' ? ' plain' : '') + (it.kind === 'fail' ? ' fail' : '');
    const meta = it.kind === 'text' ? '🔒 ' + hhmm(it.date) : it.kind === 'plain' ? 'not encrypted · ' + hhmm(it.date) : hhmm(it.date);
    const name = isGroup(cid) && !it.out && it.who ? `<b class="who">${esc(who(it.who))}</b>` : '';
    if (it.kind === 'img') {
      const kb = it.meta.s > 1048576 ? (it.meta.s / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(it.meta.s / 1024)) + ' KB';
      const ratio = it.meta.w && it.meta.h ? `aspect-ratio:${it.meta.w}/${it.meta.h}` : '';
      const body = it.state === 'ready' ? `<img class="photo" src="${esc(it.src)}" alt="Photo" style="${ratio}">`
        : it.state === 'loading' ? `<span class="photo wait" style="${ratio}">Decrypting photo…</span>`
        : `<button class="loadimg" data-id="${esc(it.id)}">🖼 Photo · ${kb}${it.state === 'error' ? ' · failed, try again' : ' · Load'}</button>`;
      return `<div class="bub ${cls} pic">${name}${body}<span class="meta">🔒 ${hhmm(it.date)}</span></div>`;
    }
    return `<div class="bub ${cls}">${name}${esc(it.text)}<span class="meta">${meta}</span></div>`;
  }).join('') : '<div class="empty">No messages yet.</div>';
  if (atBottom || el.dataset.cid !== cid) el.scrollTop = el.scrollHeight;
  el.dataset.cid = cid;
  for (const it of items) if (it.kind === 'img' && it.state === 'idle' && it.meta.s < 5 * 1048576) loadImg(cid, it);
}

// ---------- style picker ----------
function openStyle() {
  const y = S.style;
  for (const r of document.querySelectorAll('input[name=smode]')) r.checked = r.value === y.mode;
  $('sOne').innerHTML = P.KEYS.map(k => `<option value="${k}"${k === y.one ? ' selected' : ''}>${esc(P.STY[k].name)}</option>`).join('');
  $('sOneRand').checked = y.one === 'random'; $('sOne').disabled = y.one === 'random';
  if (y.one === 'random') $('sOne').value = 'cjk';
  const three = Array.isArray(y.three) ? y.three : (y.pick3 || ['kana', 'hangul', 'cjk']);
  $('sThree').innerHTML = P.KEYS.map(k => `<label class="chipbox"><input type="checkbox" value="${k}"${three.includes(k) ? ' checked' : ''}> ${esc(P.STY[k].name)}</label>`).join('');
  $('sThreeRand').checked = y.three === 'random';
  styleUI(); $('styleDlg').showModal();
}
function readStyle() {
  const mode = (document.querySelector('input[name=smode]:checked') || {}).value || 'all';
  const picked = [...document.querySelectorAll('#sThree input:checked')].map(i => i.value);
  return { mode, one: $('sOneRand').checked ? 'random' : $('sOne').value, three: $('sThreeRand').checked ? 'random' : picked, pick3: picked.length === 3 ? picked : (S.style.pick3 || ['kana', 'hangul', 'cjk']) };
}
async function styleUI() {
  const y = readStyle();
  $('sOnePane').hidden = y.mode !== 'single'; $('sThreePane').hidden = y.mode !== 'three';
  $('sOne').disabled = y.one === 'random';
  const random3 = y.three === 'random';
  for (const i of document.querySelectorAll('#sThree input')) i.disabled = random3 || (!i.checked && document.querySelectorAll('#sThree input:checked').length >= 3);
  const bad = y.mode === 'three' && !random3 && y.three.length !== 3;
  $('sNote').textContent = bad ? 'Pick exactly 3 alphabets (' + y.three.length + ' picked).' : '';
  $('sDone').disabled = bad;
  if (bad) { $('sPreview').textContent = ''; return; }
  const keep = S.style; S.style = y; const st = stNow(); S.style = keep;
  const L = await P.makeLink(new Uint8Array(32));
  $('sPreview').textContent = (y.one === 'random' && y.mode === 'single') || (random3 && y.mode === 'three') ? 'For example (' + P.styleName(st) + '): ' + await P.sealText('See you at 7?', L, st) : await P.sealText('See you at 7?', L, st);
}
$('styleDlg').addEventListener('change', styleUI);
$('sDone').onclick = () => { S.style = readStyle(); saveStyle(); $('styleDlg').close(); if ($('styleBtn')) $('styleBtn').textContent = 'Style: ' + styleSummary(); };
$('sCancel').onclick = () => $('styleDlg').close();

// ---------- photos ----------
const IMG = new Map();
async function loadImg(cid, it) {
  if (it.state === 'loading' || it.state === 'ready') return;
  it.state = 'loading'; if (S.open === cid) renderLog();
  try {
    const blob = await TG.download(dlg(cid), it.msg);
    const bytes = await P.decryptFile(blob, P.unb64(it.meta.k));
    const url = URL.createObjectURL(new Blob([bytes], { type: /^image\/(jpeg|png)$/.test(it.meta.m) ? it.meta.m : 'image/jpeg' }));
    IMG.set(cid + ':' + it.id, url); it.src = url; it.state = 'ready';
  } catch (e) { console.warn('photo failed', e); it.state = 'error'; }
  if (S.open === cid) renderLog();
}
// Redraw the photo: removes hidden metadata (location, camera) and caps the size.
async function prepImage(file) {
  const bmp = await createImageBitmap(file);
  const sc = Math.min(1, 2560 / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
  const type = /png|gif|webp/.test(file.type) ? 'image/png' : 'image/jpeg';
  const blob = await new Promise((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('could not read this image'))), type, 0.88));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type, w, h, url: URL.createObjectURL(blob) };
}
async function sendPhotos(files) {
  const cid = S.open; if (!cid || !activeLink(cid)) return;
  for (const file of files) {
    if (!/^image\//.test(file.type)) { say('barMsg', 'Only photos can be sent for now.', 'bad'); continue; }
    say('barMsg', 'Encrypting photo…');
    try {
      await maybeRotate(cid, true);
      const L = activeLink(cid), img = await prepImage(file), { key, blob } = await P.encryptFile(img.bytes);
      const meta = { t: 'img', k: P.b64(key), m: img.type, w: img.w, h: img.h, s: img.bytes.length };
      say('barMsg', 'Sending photo…');
      const m = await TG.sendFile(dlg(cid), blob, await sealStyled(P.ctrlText(meta), L, 1024));
      IMG.set(cid + ':' + m.id, img.url);
      put(cid, { id: m.id, out: true, date: m.date, kind: 'img', meta, fp: L.fp, msg: m, state: 'ready', src: img.url });
      renderLog(); say('barMsg', '');
    } catch (e) { say('barMsg', 'Photo not sent: ' + e.message, 'bad'); }
  }
}

function renderBar() {
  const cid = S.open, c = chat(cid), bar = $('bar'); bar.hidden = false;
  if (c.pending) {
    bar.innerHTML = `<div class="banner"><span><b>${esc(nameOf(cid))}</b> wants to start an encrypted chat.</span><button id="accept">Accept</button></div><p class="msg" id="barMsg"></p>`;
    $('accept').onclick = accept; return;
  }
  if (!activeLink(cid) && isGroup(cid)) {
    if (c.offer && !c.joinedAt) {
      bar.innerHTML = `<div class="banner"><span><b>${esc(who(c.offer.from))}</b> started an encrypted group. Join to read and write.</span><button id="gjoin">Join</button></div><p class="msg" id="barMsg"></p>`;
      $('gjoin').onclick = joinGroup; return;
    }
    bar.innerHTML = c.joinedAt
      ? `<p class="hint" style="margin:0 0 8px">You asked to join. A member's Prime Chat sends you the group key automatically, usually within a few seconds, or within a couple of minutes if the person who started it is offline.</p><div class="row"><button id="gjoin">Ask again</button></div><p class="msg" id="barMsg"></p>`
      : `<p class="hint" style="margin:0 0 8px">Starts end-to-end encryption in this Telegram group. Everyone who wants to read along needs Prime Chat and presses Join. Members without it will only see 🔐 gibberish, so use this in groups where everyone has agreed to use Prime Chat.</p><div class="row"><button class="pri" id="gstart">Start encrypted group</button></div><p class="msg" id="barMsg"></p>`;
    if ($('gjoin')) $('gjoin').onclick = joinGroup; if ($('gstart')) $('gstart').onclick = startGroup; return;
  }
  if (!activeLink(cid)) {
    bar.innerHTML = c.invitedAt
      ? `<p class="hint" style="margin:0 0 8px">Invite sent. Waiting for ${esc(nameOf(cid))} to open Prime Chat and accept.</p><div class="row"><button id="inv">Send invite again</button></div><p class="msg" id="barMsg"></p>`
      : `<p class="hint" style="margin:0 0 8px">This sends an invite message into your Telegram chat with ${esc(nameOf(cid))}. When they accept in their own Prime Chat, everything after is encrypted automatically.</p><div class="row"><button class="pri" id="inv">Start encrypted chat</button></div><p class="msg" id="barMsg"></p>`;
    $('inv').onclick = () => invite(false); return;
  }
  if (document.getElementById('compose')) return;
  bar.innerHTML = `<div class="opts"><span>Messages are encrypted before they reach Telegram.</span><button type="button" id="styleBtn" class="stylebtn">Style: ${esc(styleSummary())}</button></div>
    <form class="compose" id="compose"><button type="button" id="attach" aria-label="Send a photo" title="Send a photo">📷</button><input type="file" id="pick" accept="image/*" multiple hidden><textarea id="text" rows="1" placeholder="Message, or paste a photo" aria-label="Message"></textarea><button class="pri">Send</button></form><p class="msg" id="barMsg"></p>`;
  $('attach').onclick = () => $('pick').click();
  $('pick').onchange = e => { sendPhotos([...e.target.files]); e.target.value = ''; };
  $('styleBtn').onclick = openStyle;
  const t = $('text');
  t.oninput = () => { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 160) + 'px'; };
  t.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('compose').requestSubmit(); } };
  t.onpaste = e => { const fs = [...(e.clipboardData || {}).files || []].filter(f => /^image\//.test(f.type)); if (fs.length) { e.preventDefault(); sendPhotos(fs); } };
  $('compose').onsubmit = e => { e.preventDefault(); send(); };
  t.focus();
}
const renderAll = () => { renderList(); if (S.open) { renderHead(); renderLog(); renderBar(); } };

// ---------- actions ----------
let lastHistory = {};
async function reprocessOpen() {
  const cid = S.open; if (!cid || !lastHistory[cid]) return;
  const v = new Map(); for (const m of lastHistory[cid]) v.set(m.id, await process(cid, m, false));
  for (const [id, it] of S.view[cid] || []) if (!v.has(id)) v.set(id, it);
  S.view[cid] = v; renderAll();
}
async function openChat(cid) {
  S.open = cid; S.unread[cid] = 0; updateBadge(); $('vApp').classList.add('chatopen');
  renderList(); renderHead(); $('log').innerHTML = '<div class="empty">Loading messages…</div>'; $('bar').hidden = true; $('bar').innerHTML = '';
  try {
    const ms = await TG.history(dlg(cid)); lastHistory[cid] = ms; if (ms.length) bump(cid, ms[ms.length - 1].date);
    const v = new Map(); for (const m of ms) v.set(m.id, await process(cid, m, false));
    if (S.open !== cid) return;
    S.view[cid] = v; renderAll(); maybeRotate(cid);
  } catch (e) { $('log').innerHTML = `<div class="empty">Couldn't load this chat: ${esc(e.message)}</div>`; }
}
const put = (cid, item) => { if (item) (S.view[cid] || (S.view[cid] = new Map())).set(item.id, item); };
async function sendRaw(cid, text) {
  if (text.length > 4096) throw new Error('Too long for one Telegram message. Shorten it, or pick a denser style such as Chinese or Korean.');
  const m = await TG.send(dlg(cid), text); bump(cid, m.date); renderList(); return m;
}
let armed = '';
async function invite(again) {
  const cid = S.open;
  if (again) { if (armed !== 'relink') { armed = 'relink'; say('barMsg', 'A new link replaces the current secret for new messages. Press "New link" again to send a fresh invite.', 'bad'); setTimeout(() => { armed = ''; }, 6000); return; } armed = ''; }
  try { const m = await sendRaw(cid, P.inviteText(S.me, stNow())); put(cid, await process(cid, m)); renderAll(); }
  catch (e) { say('barMsg', e.message, 'bad'); }
}
async function accept() {
  const cid = S.open, c = chat(cid); if (!c.pending) return;
  try {
    const s = P.rnd(32), m = await sendRaw(cid, P.acceptText(S.me, c.pending.n, s, stNow()));
    const L = await addLink(cid, s, { rsa: true });
    put(cid, { id: m.id, out: true, date: m.date, kind: 'sys', text: 'You accepted. Encrypted chat started, secret ' + L.fp });
    renderAll(); maybeRotate(cid);
  } catch (e) { say('barMsg', e.message, 'bad'); }
}
async function setLife(v) {
  const cid = S.open, c = chat(cid); c.life = v; saveChats();
  try { const m = await sendCtrl(cid, { t: 'life', v }); put(cid, { id: m.id, out: true, date: m.date, kind: 'sys', text: v ? 'You set keys to rotate ' + lifeName(v) : 'You set keys to be kept forever' }); } catch (e) { say('barMsg', e.message, 'bad'); }
  renderHead(); renderLog(); maybeRotate(cid);
}
async function send() {
  const cid = S.open, t = $('text'), text = t.value;
  if (!text.trim() || !activeLink(cid)) return;
  t.disabled = true;
  try {
    await maybeRotate(cid, true);
    const L = activeLink(cid), st = stNow(), m = await sendRaw(cid, await P.sealText(text, L, st));
    put(cid, { id: m.id, out: true, date: m.date, kind: 'text', text, st, fp: L.fp });
    t.value = ''; t.style.height = 'auto'; renderHead(); renderLog(); say('barMsg', '');
  } catch (e) { say('barMsg', 'Not sent: ' + e.message, 'bad'); }
  t.disabled = false; t.focus();
}
async function incoming(cid, m) {
  if (cid === S.myId) { await handleSelf(m); return; }
  bump(cid, m.date);
  if (hidden(cid)) return; // hidden chats are ignored completely
  if (S.view[cid] && S.view[cid].has(m.id)) return;
  if (!dlg(cid)) { try { setDialogs(await TG.dialogs()); } catch {} if (!dlg(cid)) return; }
  if (lastHistory[cid]) lastHistory[cid].push(m);
  const it = await process(cid, m, true);
  if (S.view[cid]) put(cid, it);
  const looking = S.open === cid && focused();
  if (S.open === cid) { renderHead(); renderLog(); if (!it || it.kind === 'sys') renderBar(); }
  if (!looking && !m.out && it && (it.kind === 'text' || it.kind === 'plain' || it.kind === 'img')) { S.unread[cid] = (S.unread[cid] || 0) + 1; notify(cid, it); }
  renderList(); updateBadge();
}

// ---------- desktop app: notifications and tray badge ----------
const DESK = window.primeDesktop || null;
const totalUnread = () => Object.entries(S.unread).filter(([cid]) => !muted(cid) && !hidden(cid)).reduce((a, [, n]) => a + (n || 0), 0);
function updateBadge() { if (DESK) DESK.unread(totalUnread()); }
function notify(cid, it) {
  if (!DESK || muted(cid) || store.get('pc.notify') === 'off' || typeof Notification === 'undefined') return;
  const pre = isGroup(cid) && it.who ? who(it.who) + ': ' : '';
  const body = pre + (it.kind === 'img' ? '🔒 🖼 Photo' : it.kind === 'text' ? (store.get('pc.notify') === 'name' ? '🔒 New encrypted message' : '🔒 ' + it.text) : it.text);
  const n = new Notification(nameOf(cid), { body: body.slice(0, 200), silent: false });
  n.onclick = () => { DESK.show(); if (S.open !== cid) openChat(cid); };
}
window.addEventListener('focus', () => { if (S.open && S.unread[S.open]) { S.unread[S.open] = 0; renderList(); updateBadge(); } });

// ---------- settings ----------
async function renderSettings() {
  $('acct').textContent = S.name ? 'Signed in to Telegram as ' + S.name + '.' : '';
  $('keyInfo').innerHTML = S.me ? `${P.bitlen(S.me.n)}-bit key · fingerprint <span class="mono">${esc(await P.fpKey(S.me.n))}</span>` : 'No keys yet.';
  $('skBox').hidden = true;
  for (const r of document.querySelectorAll('input[name=mode]')) r.checked = r.value === MODE;
  $('deskSec').hidden = !window.primeDesktop;
  for (const r of document.querySelectorAll('input[name=notify]')) r.checked = r.value === (store.get('pc.notify') || 'text');
}
const skOut = () => P.encodeAs(P.skBytes(S.me), 'asc', [2, 3]);
function wireSettings() {
  $('openSettings').onclick = async () => { await renderSettings(); $('settings').showModal(); };
  $('closeSettings').onclick = () => $('settings').close();
  $('showSk').onclick = () => { $('skText').textContent = skOut(); $('skBox').hidden = !$('skBox').hidden; };
  $('copySk').onclick = () => copy(skOut(), 'skMsg');
  $('restore').onclick = async () => {
    try { const d = P.decodeAny($('skIn').value); if (d.kind !== 'sk') throw new Error('That is not a private key backup.'); S.me = P.keysFromBytes(d.bytes); store.set('pc.me', P.b64(P.skBytes(S.me))); $('skIn').value = ''; await renderSettings(); await importSelf(); say('skMsg', 'Keys restored.', 'ok'); }
    catch (e) { say('skMsg', e.message, 'bad'); }
  };
  $('shareKeys').onclick = async () => {
    const p = $('sharePass').value;
    if (p.length < 10) return say('shareMsg', 'Use at least 10 characters. A few random words works well.', 'bad');
    say('shareMsg', 'Locking your keys…');
    try {
      const old = S.keyshares.slice();
      const m = await TG.selfSend(await P.keyshareText(S.me, p)); S.selfDone.add(m.id); $('sharePass').value = '';
      if (old.length) TG.selfDelete(old).catch(() => {});
      S.keyshares = [m.id]; S.keyshare = null;
      await resyncAll(false);
      say('shareMsg', 'Done. Open Prime Chat on the other device, sign in and enter the passphrase. The locked keys stay in Saved Messages until you remove them, so devices set to "forget" can get them back.', 'ok');
    } catch (e) { say('shareMsg', e.message, 'bad'); }
  };
  $('getKeys').onclick = async () => {
    const pass = $('getPass').value; if (!pass) return say('getMsg', 'Type the passphrase first.', 'bad');
    say('getMsg', 'Looking in Saved Messages…');
    try {
      let found = null;
      for (const m of await TG.selfHistory()) { const w = P.parseWire(m.text); if (w && w.type === 'keyshare') found = { id: m.id, bytes: w.bytes }; }
      if (!found) return say('getMsg', 'No key transfer found. On your other device, use "Send keys to my other devices" first.', 'bad');
      say('getMsg', 'Unlocking…');
      const K = await P.keyshareOpen(found.bytes, pass);
      if (S.me && K.n === S.me.n) { $('getPass').value = ''; return say('getMsg', 'This device already has those keys.', 'ok'); }
      S.me = K; store.set('pc.me', P.b64(P.skBytes(K))); $('getPass').value = '';
      S.selfDone.clear(); await importSelf(); await afterKeyChange(true);
      await renderSettings(); renderAll();
      say('getMsg', 'Done. This device now uses the same keys and reads your synced chats.', 'ok');
    } catch (e) { say('getMsg', e.message, 'bad'); }
  };
  $('dropShare').onclick = async () => {
    if (!S.keyshares.length) return say('shareMsg', 'There is no key transfer in your Saved Messages.', 'ok');
    try { await TG.selfDelete(S.keyshares); S.keyshares = []; S.keyshare = null; say('shareMsg', 'Removed the key transfer from Saved Messages.', 'ok'); } catch (e) { say('shareMsg', e.message, 'bad'); }
  };
  for (const r of document.querySelectorAll('input[name=notify]')) r.onchange = () => store.set('pc.notify', r.value);
  for (const r of document.querySelectorAll('input[name=mode]')) r.onchange = () => { setMode(r.value); say('modeMsg', r.value === 'forget' ? 'From now on this device forgets your keys and login when the app closes. Set up another device first, so you can get your keys back.' : 'This device will remember you.', r.value === 'forget' ? 'bad' : 'ok'); };
  let sure = false;
  $('regen').onclick = async () => {
    if (!sure) { sure = true; say('regenMsg', 'Existing encrypted chats keep working. Invites you sent but nobody accepted yet will stop working, and your other devices need the new keys. Press again to confirm.', 'bad'); return; }
    sure = false; $('settings').close(); await makeKeys(); await afterKeyChange(); await renderSettings(); $('settings').showModal();
    say('regenMsg', 'New keys ready. Your encrypted groups got your new public key. The old key transfer was removed: press "Send keys to my other devices" again so they get the new keys.', 'ok');
  };
  $('logout').onclick = async () => { busy('Signing out…'); await TG.logout(); store.set('pc.session', null); location.reload(); };
  let wipeSure = false;
  $('wipe').onclick = () => {
    if (!wipeSure) { wipeSure = true; say('acctMsg', 'This deletes your keys, chat secrets, API ID and login from this device. Press again to confirm.', 'bad'); return; }
    for (const k of ['pc.cfg', 'pc.me', 'pc.chats', 'pc.session', 'pc.style', 'pc.mode']) { try { ls.removeItem(k); ss.removeItem(k); } catch {} }
    location.reload();
  };
}
// After this device's keys change: drop stale key transfers, re-post chat secrets locked with the
// new key, and tell each encrypted group the new public key so members resend the group key.
async function afterKeyChange(gotFromOtherDevice) {
  if (!gotFromOtherDevice && S.keyshares.length) { TG.selfDelete(S.keyshares).catch(() => {}); S.keyshares = []; S.keyshare = null; }
  await resyncAll(!gotFromOtherDevice);
  for (const [cid, c] of Object.entries(S.chats)) {
    if (!isGroup(cid) || !c.links.length) continue;
    if (c.members[S.myId] === S.me.n.toString(16)) continue;
    try { const m = await sendRaw(cid, P.gjoinText(S.me, stNow())); put(cid, await process(cid, { ...m, from: S.myId })); } catch (e) { console.warn('re-announce failed', e); }
  }
}
// Post any secrets that are not yet in Saved Messages (for example after a key transfer or new keys).
async function resyncAll(force) {
  for (const [cid, c] of Object.entries(S.chats)) for (const L of c.links) {
    if (L.syncId && !force) continue;
    try { const exp = c.life ? Math.floor(L.t / 1000) + c.life + 3600 : 0; const m = await TG.selfSend(P.syncText(S.me, cid, L.s, exp)); if (L.syncId) TG.selfDelete([L.syncId]).catch(() => {}); L.syncId = m.id; S.selfDone.add(m.id); } catch (e) { console.warn(e); }
  }
  saveChats();
}

// ---------- startup ----------
async function makeKeys() {
  busy('Making your keys from two random primes…');
  const t = performance.now();
  S.me = await P.makeKeys(512, n => busy(`Making your keys: tested ${n} candidate primes…`));
  store.set('pc.me', P.b64(P.skBytes(S.me)));
  busy(`Keys ready in ${((performance.now() - t) / 1000).toFixed(1)} s`); await new Promise(r => setTimeout(r, 500)); busy('');
}
let answer = null;
function ask(kind, hint) {
  show('vLogin'); busy('');
  const L = { phone: ['Phone number', 'With country code, for example +65 9123 4567', 'tel'], code: ['Login code', 'Telegram sent you a code in the Telegram app (or by SMS).', 'text'], password: ['Two-step verification password', hint ? 'Hint: ' + hint : 'Your Telegram cloud password.', 'password'] }[kind];
  $('loginLabel').textContent = L[0]; $('loginHint').textContent = L[1]; const i = $('loginIn'); i.type = L[2]; i.value = ''; i.focus();
  $('loginBtn').disabled = false;
  return new Promise(res => { answer = v => { busy('Talking to Telegram…'); res(v); }; });
}
ask.error = e => { busy(''); show('vLogin'); say('loginMsg', e.message || String(e), 'bad'); };
function chooseKeys() {
  show('vKeys'); busy(''); $('keysPass').focus();
  return new Promise(res => {
    $('keysForm').onsubmit = async e => {
      e.preventDefault(); say('keysMsg', 'Unlocking…');
      try { S.me = await P.keyshareOpen(S.keyshare.bytes, $('keysPass').value); store.set('pc.me', P.b64(P.skBytes(S.me))); res(); }
      catch (err) { say('keysMsg', err.message, 'bad'); }
    };
    $('keysNew').onclick = async () => { await makeKeys(); res(); };
  });
}
async function connect() {
  busy('Connecting to Telegram…');
  try {
    const session = await TG.connect(S.cfg, store.get('pc.session'), ask);
    store.set('pc.session', session);
    const me = await TG.whoami(); S.name = me.name; S.myId = me.id;
    busy('Reading your Saved Messages…');
    await importSelf();
    if (!S.me) { if (S.keyshare) await chooseKeys(); else await makeKeys(); busy('Syncing chats from your other devices…'); S.selfDone.clear(); await importSelf(); }
    setDialogs(await TG.dialogs());
    TG.onMessage((cid, m) => incoming(cid, m).catch(console.error));
    show('vApp'); busy(''); renderList();
    await tick(); setInterval(() => tick().catch(console.error), 30000);
  } catch (e) {
    console.error(e); busy(''); show('vSetup'); say('setupMsg', 'Could not connect: ' + (e.message || e) + '. Check the api_id and api_hash.', 'bad');
  }
}
$('setupForm').onsubmit = e => {
  e.preventDefault();
  const id = $('apiId').value.trim(), hash = $('apiHash').value.trim();
  if (!/^\d+$/.test(id) || !/^[0-9a-f]{32}$/i.test(hash)) return say('setupMsg', 'The api_id is a number and the api_hash is 32 letters and digits.', 'bad');
  S.cfg = { apiId: id, apiHash: hash }; store.set('pc.cfg', JSON.stringify(S.cfg)); start();
};
$('loginForm').onsubmit = e => { e.preventDefault(); const v = $('loginIn').value.trim(); if (!v || !answer) return; say('loginMsg', ''); $('loginBtn').disabled = true; const a = answer; answer = null; a(v); };
$('list').onclick = e => {
  if (e.target.closest('#hidToggle')) { S.showHidden = !S.showHidden; renderList(); return; }
  const u = e.target.closest('.unhide'); if (u) { delete S.prefs.hidden[u.dataset.id]; savePrefs(); renderList(); return; }
  const b = e.target.closest('.item'); if (b) openChat(b.dataset.id);
};
// ---------- chat menu: mute, hide, new key ----------
function openChatMenu(cid) {
  const L = activeLink(cid), G = isGroup(cid);
  $('cmTitle').textContent = nameOf(cid);
  $('cmMute').textContent = muted(cid) ? '🔔 Unmute notifications' : '🔕 Mute notifications';
  $('cmKey').hidden = !L; $('cmKey').textContent = G ? '🔄 New group key' : '🔄 New link (fresh invite)';
  $('cmKey').onclick = () => { $('chatMenu').close(); if (G) rotateGroup(cid).catch(e => say('barMsg', e.message, 'bad')); else { armed = 'relink'; invite(true); } };
  $('cmMute').onclick = () => { if (muted(cid)) delete S.prefs.muted[cid]; else S.prefs.muted[cid] = true; savePrefs(); $('chatMenu').close(); renderList(); updateBadge(); };
  $('cmHide').onclick = () => {
    S.prefs.hidden[cid] = true; savePrefs(); $('chatMenu').close();
    if (S.open === cid) { S.open = null; $('vApp').classList.remove('chatopen'); $('convHead').innerHTML = '<div class="t"><b>Pick a chat</b><small>Hidden chats are at the bottom of the list.</small></div>'; $('log').innerHTML = '<div class="empty">Chat hidden. Prime Chat ignores it until you unhide it.</div>'; $('bar').hidden = true; }
    renderList(); updateBadge();
  };
  $('chatMenu').showModal();
}
$('cmClose').onclick = () => $('chatMenu').close();
$('search').oninput = renderList;
$('log').onclick = e => {
  const b = e.target.closest('.loadimg');
  if (b) { const it = (S.view[S.open] || new Map()).get(isNaN(b.dataset.id) ? b.dataset.id : Number(b.dataset.id)); if (it) { it.state = 'idle'; loadImg(S.open, it); } return; }
  const im = e.target.closest('img.photo'); if (im) { $('viewImg').src = im.src; $('viewer').showModal(); }
};
$('viewer').onclick = () => $('viewer').close();
const conv = document.querySelector('.conv');
conv.addEventListener('dragover', e => { if (S.open && activeLink(S.open) && [...e.dataTransfer.items].some(i => i.kind === 'file')) { e.preventDefault(); conv.classList.add('drop'); } });
conv.addEventListener('dragleave', e => { if (!conv.contains(e.relatedTarget)) conv.classList.remove('drop'); });
conv.addEventListener('drop', e => { conv.classList.remove('drop'); const fs = [...e.dataTransfer.files].filter(f => /^image\//.test(f.type)); if (fs.length && S.open && activeLink(S.open)) { e.preventDefault(); sendPhotos(fs); } });
// Coming back to the app: answer rotations that arrived while it was in the background.
window.addEventListener('focus', () => { if (S.myId) { tick().catch(console.error); if (S.open) reprocessOpen().catch(console.error); } });
wireSettings();

async function start() {
  if (!window.crypto || !crypto.subtle) { document.body.innerHTML = '<p style="padding:24px">Prime Chat needs a secure page: open it from https:// or http://localhost.</p>'; return; }
  await loadChats();
  try { const s = store.get('pc.me'); if (s) S.me = P.keysFromBytes(P.unb64(s)); } catch { S.me = null; }
  if (!S.cfg) { show('vSetup'); return; }
  await connect();
}
window.PCApp = { S, incoming, tick, chat };
start();
})();
