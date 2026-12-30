'use strict';
// Each player owns one document (a or b) and only ever writes their own, so phones cannot conflict.
// Documents travel AES-GCM encrypted. The room address and key are both derived from the room code (slowly, so
// guessing codes is expensive). The code itself never leaves the two phones; the link carries it in its #fragment.
const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const GAMES = {
  know: ['How well do you know me?', 'Answer for yourself, then guess for them.'],
  same: ['Same brain', 'One prompt, two secret answers. Do they match?'],
  pick: ['This or that', 'Quick picks. Find out where you differ.'],
  lies: ['Two truths and a lie', 'Write three. Can they spot the fake?'],
  jar: ['Question jar', 'Write honestly. Nobody sees until you both answer.'],
};
const JARS = { light: ['Easy', 'Warm and a bit silly.'], real: ['Honest', 'Things worth saying out loud.'], deep: ['Deep', 'For a quiet night. Passing is always okay.'] };
const REACT = ['Love this', 'Tell me more', "Didn't expect that", 'Thank you for telling me'];
const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('honestly:' + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('honestly:' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('honestly:' + k); } catch {} },
};
const b64 = u => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I/L
const newCode = () => { let s = ''; while (s.length < 6) { const n = crypto.getRandomValues(new Uint8Array(1))[0]; if (n < 248) s += ABC[n % 31]; } return s; };
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const goodCode = c => c.length === 6 && [...c].every(x => ABC.includes(x));
async function derive(code) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  const u = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('honestly-room-v1'), iterations: 600000 }, base, 384));
  return { id: b64(u.slice(0, 16)), key: await crypto.subtle.importKey('raw', u.slice(16), 'AES-GCM', false, ['encrypt', 'decrypt']) };
}
const rand = n => b64(crypto.getRandomValues(new Uint8Array(n)));
const blank = () => ({ v: 0, name: '', a: {}, g: {}, n: {}, r: {}, ok: {} });

let room = null, key = null, slot = null, docs = { a: null, b: null };
let screen = 'home', draft = {}, later = {}, clients = [], seen = 0, sendTimer, settled = false;
const other = () => (slot === 'a' ? 'b' : 'a');
const mine = () => docs[slot], theirs = () => docs[other()] || blank();
const pname = () => theirs().name || 'your person';
const online = () => Date.now() - seen < 40000;

