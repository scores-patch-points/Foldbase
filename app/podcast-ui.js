// podcast-ui.js: playing a podcast. A bar that stays while the person moves around, the full view, what comes next, episodes kept on this device, and the lock screen's controls.
// What it works out is in podcast.mjs. One sound plays, from the podcast's own host straight to this browser (or from this device when it is kept): no address of an episode goes in the log, in a message or through a relay.
// Where the person is: on this device every 30 s; to their other devices (sealed to them) when they pause, jump, finish or close, and every few minutes between, because each telling is some 4 KB for each device.
'use strict';

const POD = { ep: null, url: '', want: 0, from: 0, left: 0, keptAt: 0, toldAt: 0, sleep: null, timer: 0, dirty: false, note: '', slide: false, seen: null, seenAt: null, getting: new Map(), up: false, got: null, chapters: new Map() };
const POD_KEEP_MS = 30000, POD_TELL_MS = 5 * 60000;   // typed gap: hand-set, for the reason above
const POD_SPEEDS = [0.8, 1, 1.2, 1.5, 1.8, 2, 2.5, 3], POD_SLEEPS = [15, 30, 45, 60];
const P_ = () => window.EODB_PODCAST;

/* ---- this device's own record, in its sealed settings: { pos: id -> place, eps: id -> what the episode is, q, qat, last, kept: id -> bytes, slots, rate, untold } ---- */
function podMine() { let s = null; try { s = JSON.parse(localStorage.getItem('eodb-pod')); } catch (e) { /* none yet */ } return { pos: {}, eps: {}, q: [], qat: 0, last: '', kept: {}, slots: {}, rate: 1, untold: [], ...(s && typeof s === 'object' ? s : {}) }; }
function podKeepMine(s) {
  const old = Object.entries(s.pos).sort((a, b) => b[1].at - a[1].at); if (old.length > 500) s.pos = Object.fromEntries(old.slice(0, 500));
  const need = new Set([s.last, ...s.q, ...Object.keys(s.kept), ...old.slice(0, 20).map(([id]) => id)]);
  for (const id of Object.keys(s.eps)) if (!need.has(id)) delete s.eps[id];
  try { localStorage.setItem('eodb-pod', JSON.stringify(s)); } catch (e) { snack('No room to save your place'); }
  POD.seenAt = null;
}
const podChange = (f) => { const s = podMine(); f(s); podKeepMine(s); return s; };
/** this device's record and what the person's other devices said, together. Read again only when either changed */
function podAll() {
  if (POD.seen && POD.seenAt === D) return POD.seen;
  const mine = podMine(), said = P_().gather(Object.values((D && D.plays) || {})), places = new Map();
  for (const id of new Set([...Object.keys(mine.pos), ...said.places.keys()])) places.set(id, P_().placeOf([mine.pos[id], ...(said.places.get(id) || [])]));
  POD.seenAt = D; return POD.seen = { mine, places, said, next: said.next.at > mine.qat ? said.next : { q: mine.q, at: mine.qat } };
}
const podPlace = (id) => podAll().places.get(id) || null;

/* ---- an episode by its id: from the feeds this device has read, else from what it wrote down ---- */
const podId = (key) => P_().episodeId(key);
const podOf = (i) => ({ id: podId(i.key), key: i.key, title: i.title, feed: i.feed, audio: String(i.audio || '').replace(/^http:/i, 'https:'), image: i.image || '', date: i.date || '', link: i.link || '', secs: i.secs || 0, chapters: i.chapters || [], chapterFile: i.chapterFile || '', podcast: true });   // regex-ok: an address scheme
function podEpisodes() {   // every episode the feeds hold, by id; worked out again when a feed was read
  const stamp = [...FEEDS.got.values()].map((g) => g.at).join() + '|' + feedList().length;
  if (!POD.got || POD.got.stamp !== stamp) { const by = new Map(); for (const s of EODB_FEEDS.podcastShows(feedList(), FEEDS.got, new Set())) for (const i of s.episodes) by.set(podId(i.key), i); POD.got = { stamp, by }; }
  return POD.got.by;
}
const podItem = (key) => podEpisodes().get(podId(key)) || feedFind(key);
function podEp(id) { const i = podEpisodes().get(id); return i ? podOf(i) : podMine().eps[id] || null; }
/** an episode this device wrote down, by its feed's key, for a page of it when its feed cannot be read */
const podWritten = (key) => { const e = podMine().eps[podId(key)]; return e ? { ...e, text: e.text || '' } : null; };
const podWrite = (s, ep, text) => { s.eps[ep.id] = { ...ep, chapters: ep.chapters.slice(0, 100), text: String(text || (s.eps[ep.id] || {}).text || '').slice(0, 4000) }; };

