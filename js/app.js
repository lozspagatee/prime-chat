// Prime Chat app: UI, chat state, and the Telegram transport (GramJS).
(() => {
'use strict';
const P = window.PC, $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  json(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
};
const say = (id, t, cls = '') => { const e = $(id); e.textContent = t; e.className = 'msg ' + cls; };
const busy = t => { $('busy').hidden = !t; if (t) $('busyText').textContent = t; };
const show = v => { for (const id of ['vSetup', 'vLogin', 'vApp']) $(id).hidden = id !== v; };
const hhmm = d => new Date(d * 1000).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' });
const COLORS = ['#2457d6', '#0f8a5f', '#b4461c', '#7b3fd0', '#0b7a8c', '#a3337a', '#5c6b12'];
async function copy(text, id) { try { await navigator.clipboard.writeText(text); say(id, 'Copied.', 'ok'); } catch { say(id, 'Copy was blocked. Select the text and copy it by hand.', 'bad'); } }

// ---------- Telegram transport (replaceable for tests via window.PC_TRANSPORT) ----------
const norm = m => ({ id: m.id, out: !!m.out, text: m.message || '', media: !!m.media && !m.message, date: m.date });
const RealTG = {
  async connect(cfg, session, ask) {
    const { TelegramClient, StringSession } = window.GramJS;
    const c = new TelegramClient(new StringSession(session || ''), Number(cfg.apiId), cfg.apiHash, { connectionRetries: 5, useWSS: true });
    c.setParseMode(undefined);
    await c.start({
      phoneNumber: () => ask('phone'),
      phoneCode: () => ask('code'),
      password: hint => ask('password', hint),
      onError: e => { ask.error(e); return false; }
    });
    this.c = c;
    return c.session.save();
  },
  async whoami() { const u = await this.c.getMe(); return [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'you'; },
  async dialogs() {
    const ds = await this.c.getDialogs({ limit: 200 });
    return ds.filter(d => d.isUser && d.entity && !d.entity.bot && !d.entity.self && !d.entity.deleted)
      .map(d => ({ id: String(d.id), title: d.title || d.name || 'Unknown', entity: d.entity }));
  },
  async history(d) { return (await this.c.getMessages(d.entity, { limit: 100 })).reverse().map(norm); },
  async send(d, text) { return norm(await this.c.sendMessage(d.entity, { message: text, parseMode: false, linkPreview: false })); },
  onMessage(fn) { this.c.addEventHandler(ev => { const m = ev.message; if (m && m.chatId != null) fn(String(m.chatId), norm(m)); }, new window.GramJS.NewMessage({})); },
  async logout() { try { await this.c.invoke(new window.GramJS.Api.auth.LogOut()); } catch {} }
};
const TG = window.PC_TRANSPORT || RealTG;

// ---------- state ----------
// chats[cid] = { links:[{s,id,fp,t,mine}], theirN, invitedAt, pending:{n,date} }
const S = { cfg: store.json('pc.cfg', null), me: null, chats: {}, dialogs: [], open: null, view: {}, unread: {}, style: store.get('pc.style') || 'mix', name: '' };
async function loadChats() {
  const raw = store.json('pc.chats', {});
  for (const [cid, c] of Object.entries(raw)) {
    const links = [];
    for (const l of c.links || []) links.push(await P.makeLink(P.unb64(l.s), { t: l.t, mine: l.mine }));
    S.chats[cid] = { links, theirN: c.theirN ? BigInt(c.theirN) : null, invitedAt: c.invitedAt || 0, pending: c.pending ? { n: BigInt(c.pending.n), date: c.pending.date } : null };
  }
}
function saveChats() {
  const o = {};
  for (const [cid, c] of Object.entries(S.chats)) o[cid] = { links: c.links.map(l => ({ s: P.b64(l.s), t: l.t, mine: l.mine })), theirN: c.theirN ? c.theirN.toString() : null, invitedAt: c.invitedAt, pending: c.pending ? { n: c.pending.n.toString(), date: c.pending.date } : null };
  store.set('pc.chats', JSON.stringify(o));
}
const chat = cid => S.chats[cid] || (S.chats[cid] = { links: [], theirN: null, invitedAt: 0, pending: null });
const allLinks = cid => [...chat(cid).links, ...Object.entries(S.chats).filter(([k]) => k !== cid).flatMap(([, c]) => c.links)];
const activeLink = cid => { const l = chat(cid).links; return l[l.length - 1] || null; };
async function addLink(cid, s, mine) {
  const L = await P.makeLink(s, { mine }), c = chat(cid);
  if (!c.links.some(l => l.fp === L.fp)) { c.links.push(L); c.links = c.links.slice(-8); }
  c.pending = null; saveChats(); return L;
}
const dlg = cid => S.dialogs.find(d => d.id === cid);
const nameOf = cid => (dlg(cid) || {}).title || 'They';

// ---------- turning a Telegram message into a chat item ----------
async function process(cid, m) {
  const base = { id: m.id, out: m.out, date: m.date };
  if (m.media) return { ...base, kind: 'plain', text: '(photo, sticker or file)' };
  const w = P.parseWire(m.text), c = chat(cid);
  if (!w) return { ...base, kind: 'plain', text: m.text };
  if (w.type === 'invite') {
    if (m.out) { c.invitedAt = Math.max(c.invitedAt, m.date); saveChats(); return { ...base, kind: 'sys', text: 'You sent an encrypted-chat invite' }; }
    c.theirN = w.n;
    const linkedAfter = c.links.some(l => l.t / 1000 >= m.date);
    if (!linkedAfter && (!c.pending || c.pending.date <= m.date)) c.pending = { n: w.n, date: m.date };
    saveChats();
    return { ...base, kind: 'sys', text: nameOf(cid) + ' sent an encrypted-chat invite' };
  }
  if (w.type === 'accept') {
    if (m.out) { if (c.pending && c.pending.date <= m.date) { c.pending = null; saveChats(); } return { ...base, kind: 'sys', text: 'You accepted. Encrypted chat started.' }; }
    const s = S.me && P.rsaDec(w.enc, S.me);
    if (!s) return { ...base, kind: 'sys', text: nameOf(cid) + ' accepted an invite made with an older key. Send a new invite.' };
    c.theirN = w.n; const L = await addLink(cid, s, true);
    return { ...base, kind: 'sys', text: nameOf(cid) + ' accepted. Encrypted chat started, secret ' + L.fp };
  }
  if (w.type === 'msg') {
    const r = await P.unseal(w.bytes, allLinks(cid));
    return r ? { ...base, kind: 'text', text: r.text, st: w.st } : { ...base, kind: 'fail', text: 'Encrypted message this device can\'t open. It was made with a link stored somewhere else.' };
  }
  return { ...base, kind: 'sys', text: 'A Prime Chat ' + ({ pk: 'public key', sk: 'private key backup', link: 'link code' }[w.type] || 'item') + ' was posted here.' };
}

// ---------- rendering ----------
function status(cid) {
  const c = S.chats[cid];
  if (c && c.pending) return '<span class="chip inv">Invite</span>';
  if (c && c.links.length) return '<span class="chip on">Encrypted</span>';
  if (c && c.invitedAt) return '<span class="chip">Invited</span>';
  return '';
}
function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const ds = S.dialogs.filter(d => !q || d.title.toLowerCase().includes(q));
  $('list').innerHTML = ds.length ? ds.map(d => {
    const col = COLORS[Math.abs([...d.id].reduce((h, ch) => h * 31 + ch.charCodeAt(0) | 0, 7)) % COLORS.length];
    return `<button class="item" data-id="${esc(d.id)}" aria-current="${S.open === d.id}"><span class="av" style="background:${col}">${esc([...d.title][0] || '?')}</span><span class="t"><b>${esc(d.title)}</b>${status(d.id)}</span>${S.unread[d.id] ? '<span class="dot" aria-label="New messages"></span>' : ''}</button>`;
  }).join('') : `<p class="hint" style="padding:14px">${q ? 'No chats match.' : 'No one-to-one chats found.'}</p>`;
}
function renderHead() {
  const cid = S.open; if (!cid) return;
  const L = activeLink(cid);
  $('convHead').innerHTML = `<button class="back" id="back" aria-label="Back to chats">←</button><div class="t"><b>${esc(nameOf(cid))}</b><small>${L ? 'Encrypted · secret <span class="mono">' + esc(L.fp) + '</span>' : 'Not encrypted yet'}</small></div>${L ? '<button id="relink">New link</button>' : ''}`;
  $('back').onclick = () => { $('vApp').classList.remove('chatopen'); S.open = null; renderList(); };
  if ($('relink')) $('relink').onclick = () => invite(true);
}
function renderLog() {
  const cid = S.open, items = [...(S.view[cid] || new Map()).values()].sort((a, b) => a.date - b.date || a.id - b.id);
  const el = $('log'), atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  el.innerHTML = items.length ? items.map(it => {
    if (it.kind === 'sys') return `<div class="sys">${esc(it.text)} · ${hhmm(it.date)}</div>`;
    const cls = (it.out ? 'out' : 'in') + (it.kind === 'plain' ? ' plain' : '') + (it.kind === 'fail' ? ' fail' : '');
    const meta = it.kind === 'text' ? '🔒 ' + hhmm(it.date) : it.kind === 'plain' ? 'not encrypted · ' + hhmm(it.date) : hhmm(it.date);
    return `<div class="bub ${cls}">${esc(it.text)}<span class="meta">${meta}</span></div>`;
  }).join('') : '<div class="empty">No messages yet.</div>';
  if (atBottom || el.dataset.cid !== cid) el.scrollTop = el.scrollHeight;
  el.dataset.cid = cid;
}
const styleOpts = () => Object.keys(P.STY).map(k => `<option value="${k}"${k === S.style ? ' selected' : ''}>${esc(P.STY[k].name)}</option>`).join('');
function renderBar() {
  const cid = S.open, c = chat(cid), bar = $('bar'); bar.hidden = false;
  if (c.pending) {
    bar.innerHTML = `<div class="banner"><span><b>${esc(nameOf(cid))}</b> wants to start an encrypted chat.</span><button id="accept">Accept</button></div><p class="msg" id="barMsg"></p>`;
    $('accept').onclick = accept; return;
  }
  if (!activeLink(cid)) {
    bar.innerHTML = c.invitedAt
      ? `<p class="hint" style="margin:0 0 8px">Invite sent. Waiting for ${esc(nameOf(cid))} to open Prime Chat and accept. Both of you need to be in this chat.</p><div class="row"><button id="inv">Send invite again</button></div><p class="msg" id="barMsg"></p>`
      : `<p class="hint" style="margin:0 0 8px">This sends an invite message into your Telegram chat with ${esc(nameOf(cid))}. When they accept in their own Prime Chat, everything after is encrypted automatically.</p><div class="row"><button class="pri" id="inv">Start encrypted chat</button></div><p class="msg" id="barMsg"></p>`;
    $('inv').onclick = () => invite(false); return;
  }
  bar.innerHTML = `<div class="opts"><span>Messages are encrypted before they reach Telegram.</span><label class="row" style="gap:6px">Style <select id="style">${styleOpts()}</select></label></div>
    <form class="compose" id="compose"><textarea id="text" rows="1" placeholder="Message" aria-label="Message"></textarea><button class="pri">Send</button></form><p class="msg" id="barMsg"></p>`;
  $('style').onchange = e => { S.style = e.target.value; store.set('pc.style', S.style); };
  const t = $('text');
  t.oninput = () => { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 160) + 'px'; };
  t.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('compose').requestSubmit(); } };
  $('compose').onsubmit = e => { e.preventDefault(); send(); };
  t.focus();
}
const renderAll = () => { renderList(); if (S.open) { renderHead(); renderLog(); renderBar(); } };