/* ---------- sync ---------- */
async function seal(o) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(o))));
  const out = new Uint8Array(12 + c.length); out.set(iv); out.set(c, 12); return out;
}
async function unseal(buf) {
  const u = Uint8Array.from(buf);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, key, u.slice(12))));
}
const topic = t => `honestly-game/${room.id}/${t}`;
async function publish(t, o, retain) {
  const p = await seal(o);
  for (const c of clients) if (c.connected) c.publish(topic(t), p, { retain, qos: 1 });
}
const sendDoc = () => { clearTimeout(sendTimer); sendTimer = setTimeout(() => slot && publish(slot, mine(), true), 60); };
const ping = hello => slot && publish('ping', { s: slot, hello }, false);
function save() { mine().v++; persist(); sendDoc(); render(); }
function persist() { store.set('room:' + room.id, { slot, docs, later }); }
async function receive(t, buf, packet) {
  let o; try { o = await unseal(buf); } catch { return; }
  const kind = t.split('/').pop();
  if (kind === 'ping') {
    if (slot && o.s === other()) { const was = online(); seen = Date.now(); if (o.hello) sendDoc(); if (!was) render(); }
    return;
  }
  if (kind !== 'a' && kind !== 'b') return;
  if (slot && kind === other() && !packet.retain) seen = Date.now();
  if (docs[kind] && o.v <= docs[kind].v) return;
  const fresh = slot && kind === other() && !docs[kind];
  docs[kind] = { ...blank(), ...o };
  if (slot) persist();
  if (fresh) toast(`${pname()} is here`);
  render();
}
function connect() {
  clients = BROKERS.map(url => {
    const c = mqtt.connect(url, { clientId: 'h' + rand(9), reconnectPeriod: 3000, connectTimeout: 8000 });
    c.on('connect', () => {
      c.subscribe(topic('+'), { qos: 1 });
      setTimeout(() => { settled = true; if (slot) { sendDoc(); ping(true); } render(); }, 1500);
    });
    c.on('close', render); c.on('error', () => {});
    c.on('message', receive);
    return c;
  });
  setTimeout(() => { settled = true; render(); }, 9000);
  setInterval(() => { ping(false); if (screen === 'home') render(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { sendDoc(); ping(true); } });
}

/* ---------- game logic ---------- */
function order(g) { // same shuffle on both phones, seeded by the room
  let h = 2166136261; for (const c of room.id + g) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const r = () => { h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x6d2b79f5 | 0; return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
  const l = DECKS[g].map((_, i) => i);
  if (g !== 'lies') for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
  return l;
}
const kOf = (g, i) => `${g}:${i}`;
const both = k => !!(mine().a[k] && theirs().a[k]);
function current(g) {
  const i = order(g).find(i => { const k = kOf(g, i); return !mine().n[k] && !(later[k] && !theirs().a[k]); });
  return i === undefined ? null : i;
}
const norm = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]/gu, '').replace(/^(the|an|a)(?=.{3})/, '');
const plain = s => { const w = String(s).trim().replace(/^(the|an|a)\s+/i, ''); return norm(w) || w; };
// "Me" and "you" mean opposite people on the two phones, so compare them as names.
function person(s, d, o) {
  const p = plain(s);
  if (['me', 'i', 'myself', plain(d.name)].includes(p)) return '@' + d.name;
  if (['you', 'u', plain(o.name)].includes(p)) return '@' + o.name;
  return p;
}
const matched = k => person(mine().a[k].t, mine(), theirs()) === person(theirs().a[k].t, theirs(), mine()) || !!(mine().ok[k] && theirs().ok[k]);
function score(g) {
  const ks = DECKS[g].map((_, i) => kOf(g, i)).filter(both), m = mine(), o = theirs();
  if (!ks.length) return '';
  const cnt = f => ks.filter(f).length;
  if (g === 'know') return `You guessed ${cnt(k => m.a[k].guess === o.a[k].me)} of ${ks.length}. ${o.name} guessed ${cnt(k => o.a[k].guess === m.a[k].me)}.`;
  if (g === 'same') return `${cnt(matched)} of ${ks.length} matched`;
  if (g === 'pick') return `You agree on ${cnt(k => m.a[k].c === o.a[k].c)} of ${ks.length}`;
  if (g === 'lies') return `You caught ${cnt(k => m.g[k] && m.g[k].i === o.a[k].lie)}. ${o.name} caught ${cnt(k => o.g[k] && o.g[k].i === m.a[k].lie)}.`;
  return `${ks.length} answered together`;
}
function status(g) {
  if (g === 'jar') { const s = Object.keys(JARS).map(status); return s.find(x => x && x[1]) || s.find(Boolean); }
  const i = current(g); if (i === null) return ['All caught up', 0];
  const k = kOf(g, i);
  if (both(k)) return ['Ready to reveal', 1];
  if (theirs().a[k]) return [`${pname()} answered. Your turn`, 1];
  if (mine().a[k]) return [`Waiting for ${pname()}`, 0];
  return null;
}

/* ---------- views ---------- */
const kind = s => { const a = (docs.a && docs.a.c) || 'bear'; return s === 'a' ? a : a === 'bear' ? 'panda' : 'bear'; };
const pair = state => couple(state, room ? kind('a') : draft.c || 'bear');
const btn = (act, label, cls = '', v = '', x = '') => `<button class="${cls}" data-act="${act}" data-v="${esc(v)}" ${x}>${label}</button>`;
const say = (who, label, text) => `<div class="who ${who === 'b' ? 'r' : ''}">${face(kind(who))}<div class="say ${kind(who)}"><small>${esc(label)}</small><b>${esc(text)}</b></div></div>`;
const chooser = (act, now) => `<div class="pick">${[['bear', 'Bear'], ['panda', 'Panda']].map(([c, n]) => `<button type="button" data-act="${act}" data-v="${c}" aria-pressed="${now === c}">${face(c)}${n}</button>`).join('')}</div>`;
const field = (id, label, ph, area) => area
  ? `<textarea id="${id}" aria-label="${esc(label)}" placeholder="${esc(ph)}" maxlength="1500">${esc(draft[id])}</textarea>`
  : `<input id="${id}" aria-label="${esc(label)}" placeholder="${esc(ph)}" maxlength="120" autocomplete="off" value="${esc(draft[id])}">`;