/* ---- telling the person's other devices ---- */
/** sealed to the owner's devices. Where other people are in the space, a device that is not the owner's tells nobody: the owner is not the person listening */
const podTells = () => { try { return !!ENGINE && !ENGINE.mirror && !UNSAVED && !wasRemoved() && (ENGINE.audience() === 'me' || ENGINE.members().some((m) => m.self && m.mine)); } catch (e) { return false; } };
async function podTell(what) {   // an episode's id, or 'q'
  if (!podTells()) return;
  const s = podChange((x) => { if (!x.slots[what]) x.slots[what] = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join(''); x.untold = x.untold.filter((y) => y !== what); });
  const p = s.pos[what], word = what === 'q' ? P_().sayNext({ q: s.q, at: s.qat }) : p && P_().sayPlace(what, p); if (!word) return;
  try { await ENGINE.appendSealed('play=', { slot: s.slots[what], n: what === 'q' ? s.qat : p.at, s: word }); refreshLog(); }
  catch (e) { podChange((x) => { if (!x.untold.includes(what)) x.untold.push(what); }); }
}

/* ---- where the person is ---- */
function podSave({ tell = false, done = false } = {}) {
  const el = podEl(false), ep = POD.ep; if (!ep || !el || (!POD.dirty && !done)) return;
  const known = podPlace(ep.id), at = P_().after(Math.min((known && known.at) || 0, Date.now() + 86400000)), len = Number.isFinite(el.duration) ? el.duration : ep.secs;
  podChange((s) => { s.pos[ep.id] = { t: done ? 0 : Math.floor(el.currentTime), len: Math.floor(len || 0), from: Math.min(POD.from || at, at), at, done }; s.last = done ? '' : ep.id; if (!s.untold.includes(ep.id)) s.untold.push(ep.id); podWrite(s, ep); });
  POD.keptAt = Date.now(); POD.left = at; POD.dirty = false;
  if (done) feedMarkRead(ep.key);
  if (tell) { POD.toldAt = Date.now(); podTell(ep.id); }
}
/** a stretch of listening begins: it comes after everything heard of this episode so far */
function podStretch() { const p = POD.ep && podPlace(POD.ep.id); POD.from = P_().after((p && p.at) || 0); }