// ---------- actions ----------
async function openChat(cid) {
  S.open = cid; S.unread[cid] = 0; $('vApp').classList.add('chatopen');
  renderList(); renderHead(); $('log').innerHTML = '<div class="empty">Loading messages…</div>'; $('bar').hidden = true;
  try {
    const ms = await TG.history(dlg(cid)), v = new Map();
    for (const m of ms) v.set(m.id, await process(cid, m));
    if (S.open !== cid) return;
    S.view[cid] = v; renderAll();
  } catch (e) { $('log').innerHTML = `<div class="empty">Couldn't load this chat: ${esc(e.message)}</div>`; }
}
async function put(cid, item) { (S.view[cid] || (S.view[cid] = new Map())).set(item.id, item); }
async function sendRaw(cid, text) {
  if (text.length > 4096) throw new Error('Too long for one Telegram message. Shorten it, or pick a denser style such as Chinese or Korean.');
  return TG.send(dlg(cid), text);
}
async function invite(again) {
  const cid = S.open; if (again && !confirm2('relink')) return;
  try { const m = await sendRaw(cid, P.inviteText(S.me, S.style)); chat(cid).invitedAt = m.date; saveChats(); await put(cid, await process(cid, m)); renderAll(); }
  catch (e) { say('barMsg', e.message, 'bad'); }
}
let armed = '';
function confirm2(what) { if (armed === what) { armed = ''; return true; } armed = what; say('barMsg', 'A new link replaces the current secret for new messages. Press "New link" again to send a fresh invite.', 'bad'); setTimeout(() => { if (armed === what) armed = ''; }, 6000); return false; }
async function accept() {
  const cid = S.open, c = chat(cid); if (!c.pending) return;
  try {
    const s = P.rnd(32), m = await sendRaw(cid, P.acceptText(S.me, c.pending.n, s, S.style));
    const L = await addLink(cid, s, true);
    await put(cid, { id: m.id, out: true, date: m.date, kind: 'sys', text: 'You accepted. Encrypted chat started, secret ' + L.fp });
    renderAll();
  } catch (e) { say('barMsg', e.message, 'bad'); }
}
async function send() {
  const cid = S.open, t = $('text'), text = t.value, L = activeLink(cid);
  if (!text.trim() || !L) return;
  t.disabled = true;
  try {
    const m = await sendRaw(cid, await P.sealText(text, L, S.style));
    await put(cid, { id: m.id, out: true, date: m.date, kind: 'text', text, st: S.style });
    t.value = ''; t.style.height = 'auto'; renderLog(); say('barMsg', '');
  } catch (e) { say('barMsg', 'Not sent: ' + e.message, 'bad'); }
  t.disabled = false; t.focus();
}
async function incoming(cid, m) {
  if (S.view[cid] && S.view[cid].has(m.id)) return;
  if (!dlg(cid)) { try { S.dialogs = await TG.dialogs(); } catch {} if (!dlg(cid)) return; }
  const it = await process(cid, m);
  if (S.view[cid]) await put(cid, it);
  if (S.open === cid) { renderHead(); renderLog(); if (it.kind === 'sys') renderBar(); }
  else if (!m.out) S.unread[cid] = (S.unread[cid] || 0) + 1;
  renderList();
}