function vStart() {
  const last = store.get('last');
  return `${pair('together')}<h1>Honestly</h1><p>Small honesty games for two phones. Nobody sees an answer until you've both given one.</p>
  <form class="col" data-form="create">${field('name', 'Your name', 'Your name')}${chooser('char', draft.c || 'bear')}<button class="go">Open a room</button></form>
  <form class="col" data-form="code"><label for="code">Got a room code?</label><div class="lie"><input id="code" placeholder="6 letters or numbers" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(draft.code)}"><button>Join</button></div></form>
  ${last ? btn('back', 'Go back to our last room', 'link') : ''}`;
}
function vJoin() {
  if (!settled && !docs.a) return `${pair('apart')}<h1>Honestly</h1><p>Finding the room…</p>`;
  if (!docs.a && !docs.b) return `${pair('apart')}<h2>Nobody is in room ${esc(room.code)} yet</h2><p>Check the code, or ask them to open the room on their phone. This page keeps looking.</p>${btn('start', 'Try another code', 'go')}`;
  const claim = ['a', 'b'].filter(s => docs[s]).map(s => btn('claim', `I'm ${esc(docs[s].name)}, on a new phone or browser`, 'link', s)).join('');
  if (docs.a && docs.b) return `${pair('near')}<h2>This room already has two people</h2>${claim}`;
  return `${pair('near')}<h1>Honestly</h1><p>${docs.a ? `<b>${esc(docs.a.name)}</b> invited you to play.` : 'You were invited to play.'} Answers stay hidden until you've both given one.</p>
  <form class="col" data-form="join">${field('name', 'Your name', 'Your name')}<button class="go">Join</button></form>${claim}`;
}
function vHome() {
  const here = docs[other()], net = clients.some(c => c.connected);
  return `<div class="top"><h1>Honestly</h1><span class="small soft">${net ? 'Connected' : 'Connecting…'}</span></div>
  ${pair(here ? (online() ? 'together' : 'near') : 'apart')}
  ${here ? `<p><span class="dot ${online() ? 'on' : ''}"></span> ${esc(pname())} ${online() ? 'is here now' : 'is away. You can still answer.'}</p>`
    : `<p>Your room code</p><p class="code">${room.code}</p>${btn('share', 'Send the link', 'go')}<p class="small soft">They can tap the link or type the code. Share it with one person only: anyone with the code can read the room.</p>`}
  <div class="col">${Object.entries(GAMES).map(([g, [n, d]]) => { const s = status(g); return btn('open', `<b>${n}</b><span class="soft small">${d}</span>${s ? `<span class="tag ${s[1] ? '' : 'w'}">${esc(s[0])}</span>` : ''}`, 'game', g); }).join('')}</div>`;
}
const bar = (sub = '') => `<div class="top">${btn('home', 'Back')}<span class="small soft">${esc(sub)}</span></div>`;
function vJar() {
  return `${bar()}<h2>How honest tonight?</h2><div class="col">${Object.entries(JARS).map(([g, [n, d]]) => { const s = status(g); return btn('open', `<b>${n}</b><span class="soft small">${d}</span>${s ? `<span class="tag ${s[1] ? '' : 'w'}">${esc(s[0])}</span>` : ''}`, 'game', g); }).join('')}</div>`;
}
const qText = (g, i) => (g === 'know' ? DECKS.know[i][0] : g === 'pick' ? DECKS.pick[i].join(' or ') : g === 'lies' ? 'Two truths and a lie: ' + DECKS.lies[i].toLowerCase() : DECKS[g][i]);
function vGame(g) {
  const i = current(g);
  if (i === null) return `${bar()}${pair('together')}<h2>That's all of these for now</h2><p>${esc(score(g))}</p>${btn('home', 'Pick another game', 'go')}`;
  const k = kOf(g, i), m = mine().a[k], o = theirs().a[k];
  if (m && o && g === 'lies' && !mine().g[k]) return `${bar(score(g))}${pair('near')}<h2>Which one is ${esc(pname())}'s lie?</h2><div class="col">${o.s.map((t, n) => btn('guesslie', esc(t), '', n)).join('')}</div>`;
  if (m && o) return vReveal(g, i, k);
  if (m) return `${bar(score(g))}${pair('near')}<h2>Your answer is locked in</h2><p>Waiting for ${esc(pname())}. You'll both see it at the same time.</p>
    ${btn('later', 'Answer another while I wait', 'go', k)}${btn('undo', 'Change my answer', 'link', k)}`;
  return `${bar(score(g) || (o ? `${pname()} already answered` : ''))}${ask(g, i, k)}`;
}
function ask(g, i, k) {
  if (g === 'know') {
    const [q, ...op] = DECKS.know[i], step = draft['me' + k] !== undefined;
    return `<p class="soft">${step ? `Now guess what ${esc(pname())} would say about themselves` : 'First, answer about yourself'}</p><h2>${esc(q)}</h2>
    <div class="col">${op.map((t, n) => btn(step ? 'kguess' : 'kme', esc(t), '', n)).join('')}</div>${step ? btn('kback', 'Change my own answer', 'link') : ''}`;
  }
  if (g === 'pick') return `<h2>Which one, honestly?</h2><div class="duo">${DECKS.pick[i].map((t, n) => btn('pick', esc(t), '', n)).join('')}</div>`;
  if (g === 'lies') return `<h2>${esc(DECKS.lies[i])}</h2><p>Write two truths and one lie, then mark the lie.</p><form class="col" data-form="lies">
    ${[0, 1, 2].map(n => `<div class="lie">${field('l' + n, 'Statement ' + (n + 1), 'Statement ' + (n + 1))}<button type="button" data-act="mark" data-v="${n}" aria-pressed="${draft.lie === n}">Lie</button></div>`).join('')}<button class="go">Lock it in</button></form>`;
  if (g === 'same') return `<p class="soft">Write what you think you'll both say</p><h2>${esc(DECKS.same[i])}</h2><form class="col" data-form="text">${field('text', 'Your answer', 'Keep it short')}<button class="go">Lock it in</button></form>`;
  return `<h2>${esc(DECKS[g][i])}</h2><form class="col" data-form="text">${field('text', 'Your answer', 'The honest version', true)}<button class="go">Lock it in</button></form>${btn('pass', 'Pass on this one', 'link')}`;
}
function bubbles(g, i, k) {
  const m = mine().a[k], o = theirs().a[k], on = pname();
  const show = x => x.pass ? 'Passed on this one' : x.t;
  const two = (mt, ot, ml = 'You', ol = on) => { const l = [say(slot, ml, mt), say(other(), ol, ot)]; return (slot === 'a' ? l : l.reverse()).join(''); };
  if (g === 'know') { const op = DECKS.know[i].slice(1); return two(op[m.me], op[o.me], `You (${on} guessed: ${op[o.guess]})`, `${on} (you guessed: ${op[m.guess]})`); }
  if (g === 'pick') return two(DECKS.pick[i][m.c], DECKS.pick[i][o.c]);
  if (g === 'lies') return two(m.s[m.lie], o.s[o.lie], 'Your lie was', `${on}'s lie was`);
  return two(show(m), show(o));
}
function vReveal(g, i, k) {
  const m = mine().a[k], o = theirs().a[k], on = pname(); let v = '', extra = '';
  if (g === 'know') { const x = m.guess === o.me, y = o.guess === m.me; v = x && y ? 'You both got it' : x ? `You know ${on}` : y ? `${on} knows you` : 'Neither of you saw that coming'; }
  if (g === 'pick') v = m.c === o.c ? 'You agree' : 'You differ. Ask why';
  if (g === 'same') {
    v = matched(k) ? 'Same brain' : 'Not this time';
    if (!matched(k)) extra = mine().ok[k] ? `<p class="small soft">You said it's close enough. ${esc(on)} has to agree.</p>` : btn('ok', theirs().ok[k] ? `${esc(on)} says it's close enough. Agree?` : 'That counts, it’s close enough', 'link', k);
  }
  if (g === 'lies') { const og = theirs().g[k]; v = mine().g[k].i === o.lie ? `You caught ${on}'s lie` : `${on} fooled you`; extra = `<p>${og ? (og.i === m.lie ? `${esc(on)} caught your lie too.` : `You fooled ${esc(on)}, who picked “${esc(m.s[og.i])}”.`) : `${esc(on)} is still guessing yours.`}</p>`; }
  const or = theirs().r[k];
  return `${bar(score(g))}${pair('together')}<h2>${esc(qText(g, i))}</h2>${v ? `<div class="verdict">${esc(v)}</div>` : ''}<div class="col">${bubbles(g, i, k)}</div>${extra}
  ${or !== undefined ? `<p><b>${esc(on)}:</b> ${esc(REACT[or])}</p>` : ''}
  <div class="chips">${REACT.map((t, n) => btn('react', esc(t), '', k + '|' + n, `aria-pressed="${mine().r[k] === n}"`)).join('')}</div>${btn('next', 'Next', 'go', k)}`;
}
function vRecap() {
  const out = Object.keys(DECKS).map(g => {
    const l = DECKS[g].map((_, i) => i).filter(i => both(kOf(g, i)) && (mine().n[kOf(g, i)]));
    return l.length ? `<h2>${g in JARS ? 'Question jar: ' + JARS[g][0].toLowerCase() : GAMES[g][0]}</h2><p class="soft">${esc(score(g))}</p>${l.map(i => `<h3>${esc(qText(g, i))}</h3><div class="col">${bubbles(g, i, kOf(g, i))}</div>`).join('')}` : '';
  }).join('');
  return `<h1>Our answers</h1>${out || `${pair('near')}<h2>Nothing here yet</h2><p>Every answer you reveal together is kept here.</p>`}`;
}
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installer = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; render(); });
addEventListener('appinstalled', () => { installer = null; render(); });
function vRoom() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const how = installer ? btn('install', 'Install the app', 'go')
    : ios ? '<p>In Safari, tap the Share button, then <b>Add to Home Screen</b>.</p>'
    : '<p>In Chrome, open the menu, then tap <b>Add to Home screen</b> or <b>Install app</b>.</p>';
  return `<h1>Our room</h1><div class="box"><p>Room code</p><p class="code">${room.code}</p>${btn('share', 'Send the link', 'go')}<p class="small soft">Anyone with the code can read the room, so share it with one person only.</p></div>
  ${standalone() ? '' : `<div class="box"><h2>Put it on your home screen</h2>${how}<p class="small soft">It then opens full screen like an app. If it asks, type your room code and tap your own name to get back in.</p></div>`}
  ${slot === 'a' ? `<div class="box"><h2>Who are you?</h2>${chooser('swap', kind('a'))}</div>` : ''}${btn('start', 'Go to the start page', 'link')}`;
}
const ICON = { home: '<path d="M12 20C2 13 5 5 9 5c2 0 3 2 3 2s1-2 3-2c4 0 7 8-3 15Z"/>', recap: '<path d="M4 5h16v11H11l-4 4v-4H4Z"/><path d="M8 9h8M8 12h5"/>', room: '<path d="M3 12 12 4l9 8M6 10v10h12V10M10 20v-5h4v5"/>' };
const tabs = () => `<nav aria-label="Main">${[['home', 'Play'], ['recap', 'Answers'], ['room', 'Room']].map(([v, n]) => `<button data-act="open" data-v="${v}" ${screen === v ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[v]}</svg>${n}</button>`).join('')}</nav>`;
const pageEl = () => app.querySelector('.page');
const toTop = () => { const p = pageEl(); if (p) p.scrollTop = 0; };
function render() {
  const f = document.activeElement, id = f && f.id, sel = id && 'selectionStart' in f ? [f.selectionStart, f.selectionEnd] : null;
  const view = !room ? vStart() : !slot ? vJoin() : screen === 'home' ? vHome() : screen === 'jar' ? vJar() : screen === 'recap' ? vRecap() : screen === 'room' ? vRoom() : vGame(screen);
  const html = `<div class="page">${view}</div>${slot && ['home', 'recap', 'room'].includes(screen) ? tabs() : ''}`;
  if (html === render.last) return;
  const y = pageEl() ? pageEl().scrollTop : 0;
  // Reading typed text from draft keeps it when the other phone's update redraws this one.
  app.innerHTML = html; render.last = html; pageEl().scrollTop = y;
  const n = id && document.getElementById(id); if (n && n !== document.activeElement && app.contains(n)) { n.focus({ preventScroll: true }); if (sel) n.setSelectionRange(...sel); }
}
function toast(t) { const e = document.getElementById('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 2500); }

/* ---------- actions ---------- */
const here = () => kOf(screen, current(screen));
function answer(o) { const k = here(); mine().a[k] = { ...o }; draft = {}; save(); toTop(); }
async function share() {
  const url = location.href;
  if (navigator.share) { try { await navigator.share({ title: 'Honestly', text: `Play this with me? Room code ${room.code}`, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast('Copy the link from the address bar'); }
}
function enter(s, name) {
  slot = s; if (name) docs[s] = { ...blank(), name };
  store.set('last', location.hash); draft = {}; mine().v++; persist(); sendDoc(); ping(true); render();
}
const ACT = {
  open: v => { screen = v; draft = {}; },
  home: () => { screen = Object.hasOwn(JARS, screen) ? 'jar' : 'home'; draft = {}; },
  back: () => { location.hash = store.get('last'); },
  start: () => { try { sessionStorage.setItem('honestly:start', 1); } catch {} location.hash = ''; },
  char: v => { draft.c = v; },
  swap: v => { mine().c = v; save(); },
  install: async () => { const i = installer; installer = null; await i.prompt(); render(); },
  share, claim: v => enter(v),
  kme: v => { draft['me' + here()] = +v; },
  kback: () => { delete draft['me' + here()]; },
  kguess: v => answer({ me: draft['me' + here()], guess: +v }),
  pick: v => answer({ c: +v }),
  pass: () => answer({ pass: 1 }),
  mark: v => { draft.lie = +v; },
  guesslie: v => { mine().g[here()] = { i: +v }; save(); },
  ok: k => { mine().ok[k] = 1; save(); },
  react: v => { const [k, n] = v.split('|'); mine().r[k] = +n; save(); },
  next: k => { mine().n[k] = 1; delete later[k]; draft = {}; save(); },
  later: k => { later[k] = 1; persist(); },
  undo: k => { if (theirs().a[k]) return; const m = mine().a[k]; delete mine().a[k]; draft = {}; if (m.t) draft.text = m.t; if (m.s) { m.s.forEach((t, n) => { draft['l' + n] = t; }); draft.lie = m.lie; } save(); },
};
app.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act; ACT[a](b.dataset.v); render();
  if (['open', 'home', 'next', 'later'].includes(a)) toTop();
});
app.addEventListener('input', e => { draft[e.target.id] = e.target.value; });
app.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.dataset.form, val = id => (draft[id] || '').trim();
  if (f === 'code') { const c = cleanCode(draft.code); if (!goodCode(c)) return toast('Codes have 6 letters or numbers'); location.hash = c; return; }
  if (f === 'create' || f === 'join') {
    const name = val('name').slice(0, 24); if (!name) return toast('Add your name first');
    if (f === 'join') {
      if (docs.a && plain(docs.a.name) === plain(name)) return toast('That name is taken in this room');
      return enter('b', name);
    }
    const code = newCode();
    return derive(code).then(({ id }) => {
      store.set('room:' + id, { slot: 'a', docs: { a: { ...blank(), v: 1, name, c: draft.c || 'bear' }, b: null }, later: {} });
      location.hash = code;
    });
  }
  if (f === 'text') { if (!val('text')) return toast('Write something, or pass'); return answer({ t: val('text') }); }
  const s = [0, 1, 2].map(n => val('l' + n));
  if (s.some(t => !t)) return toast('Fill in all three');
  if (draft.lie === undefined) return toast('Mark which one is the lie');
  answer({ s, lie: draft.lie });
});
addEventListener('hashchange', () => location.reload());
async function boot() {
  const code = cleanCode(location.hash.slice(1));
  let chose = false; try { chose = sessionStorage.getItem('honestly:start'); } catch {}
  if (!code && standalone() && !chose && store.get('last')) { location.hash = store.get('last'); return; } // the app reopens our room
  if (!goodCode(code)) { render(); if (code) toast('That room code does not look right'); return; }
  const d = await derive(code); room = { id: d.id, code }; key = d.key;
  const s = store.get('room:' + room.id);
  if (s) { slot = s.slot; docs = s.docs; later = s.later || {}; store.set('last', location.hash); }
  render(); connect();
}
boot().catch(e => { console.error(e); app.innerHTML = '<h1>Honestly</h1><p>This link could not be opened. Check that you copied all of it.</p>'; });