/* ---- the sound ---- */
function podEl(make = true) {
  let el = document.getElementById('podsound'); if (el || !make) return el;
  el = document.createElement('audio'); el.id = 'podsound'; el.preload = 'none'; document.body.appendChild(el);
  const on = (names, f) => names.split(' ').forEach((n) => el.addEventListener(n, () => { if (POD.ep) f(); }));
  on('loadedmetadata', () => { if (POD.want) { el.currentTime = Math.min(POD.want, Math.max(0, (el.duration || POD.want) - 1)); POD.want = 0; } el.playbackRate = podMine().rate; podPaint(); });
  on('playing', () => { POD.note = ''; podPaint(); }); on('waiting', () => { POD.note = 'Loading\u2026'; podPaint(); });
  on('play', () => { podStretch(); POD.toldAt = POD.keptAt = Date.now(); podPaint(); });
  on('pause', () => { if (!el.ended) podSave({ tell: true }); podPaint(); });
  on('timeupdate', () => {
    if (el.paused || POD.want) return; POD.dirty = true; const now = Date.now();
    if (now - POD.toldAt > POD_TELL_MS) podSave({ tell: true }); else if (now - POD.keptAt > POD_KEEP_MS) podSave();
    podSlept(); podPaint();
  });
  on('ended', podEnded);
  on('error', () => { if (!el.getAttribute('src')) return; POD.note = navigator.onLine === false ? 'No internet' : 'Could not play it'; podPaint(); });
  return el;
}
/** play, or stop for now: the episode with this key */
function podToggle(key) {
  const el = podEl(); if (POD.ep && POD.ep.key === key) { if (el.paused) podResume(); else el.pause(); return; }
  const i = podItem(key); if (i && i.audio) podPlay(podOf(i), i.text);
}
function podResume() {
  const el = podEl(); if (!POD.ep) return; const p = podPlace(POD.ep.id);
  if (!el.getAttribute('src') || el.error) return podPlay(POD.ep);
  if (p && p.at > POD.left && !p.done && Math.abs(p.t - el.currentTime) > 3) el.currentTime = p.t;   // listened to on another device since
  el.play().catch(podRefused);
}
const podRefused = (e) => { if (e && e.name === 'NotAllowedError') { POD.note = 'Press play'; podPaint(); } };
async function podPlay(ep, text) {
  const el = podEl(); podSave({ tell: true }); if (!el.paused) el.pause();
  if (POD.url) { URL.revokeObjectURL(POD.url); POD.url = ''; }
  const p = podPlace(ep.id); POD.ep = ep; POD.want = P_().startAt(p); POD.left = (p && p.at) || 0; POD.dirty = false; POD.note = 'Loading\u2026'; POD.up = true;
  const s = podChange((x) => { podWrite(x, ep, text); x.last = ep.id; }); feedMarkRead(ep.key);
  if (podNext().includes(ep.id)) podSetNext((q) => P_().without(q, ep.id));
  podSession(); podPaint(); podRedraw();
  if (s.kept[ep.id]) { const u = await podKeptUrl(ep.id); if (POD.ep !== ep) { if (u) URL.revokeObjectURL(u); return; } POD.url = u; }
  el.src = POD.url || ep.audio; el.play().catch(podRefused);
}
function podEnded() {
  podSave({ done: true, tell: true }); const end = POD.sleep && POD.sleep.end; if (end) podSleep('');
  const id = !end && podNext().find((x) => podEp(x)); if (id) podPlay(podEp(id)); else podPaint(); if (U.sel === 'feeds') render();
}
function podJump(t) {
  const el = podEl(false); if (!POD.ep || !el) return; const len = podLength(), to = Math.max(0, len ? Math.min(t, len - 1) : t);
  podStretch(); if (el.readyState) el.currentTime = to; else POD.want = to;
  POD.dirty = true; if (el.paused && el.readyState) { clearTimeout(POD.timer); POD.timer = setTimeout(() => podSave({ tell: true }), 1500); }
  podPaint();
}
const podBy = (s) => podJump(podNow() + s);
const podNow = () => { const el = podEl(false); return !el ? 0 : POD.want || (el.readyState ? el.currentTime : podPlaceStart()); };
const podPlaceStart = () => (POD.ep ? P_().startAt(podPlace(POD.ep.id)) : 0);
const podLength = () => { const el = podEl(false), p = POD.ep && podPlace(POD.ep.id); return (el && Number.isFinite(el.duration) && el.duration) || (POD.ep && POD.ep.secs) || (p && p.len) || 0; };
const podPlaying = () => { const el = podEl(false); return !!el && !el.paused; };
function podClose() {
  const el = podEl(false); if (el) { if (!el.paused) el.pause(); podSave({ tell: true }); el.removeAttribute('src'); el.load(); }
  if (POD.url) URL.revokeObjectURL(POD.url); Object.assign(POD, { ep: null, url: '', want: 0, note: '' }); podSleep(''); podChange((s) => { s.last = ''; });
  if ('mediaSession' in navigator) { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; }
  if (document.querySelector('#sheet .pod')) closeM(); podPaint();
}
function podSpeed(v) { const r = Number(v) || 1, el = podEl(); podChange((s) => { s.rate = r; }); el.playbackRate = r; podPaint(); }
/** '' for never, 'end' for the end of the episode, else minutes */
function podSleep(v) { clearTimeout(podSleep.t); POD.sleep = !v ? null : v === 'end' ? { end: true, v } : { at: Date.now() + v * 60000, v }; if (POD.sleep && POD.sleep.at) podSleep.t = setTimeout(podSlept, v * 60000 + 50); podPaint(); }
function podSlept() { if (!POD.sleep || !POD.sleep.at || Date.now() < POD.sleep.at) return; podSleep(''); const el = podEl(false); if (el && !el.paused) el.pause(); }