// ---------- settings ----------
async function renderSettings() {
  $('acct').textContent = S.name ? 'Signed in to Telegram as ' + S.name + '.' : '';
  $('keyInfo').innerHTML = S.me ? `${P.bitlen(S.me.n)}-bit key · fingerprint <span class="mono">${esc(await P.fpKey(S.me.n))}</span>` : 'No keys yet.';
  $('skBox').hidden = true;
}
const skOut = () => P.encodeAs(P.skBytes(S.me), 'asc', [2, 3]);
function wireSettings() {
  $('openSettings').onclick = async () => { await renderSettings(); $('settings').showModal(); };
  $('closeSettings').onclick = () => $('settings').close();
  $('showSk').onclick = () => { $('skText').textContent = skOut(); $('skBox').hidden = !$('skBox').hidden; };
  $('copySk').onclick = () => copy(skOut(), 'skMsg');
  $('restore').onclick = async () => {
    try { const d = P.decodeAny($('skIn').value); if (d.kind !== 'sk') throw new Error('That is not a private key backup.'); S.me = P.keysFromBytes(d.bytes); store.set('pc.me', P.b64(P.skBytes(S.me))); $('skIn').value = ''; await renderSettings(); say('skMsg', 'Keys restored.', 'ok'); }
    catch (e) { say('skMsg', e.message, 'bad'); }
  };
  let sure = false;
  $('regen').onclick = async () => {
    if (!sure) { sure = true; say('regenMsg', 'Existing encrypted chats keep working. Invites you sent but nobody accepted yet will stop working. Press again to confirm.', 'bad'); return; }
    sure = false; $('settings').close(); await makeKeys(); await renderSettings(); $('settings').showModal(); say('regenMsg', 'New keys ready.', 'ok');
  };
  $('logout').onclick = async () => { busy('Signing out…'); await TG.logout(); store.set('pc.session', null); location.reload(); };
  let wipeSure = false;
  $('wipe').onclick = () => {
    if (!wipeSure) { wipeSure = true; say('acctMsg', 'This deletes your keys, links, API ID and login from this browser. Encrypted chats can no longer be read here. Press again to confirm.', 'bad'); return; }
    for (const k of ['pc.cfg', 'pc.me', 'pc.chats', 'pc.session', 'pc.style']) store.set(k, null); location.reload();
  };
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
async function connect() {
  busy('Connecting to Telegram…');
  try {
    const session = await TG.connect(S.cfg, store.get('pc.session'), ask);
    store.set('pc.session', session);
    S.name = await TG.whoami();
    S.dialogs = await TG.dialogs();
    TG.onMessage((cid, m) => incoming(cid, m).catch(console.error));
    show('vApp'); busy(''); renderList();
  } catch (e) {
    busy(''); show('vSetup'); say('setupMsg', 'Could not connect: ' + (e.message || e) + '. Check the api_id and api_hash.', 'bad');
  }
}
$('setupForm').onsubmit = e => {
  e.preventDefault();
  const id = $('apiId').value.trim(), hash = $('apiHash').value.trim();
  if (!/^\d+$/.test(id) || !/^[0-9a-f]{32}$/i.test(hash)) return say('setupMsg', 'The api_id is a number and the api_hash is 32 letters and digits.', 'bad');
  S.cfg = { apiId: id, apiHash: hash }; store.set('pc.cfg', JSON.stringify(S.cfg)); start();
};
$('loginForm').onsubmit = e => { e.preventDefault(); const v = $('loginIn').value.trim(); if (!v || !answer) return; say('loginMsg', ''); $('loginBtn').disabled = true; const a = answer; answer = null; a(v); };
$('list').onclick = e => { const b = e.target.closest('.item'); if (b) openChat(b.dataset.id); };
$('search').oninput = renderList;
wireSettings();

async function start() {
  if (!window.crypto || !crypto.subtle) { document.body.innerHTML = '<p style="padding:24px">Prime Chat needs a secure page: open it from https:// or http://localhost.</p>'; return; }
  await loadChats();
  try { const s = store.get('pc.me'); if (s) S.me = P.keysFromBytes(P.unb64(s)); } catch { S.me = null; }
  if (!S.cfg) { show('vSetup'); return; }
  if (!S.me) await makeKeys();
  await connect();
}
window.PCApp = { S, incoming };
start();
})();