/* ---- up next ---- */
const podNext = () => podAll().next.q;
function podSetNext(f) {
  const next = podAll().next, q = f(next.q); podChange((s) => { s.q = q; s.qat = P_().after(next.at); if (!s.untold.includes('q')) s.untold.push('q'); for (const id of q) { const e = !s.eps[id] && podEp(id); if (e) podWrite(s, e); } });
  clearTimeout(podSetNext.t); podSetNext.t = setTimeout(() => podTell('q'), 1500);
}
function podNextToggle(key) {
  const i = podItem(key), id = podId(key); if (!i) return; const on = podNext().includes(id);
  podSetNext((q) => (on ? P_().without(q, id) : P_().added(q, id))); snack(on ? 'Removed from Up next' : 'Added to Up next'); render(); podRedraw();
}
function podMove(id, by) { const see = podNext().filter(podEp); podSetNext((q) => P_().moved(q, id, by, see)); podRedraw('[data-id="' + id + '"][data-by="' + by + '"]'); }
function podDrop(id) { const see = podNext().filter(podEp), next = see[see.indexOf(id) + 1] || see[see.indexOf(id) - 1]; podSetNext((q) => P_().without(q, id)); podRedraw(next ? '[data-drop="' + next + '"]' : '.podplay'); if (U.sel === 'feeds') render(); }

/* ---- kept on this device ---- */
const podFile = (id) => 'pod-' + id;
async function podKeptUrl(id) {
  try { const b = await EODB_MEDIA.fileFor(podFile(id)), key = localStorage.getItem('eodb-pod-key'); if (b && key) return URL.createObjectURL(await P_().openSound(b, { key, id, type: b.type || 'audio/mpeg' })); } catch (e) { /* cleared by the browser, or not whole: played from its host */ }
  podChange((s) => { delete s.kept[id]; }); return '';
}
/** the sound itself: from its host, asked by this browser. Where a host does not let a page read it, this computer's own line does (serve.mjs), when there is one; never a relay, which is not for files this large */
async function podFetch(url, signal) {
  try { const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal }); if (r.ok) return { type: r.headers.get('content-type'), size: Number(r.headers.get('content-length')) || 0, body: r.body, end: () => {} }; if (!r.ok) throw Object.assign(new Error('It answered ' + r.status + '.'), { said: true }); }
  catch (e) { if (e.said || signal.aborted) throw e; }
  if (navigator.onLine === false) throw new Error('No internet.');
  if (!window.EODB_SEALED || !EODB_SEALED.ownPipe || !EODB_SEALED.ownPipe()) throw new Error('This show does not let a browser keep it.');
  const { line, res } = await feedLineGet(url, 'audio/*', { signal, home: false }); if (!res.ok) { line.close(); throw new Error('It answered ' + res.status + '.'); }
  return { type: res.headers.get('content-type'), size: Number(res.headers.get('content-length')) || 0, body: res.body, end: () => line.close() };
}
async function podKeep(key) {
  const i = podItem(key), id = podId(key); if (!i) return;
  if (POD.getting.has(id)) { POD.getting.get(id).stop.abort(); return; }
  if (podMine().kept[id]) return podUnkeep(id);
  const ep = podOf(i), get = { stop: new AbortController(), pc: 0 }; POD.getting.set(id, get); podKeepPaint(id); let from = null;
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    from = await podFetch(ep.audio, get.stop.signal); let k = localStorage.getItem('eodb-pod-key'); if (!k) { k = P_().newKey(); localStorage.setItem('eodb-pod-key', k); }
    const sealed = await P_().sealSound(from.body, { key: k, id, signal: get.stop.signal, on: (n) => { const pc = from.size ? Math.min(99, Math.floor(n / from.size * 100)) : 0; if (pc !== get.pc) { get.pc = pc; podKeepPaint(id); } } });
    const type = String(from.type || '').split(';')[0].trim().toLowerCase(); await EODB_MEDIA.keep(podFile(id), new Blob([sealed], { type: type.startsWith('audio/') ? type : 'audio/mpeg' }), { sealed: true });
    podChange((s) => { s.kept[id] = sealed.size; podWrite(s, ep, i.text); }); snack('Kept on this device');
  } catch (e) { if (!get.stop.signal.aborted) snack(e && e.name === 'QuotaExceededError' ? 'No room on this device' : String((e && e.message) || e)); }
  if (from) from.end(); POD.getting.delete(id); podKeepPaint(id); if (U.sel === 'feeds') render();
}
async function podUnkeep(id) {
  await EODB_MEDIA.forget(podFile(id)).catch(() => {}); podChange((s) => { delete s.kept[id]; }); podKeepPaint(id); snack('Removed from this device'); if (U.sel === 'feeds') render();
}
const podKeepWords = (id) => { const g = POD.getting.get(id); return g ? 'Stop ' + g.pc + '%' : podMine().kept[id] ? 'Remove download' : 'Download'; };
const podKeepInner = (id) => ic(podMine().kept[id] ? 'trash' : 'download-simple') + ' <span>' + podKeepWords(id) + '</span>';
const podKeepButton = (key) => '<button class="b" data-k="' + esc(key) + '" data-podkeep="' + podId(key) + '" onclick="podKeep(this.dataset.k)">' + podKeepInner(podId(key)) + '</button>';
function podKeepPaint(id) { for (const b of document.querySelectorAll('[data-podkeep="' + id + '"]')) b.innerHTML = podKeepInner(id); }

/* ---- in the feeds: a row's button, an episode's buttons, what is under way ---- */
const podWay = (id) => { const p = podPlace(id); return !p ? '' : p.done ? 'Played' : p.t < 5 ? '' : p.len ? P_().clock(p.len - p.t) + ' left' : 'At ' + P_().clock(p.t); };
const podSmall = (i, lead) => { const id = podId(i.key); return [lead, podWay(id) || (i.secs ? P_().clock(i.secs) : ''), podMine().kept[id] ? 'Downloaded' : ''].filter(Boolean).join(' \u00b7 '); };
const podIcon = (on) => ic(on ? 'pause' : 'play');
const podButton = (key, title) => { const on = POD.ep && POD.ep.key === key && podPlaying(); return '<button class="b g podgo" data-k="' + esc(key) + '" data-t="' + esc(title) + '" aria-label="' + esc((on ? 'Pause ' : 'Play ') + title) + '" onclick="podToggle(this.dataset.k)">' + podIcon(on) + '</button>'; };
const podRow = (i, unread, lead) => '<div class="podrow"><button class="fitem' + (unread ? ' unread' : '') + '" data-k="' + esc(i.key) + '" onclick="feedOpen(this.dataset.k)"><i aria-hidden="true"></i><span><b>' + esc(i.title) + '</b><small>' + esc(podSmall(i, lead)) + '</small></span></button>' + podButton(i.key, i.title) + '</div>';
function podActs(i) {
  const id = podId(i.key), on = POD.ep && POD.ep.key === i.key && podPlaying(), p = podPlace(id), k = ' data-k="' + esc(i.key) + '"';
  return '<div class="podacts"><button class="b p podgo wordy"' + k + ' onclick="podToggle(this.dataset.k)">' + podIcon(on) + ' <span>' + (on ? 'Pause' : p && P_().startAt(p) ? 'Resume' : 'Play') + '</span></button><button class="b"' + k + ' aria-label="' + (podNext().includes(id) ? 'Remove from Up next' : 'Add to Up next') + '" onclick="podNextToggle(this.dataset.k)">' + ic(podNext().includes(id) ? 'x' : 'plus') + ' Up next</button>' + podKeepButton(i.key) + '<span class="note">' + esc(podWay(id) || (i.secs ? P_().clock(i.secs) : '')) + '</span></div>';
}
/** at the top of Podcasts: what the person is in the middle of, on any of their devices, and what is kept on this one (which has no feed to be found in without a network) */
function podShelves(read) {
  const { places, mine } = podAll(), row = (id) => { const e = podEp(id); return e ? podRow(e, !read.has(e.key), e.feed) : ''; };
  const going = [...places].filter(([id, p]) => !p.done && p.t >= 5 && podEp(id)).sort((a, b) => b[1].at - a[1].at).slice(0, 4).map(([id]) => id), kept = Object.keys(mine.kept).filter((id) => podEp(id) && !going.includes(id));
  return (going.length ? '<div class="gt">CONTINUE</div><div class="feeds">' + going.map(row).join('') + '</div>' : '') + (kept.length ? '<div class="gt">DOWNLOADED</div><div class="feeds">' + kept.map(row).join('') + '</div>' : '');
}

/* ---- the bar and the full view ---- */
const podStep = (s, small) => '<button class="podstep" aria-label="' + (s < 0 ? 'Back 15 seconds' : 'Forward 30 seconds') + '" onclick="podBy(' + s + ')">' + ic(s < 0 ? 'arrow-counter-clockwise' : 'arrow-clockwise') + '<small aria-hidden="true">' + Math.abs(s) + '</small></button>';
const podPlayButton = () => '<button class="podplay" onclick="podToggle(POD.ep.key)"></button>';
function podRoom(on) { document.body.classList.toggle('podon', on); if (typeof browserPlace === 'function') browserPlace(); }
/** what is on show is changed in place, never drawn again: the keys stay where they were */
function podPaint() {
  const ep = POD.ep, on = podPlaying(); let bar = document.getElementById('podbar');
  if (!ep) { if (bar) { bar.remove(); podRoom(false); } return podMarks(null, false); }
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'podbar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Player');
    bar.innerHTML = '<i class="podline" aria-hidden="true"></i><button class="podopen" onclick="podOpen()"><span class="podart"></span><span class="podwords"><b></b><small></small></span></button>' + podStep(-15) + podPlayButton() + podStep(30) + '<button class="podstep podx" aria-label="Close player" onclick="podClose()">' + ic('x') + '</button>';
    document.body.appendChild(bar); podRoom(true);
  }
  const t = podNow(), len = podLength(), put = (el, x) => { if (el && el.textContent !== x) el.textContent = x; };
  if (bar.dataset.id !== ep.id) { bar.dataset.id = ep.id; bar.querySelector('.podart').innerHTML = feedPicHtml({ image: ep.image, title: ep.feed || ep.title }); bar.querySelector('.podopen').setAttribute('aria-label', 'Open player: ' + ep.title); }
  put(bar.querySelector('.podwords b'), ep.title); put(bar.querySelector('.podwords small'), POD.note || ep.feed);
  bar.querySelector('.podline').style.width = (len ? Math.min(100, t / len * 100) : 0) + '%';
  for (const b of document.querySelectorAll('.podplay')) if (b.dataset.on !== String(on)) { b.dataset.on = String(on); b.innerHTML = podIcon(on); b.setAttribute('aria-label', on ? 'Pause' : 'Play'); }
  podMarks(ep.key, on);
  const v = document.querySelector('#sheet .pod');
  if (v) {
    const r = v.querySelector('input[type=range]'); if (!POD.slide) { r.max = Math.max(1, Math.floor(len)); r.value = Math.floor(t); }
    const shown = POD.slide ? Number(r.value) : t; r.setAttribute('aria-valuetext', P_().spoken(shown) + ' of ' + P_().spoken(len)); put(v.querySelector('.podat'), P_().clock(shown)); put(v.querySelector('.podleft'), len ? '\u2212' + P_().clock(len - shown) : '');
    put(v.querySelector('.podsay'), POD.note); const ch = podChapters(), n = P_().chapterAt(ch, shown); put(v.querySelector('.podch'), n >= 0 ? ch[n].title : '');
    for (const b of v.querySelectorAll('[data-ch]')) { const now = Number(b.dataset.ch) === n; b.classList.toggle('on', now); if (now) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }
    const z = v.querySelector('.podsleep'), want = POD.sleep ? String(POD.sleep.v) : ''; if (z.value !== want && document.activeElement !== z) z.value = want;
  }
  podSessionAt(on, t, len);
}
function podMarks(key, on) {
  for (const b of document.querySelectorAll('.podgo[data-k]')) {
    const now = on && b.dataset.k === key, was = b.dataset.on === 'true'; if (b.dataset.on !== undefined && now === was) continue; b.dataset.on = String(now);
    if (b.classList.contains('wordy')) { const p = podPlace(podId(b.dataset.k)); b.innerHTML = podIcon(now) + ' <span>' + (now ? 'Pause' : p && P_().startAt(p) ? 'Resume' : 'Play') + '</span>'; } else { b.innerHTML = podIcon(now); b.setAttribute('aria-label', (now ? 'Pause ' : 'Play ') + b.dataset.t); }
  }
}
const podChapters = () => (POD.ep ? POD.chapters.get(POD.ep.id) || P_().tidyChapters(POD.ep.chapters) : []);
async function podChapterFile(ep) {
  if (!ep.chapterFile || ep.chapters.length || POD.chapters.has(ep.id)) return; POD.chapters.set(ep.id, []);
  try { const list = P_().chaptersIn(await feedPage(ep.chapterFile)); POD.chapters.set(ep.id, list); if (list.length && POD.ep === ep) podRedraw(); } catch (e) { POD.chapters.delete(ep.id); }
}
function podView() {
  const ep = POD.ep, rate = podMine().rate, ch = podChapters(), next = podNext().map((id) => [id, podEp(id)]).filter(([, e]) => e), opt = (v, n, on) => '<option value="' + v + '"' + (on ? ' selected' : '') + '>' + n + '</option>';
  return '<div class="pod"><div class="podhead">' + feedPicHtml({ image: ep.image, title: ep.feed || ep.title }) + '<div><h3>' + esc(ep.title) + '</h3><p class="note podch"></p><p class="note podsay" role="status"></p></div></div>' +
    '<input type="range" min="0" max="1" step="5" value="0" aria-label="Position" oninput="POD.slide=true;podPaint()" onchange="POD.slide=false;podJump(Number(this.value))" onblur="POD.slide=false"><div class="podtimes note" aria-hidden="true"><span class="podat"></span><span class="podleft"></span></div>' +
    '<div class="podkeys">' + podStep(-15) + podPlayButton() + podStep(30) + '</div>' +
    '<div class="podset"><label><span>Speed</span><select onchange="podSpeed(this.value)">' + POD_SPEEDS.map((s) => opt(s, s + '\u00d7', s === rate)).join('') + '</select></label><label><span>Sleep</span><select class="podsleep" onchange="podSleep(this.value===\'end\'?\'end\':Number(this.value)||\'\')">' + opt('', 'Off', !POD.sleep) + POD_SLEEPS.map((m) => opt(m, m + ' min')).join('') + opt('end', 'End of episode') + '</select></label></div>' +
    '<div class="podacts">' + podKeepButton(ep.key) + '<button class="b" data-k="' + esc(ep.key) + '" onclick="podEpisode(this.dataset.k)">' + ic('list') + ' Episode</button><button class="b podend" onclick="podClose()">' + ic('x') + ' Close player</button></div>' +
    (ch.length ? '<details class="podmore"><summary>Chapters' + ic('caret-down') + '</summary>' + ch.map((c, n) => '<button class="srow" data-ch="' + n + '" onclick="podJump(' + c.t + ')"><span>' + esc(c.title) + '</span><small>' + P_().clock(c.t) + '</small></button>').join('') + '</details>' : '') +
    (next.length ? '<h4>Up next</h4><ol class="podq">' + next.map(([id, e], n) => '<li><button class="podqgo" onclick="podPlay(podEp(\'' + id + '\'))"><b>' + esc(e.title) + '</b><small>' + esc(e.feed) + '</small></button>' + [[-1, 'Move up', n === 0], [1, 'Move down', n === next.length - 1]].map(([by, w, no]) => '<button class="podstep podturn' + (by < 0 ? ' up' : '') + '" data-id="' + id + '" data-by="' + by + '" aria-label="' + w + ': ' + esc(e.title) + '"' + (no ? ' disabled' : '') + ' onclick="podMove(\'' + id + '\',' + by + ')">' + ic('caret-down') + '</button>').join('') + '<button class="podstep" data-drop="' + id + '" aria-label="Remove: ' + esc(e.title) + '" onclick="podDrop(\'' + id + '\')">' + ic('x') + '</button></li>').join('') + '</ol>' : '') + '</div>';
}
function podOpen() {
  if (!POD.ep) return; const phone_ = phone(), m = document.getElementById('modal'); bottomSheet(POD.ep.feed || 'Podcast', podView()); if (!phone_) { m.classList.remove('bottom'); m.classList.add('center'); }
  window.KEEP_CLOSE = () => { POD.slide = false; document.getElementById('sheet').innerHTML = ''; const b = document.querySelector('#podbar .podopen'); if (b) b.focus(); };
  podPaint(); const b = document.querySelector('#sheet .podplay'); if (b) b.focus(); podChapterFile(POD.ep);
  if (podNext().some((id) => !podEp(id))) feedsFresh(false);
}
/** the full view drawn again, when what is in it changed: the keys go back to `focus`, or to where they were */
function podRedraw(focus) {
  const v = document.querySelector('#sheet .pod'); if (!v || !POD.ep) return; const had = document.activeElement, sheet = document.getElementById('sheet'), top = sheet.scrollTop, open = !!v.querySelector('details[open]');
  const back = focus || (v.contains(had) && (had.classList.contains('podplay') ? '.podplay' : had.dataset.ch ? '[data-ch="' + had.dataset.ch + '"]' : had.dataset.podkeep ? '[data-podkeep]' : '.podplay'));
  v.outerHTML = podView(); const name = document.querySelector('#sheet .shname'); if (name) name.textContent = POD.ep.feed || 'Podcast';
  const d = document.querySelector('#sheet .pod details'); if (d && open) d.open = true; podPaint(); sheet.scrollTop = top;
  let e = back && document.querySelector('#sheet ' + back); if (e && e.disabled) e = e.parentElement.querySelector('button.podturn:not([disabled])') || document.querySelector('#sheet .podplay'); if (e) e.focus({ preventScroll: true });
}
function podEpisode(key) { closeM(); goSection('feeds'); feedOpen(key); }

/* ---- the lock screen, a headset, a keyboard's media keys ---- */
function podSession() {
  const ms = navigator.mediaSession; if (!ms || !POD.ep || typeof MediaMetadata === 'undefined') return; const ep = POD.ep, pic = FEED_PICS.get(ep.image);
  ms.metadata = new MediaMetadata({ title: ep.title, artist: ep.feed || '', artwork: typeof pic === 'string' && pic ? [{ src: pic, sizes: '512x512' }] : [] });   // the picture as this device already has it, never its address asked for again
  const next = () => { const id = podNext().find((x) => podEp(x)); if (id) podPlay(podEp(id)); };
  for (const [k, f] of [['play', () => podResume()], ['pause', () => podEl().pause()], ['stop', () => podEl().pause()], ['seekbackward', (d) => podBy(-(d.seekOffset || 15))], ['seekforward', (d) => podBy(d.seekOffset || 30)], ['seekto', (d) => podJump(d.seekTime)], ['nexttrack', podNext().some((x) => podEp(x)) ? next : null]]) try { ms.setActionHandler(k, f); } catch (e) { /* not in this browser */ }
}
function podSessionAt(on, t, len) {
  const ms = navigator.mediaSession; if (!ms) return; ms.playbackState = on ? 'playing' : 'paused';
  try { if (len && ms.setPositionState) ms.setPositionState({ duration: len, position: Math.min(t, len), playbackRate: podMine().rate }); } catch (e) { /* not in this browser */ }
  const next = podNext().length; if (podSessionAt.next !== next || podSessionAt.pic !== FEED_PICS.get(POD.ep.image)) { podSessionAt.next = next; podSessionAt.pic = FEED_PICS.get(POD.ep.image); podSession(); }
}

/* ---- starting and leaving ---- */
/** called at every drawing: the first time, the episode the person was in is put back in the bar, not playing, and what was not told before is told */
function podTick() {
  if (!D || !ENGINE || !P_()) return; if (POD.up) return podMarks(POD.ep && POD.ep.key, podPlaying()); POD.up = true;
  const s = podMine(), ep = s.last && podEp(s.last); if (ep) { podEl(); POD.ep = ep; const p = podPlace(ep.id); POD.left = (p && p.at) || 0; podSession(); podPaint(); }
  for (const id of s.untold) podTell(id);
}
if (typeof addEventListener === 'function') {
  addEventListener('pagehide', () => podSave({ tell: true }));
  document.addEventListener('visibilitychange', () => { if (document.hidden) podSave({ tell: !podPlaying() }); });
}
