// feeds-ui.js: Feeds. Follow a site, a feed or a podcast; read it; keep what matters as a note. What is followed is in the space, so every device has it.
// What a feed says is read again on each device and held in this page only; what was read or saved is in this device's sealed settings.
// Drawn from the owner's "Foldbase feeds" design (24 Dec 2026). Built: the list, following, the article, unfollowing, OPML. Playing is podcast-ui.js. Not yet: forgetting after a time.
'use strict';

const FEEDS = { got: new Map(), busy: new Set(), at: 0, show: 'all', found: null, looking: 0 };
const feedMarks = (k) => { try { return JSON.parse(localStorage.getItem(k)) || (k === 'eodb-feed-read' ? [] : {}); } catch (e) { return k === 'eodb-feed-read' ? [] : {}; } };
const feedKey = (f, i) => f.id + '|' + i.id;
const feedName = (f) => EODB_FEEDS.feedName(f);
/* An address that holds a secret (a paid podcast's) is for the person who follows it. In a space for their own devices it goes in the log as any feed does. Where other people are in the space it is sealed to the owner's
   devices, and on a device that is not the owner's it stays on that device, in its sealed settings */
const feedHere = () => { try { const l = JSON.parse(localStorage.getItem('eodb-feed-own')); return Array.isArray(l) ? l : []; } catch (e) { return []; } };
const feedList = () => { const here = feedHere(); return here.length ? D.feeds.concat(here) : D.feeds; };
const feedRead = () => new Set(feedMarks('eodb-feed-read'));
function feedMarkRead(key) { const l = feedMarks('eodb-feed-read'); if (l.includes(key)) return; l.push(key); localStorage.setItem('eodb-feed-read', JSON.stringify(l.slice(-3000))); }
const feedSaved = () => feedMarks('eodb-feed-saved');
/** a page's words: the desktop app reads it itself; a browser reads it over the sealed line and never the other way, since the site would then see this person's address. Only a copy with no line asks the site itself */
const FEED_LINES = { max: 4, on: 0, wait: [] };   // the pipe holds eight for one address
async function feedTurn(work) {
  if (FEED_LINES.on >= FEED_LINES.max) await new Promise((r) => FEED_LINES.wait.push(r)); else FEED_LINES.on++;
  try { return await work(); } finally { const next = FEED_LINES.wait.shift(); if (next) next(); else FEED_LINES.on--; }
}
async function feedPage(url) {
  const host = hostFetch(); if (host) { const r = await host(url); if (r && r.error) throw new Error(r.error); return typeof r === 'string' ? r : r.text; }
  if (navigator.onLine === false) throw new Error('No internet.');
  if (window.EODB_PIPE_WIDE) return feedTurn(() => EODB_SEALED.sealedText(url));
  try { const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) }); if (r.ok) return await r.text(); } catch (e) { /* most sites do not answer a page from elsewhere */ }
  throw new Error('It does not let a browser read it.');
}
async function feedLoad(f) {
  if (FEEDS.busy.has(f.id)) return; FEEDS.busy.add(f.id);
  try { FEEDS.got.set(f.id, { ...EODB_FEEDS.readFeed(await feedPage(f.url), f.url), at: Date.now() }); }
  catch (e) { FEEDS.got.set(f.id, { items: (FEEDS.got.get(f.id) || {}).items || [], err: String((e && e.message) || e), at: Date.now() }); }
  FEEDS.busy.delete(f.id); if (U.sel === 'feeds') render();
}
function feedsFresh(now) { for (const f of feedList()) { const g = FEEDS.got.get(f.id); if (now || !g || Date.now() - g.at > 15 * 60000) feedLoad(f); } }
function feedItems() {
  const out = []; for (const f of feedList()) for (const i of (FEEDS.got.get(f.id) || { items: [] }).items.slice(0, 60)) out.push({ ...i, feed: feedName(f), key: feedKey(f, i), podcast: !!i.audio });
  return out;
}
function feedShown() {
  const read = feedRead(), k = FEEDS.show, all = k === 'saved' ? Object.entries(feedSaved()).map(([key, i]) => ({ ...i, key })) : feedItems();
  return all.filter((i) => (k === 'unread' ? !read.has(i.key) : k === 'podcasts' ? i.podcast : true)).sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 200);
}
/** why a feed could not be read, in a few words */
const feedWhy = (err) => String(err || '').replace(/\s*Try again\.?$/, '').replace(/\.$/, '') || 'no answer';   // regex-ok: our own messages
const feedFind = (key) => feedItems().find((i) => i.key === key) || EODB_FEEDS.showEpisode(feedList(), FEEDS.got, key) || (feedSaved()[key] ? { ...feedSaved()[key], key } : null) || podWritten(key);

function vFeeds() {
  if (feedShowOf(U.feed)) return feedShowPage(feedShowOf(U.feed));
  if (U.feed) { const i = feedFind(U.feed); if (i) return feedArticle(i); U.feed = null; }
  feedsFresh(false);
  const read = feedRead(), list = feedShown(), bad = feedList().filter((f) => (FEEDS.got.get(f.id) || {}).err), wait = feedList().some((f) => !FEEDS.got.has(f.id));
  let h = '<h1>Feeds</h1><nav class="kindbar" aria-label="What to show">' + [['all', 'All'], ['unread', 'Unread'], ['podcasts', 'Podcasts'], ['saved', 'Saved']].map(([k, n]) => '<button' + (FEEDS.show === k ? ' class="on" aria-current="page"' : '') + ' onclick="FEEDS.show=\'' + k + '\';render()">' + n + '</button>').join('') + (feedList().length ? '<button onclick="feedManage()">Following</button>' : '') + '</nav>';
  if (!feedList().length && FEEDS.show !== 'saved') return h + '<div class="empty tight">' + (ENGINE.mirror ? '<p class="note">No feeds yet.</p>' : '<button class="b p" onclick="feedFollow()">' + ic('plus') + ' Follow a feed</button>') + '</div>';
  if (FEEDS.show === 'podcasts') return h + podShelves(read) + feedShows(read, wait);
  if (bad.length) h += '<div class="alert">' + ic('warning') + ' Could not read ' + bad.map((f) => esc(feedName(f)) + ': ' + esc(feedWhy(FEEDS.got.get(f.id).err))).join('; ') + ' <button class="b" onclick="feedsFresh(true)">Try again</button></div>';
  if (!list.length) return h + '<p class="note u-p8">' + (wait ? 'Reading…' : 'Nothing here.') + '</p>';
  return h + '<div class="feeds">' + list.map((i) => '<button class="fitem' + (read.has(i.key) ? '' : ' unread') + '" data-k="' + esc(i.key) + '" onclick="feedOpen(this.dataset.k)"><i aria-hidden="true"></i><span><b>' + esc(i.title) + '</b><small>' + esc(i.feed) + (i.date ? ' · ' + esc(whenText(i.date)) : '') + '</small></span>' + (i.audio ? ic('play') : '') + '</button>').join('') + '</div>';
}
function feedOpen(key) { feedMarkRead(key); U.feed = key; render(); window.scrollTo(0, 0); }
function feedArticle(i) {
  const k = ' data-k="' + esc(i.key) + '"', saved = !!feedSaved()[i.key];
  return '<div class="vfile mail"><div class="vhead"><button class="b g back" onclick="feedBack()" aria-label="Back">&#8249;</button><span class="nm">' + esc(i.feed) + '</span></div>' +
    '<article class="fart"><h2>' + esc(i.title) + '</h2>' + (i.date ? '<p class="note">' + esc(whenText(i.date)) + '</p>' : '') + (i.audio ? podActs(i) : '') + '<div class="fwords">' + esc(i.text || '') + '</div></article>' +
    '<div class="factions"><button' + k + ' onclick="feedSave(this.dataset.k)" aria-pressed="' + saved + '">' + ic('star') + (saved ? 'Saved' : 'Save') + '</button>' + (ENGINE.mirror ? '' : '<button' + k + ' onclick="feedNote(this.dataset.k)">' + ic('note-pencil') + 'Keep as note</button>') +
    (i.link ? '<a href="' + esc(i.link) + '" target="_blank" rel="noopener noreferrer">' + ic('globe') + 'Original</a>' : '') + '</div></div>';
}
function feedSave(key) {
  const s = feedSaved(), i = feedFind(key);
  if (s[key]) delete s[key]; else if (i) s[key] = { id: i.id, title: i.title, link: i.link, date: i.date, text: i.text.slice(0, 20000), audio: i.audio, feed: i.feed, podcast: i.podcast };
  try { localStorage.setItem('eodb-feed-saved', JSON.stringify(s)); } catch (e) { snack('No room to save it'); } render();
}
async function feedNote(key) {
  const i = feedFind(key); if (!i) return;
  const id = uid('d') + Date.now().toString(36); let after = null;
  if (!(await appendQ('doc+', { id, title: i.title, kind: 'note', ws: U.ws || (D.ws[0] && D.ws[0].id) })) || UNSAVED) return;
  for (const x of [...i.text.split('\n').filter((l) => l.trim()).slice(0, 400), i.link].filter(Boolean)) { const b = uid('b') + Date.now().toString(36); await appendQ('blk+', { doc: id, id: b, after, t: 'p', x }); after = b; }
  D = fold(); render(); snack('Kept in Notes');
}

/* ---- podcasts: a level of shows, each opening to its episodes ---- */
const feedShowOf = (k) => (typeof k === 'string' && k.startsWith('show:') ? k.slice(5) : '');
const feedOrderNow = () => { try { return localStorage.getItem('eodb-feed-order') === 'name' ? 'name' : 'last'; } catch (e) { return 'last'; } };
function feedOrder(o) { try { localStorage.setItem('eodb-feed-order', o === 'name' ? 'name' : 'last'); } catch (e) { /* kept for this visit only */ } render(); }
const feedShowList = (read, order) => EODB_FEEDS.podcastShows(feedList(), FEEDS.got, read, order);
function feedShowOpen(id) { U.feed = 'show:' + id; render(); window.scrollTo(0, 0); }
/** the page's own arrow, Escape: an episode goes back to its show when it was opened there, and a show to the list */
function feedBack() {
  const was = TRAIL.length ? JSON.parse(TRAIL[TRAIL.length - 1]) : null, from = U.feed, show = feedShowOf(from);
  U.feed = !show && was && was.sel === 'feeds' && feedShowOf(was.feed) ? was.feed : null; render(); window.scrollTo(0, 0);
  // back on the row that was opened, so the keys carry on from there
  const row = show ? [...document.querySelectorAll('.fsopen[data-f]')].find((e) => e.dataset.f === show) : [...document.querySelectorAll('.fitem[data-k]')].find((e) => e.dataset.k === from);
  if (row) row.focus();
}
function feedRetry(id) { const f = feedList().find((x) => x.id === id); if (f) { feedLoad(f); render(); } }
const feedRetryButton = (s) => (FEEDS.busy.has(s.id) ? '<button class="b" disabled>Reading…</button>' : '<button class="b" data-f="' + esc(s.id) + '" onclick="feedRetry(this.dataset.f)">Try again</button>');
function feedShows(read, wait) {
  const order = feedOrderNow(), shows = feedShowList(read, order);
  if (!shows.length) return '<p class="note u-p8">' + (wait ? 'Reading…' : 'No podcasts yet.') + '</p>';
  return '<div class="fsort"><select aria-label="Order" onchange="feedOrder(this.value)"><option value="last"' + (order === 'last' ? ' selected' : '') + '>Latest</option><option value="name"' + (order === 'name' ? ' selected' : '') + '>Name</option></select></div><div class="feeds">' + shows.map((s) => {
    const said = [s.fresh ? s.fresh + ' new' : '', s.last ? whenText(s.last) : ''].filter(Boolean).join(' · '), body = feedPicHtml(s) + '<span><b>' + esc(s.title) + '</b>' + (said ? '<small>' + esc(said) + '</small>' : '') + (s.err ? '<small class="fserr">' + esc(feedWhy(s.err)) + '</small>' : '') + '</span>';
    return '<div class="fshow' + (s.fresh ? ' unread' : '') + (s.err ? ' bad' : '') + '">' + (s.episodes.length ? '<button class="fsopen" data-f="' + esc(s.id) + '" onclick="feedShowOpen(this.dataset.f)">' + body + '</button>' : '<div class="fsopen">' + body + '</div>') + (s.err ? feedRetryButton(s) : '') + '</div>';
  }).join('') + '</div>';
}
function feedShowPage(id) {
  feedsFresh(false);
  const read = feedRead(), s = feedShowList(read, 'last').find((x) => x.id === id);
  if (!s) { U.feed = null; return vFeeds(); }
  return '<div class="vfile mail"><div class="vhead"><button class="b g back" onclick="feedBack()" aria-label="Back">&#8249;</button><span class="nm">' + esc(s.title) + '</span></div>' +
    (s.err ? '<div class="fshow bad"><div class="fsopen nopic"><span><small class="fserr">' + esc(feedWhy(s.err)) + '</small></span></div>' + feedRetryButton(s) + '</div>' : '') +
    '<div class="feeds">' + s.episodes.map((i) => podRow(i, !read.has(i.key), i.date ? whenText(i.date) : '')).join('') + '</div></div>';
}
/* a show's picture is read the way its feed is: over the sealed line in a browser, so the site never sees this person's address */
const FEED_PICS = new Map();   // address -> blob address, '' for none, or a promise while it comes
function feedPicHtml(s) {
  const src = feedPic(s.image), first = [...String(s.title).trim()][0] || '';
  return '<span class="fpic" aria-hidden="true"' + (s.image ? ' data-pic="' + esc(s.image) + '"' : '') + '>' + (src ? '<img alt="" src="' + esc(src) + '">' : esc(first.toUpperCase())) + '</span>';
}
function feedPic(url) {
  if (!url) return ''; const had = FEED_PICS.get(url); if (typeof had === 'string') return had; if (had) return '';
  if (hostFetch()) { FEED_PICS.set(url, url); return url; }   // the desktop app asks sites itself
  FEED_PICS.set(url, feedPicGet(url).then((b) => URL.createObjectURL(b), () => '').then((src) => {
    FEED_PICS.set(url, src); if (src && typeof podSession === 'function') podSession(); if (src) for (const e of document.querySelectorAll('.fpic[data-pic]')) if (e.dataset.pic === url) e.innerHTML = '<img alt="" src="' + esc(src) + '">';
  }));
  return '';
}
/** an address asked over the sealed line, and where it leads on to -> { line, res }; the line is closed by whoever has read it */
async function feedLineGet(url, accept, { signal, home = true } = {}) {
  const line = await EODB_SEALED.siteSession({ home });
  try { for (let at = url, n = 0; ; n++) { const res = await line.get(at, { accept, signal }), to = res.status >= 300 && res.status < 400 && res.headers.get('location'); if (!to || n >= 8) return { line, res }; at = new URL(to, at).href; } } catch (e) { line.close(); throw e; }
}
async function feedPicGet(url) {
  if (navigator.onLine === false) throw new Error('No internet.');
  const r = window.EODB_PIPE_WIDE ? await feedTurn(async () => {
    const { line, res } = await feedLineGet(url, 'image/*');
    try { return { ok: res.ok, type: res.headers.get('content-type') || '', blob: await new Response(res.body).blob() }; }
    finally { line.close(); }
  }) : await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) }).then(async (x) => ({ ok: x.ok, type: x.headers.get('content-type') || '', blob: await x.blob() }));
  const type = r.type.split(';')[0].trim().toLowerCase();
  if (!r.ok || !['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'].includes(type) || r.blob.size > 3e6) throw new Error('No picture.');
  return new Blob([r.blob], { type });
}
if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || typeof U === 'undefined' || U.sel !== 'feeds' || !U.feed) return;
  const m = document.getElementById('modal'); if (m && m.classList.contains('on')) return;
  if (e.target && e.target.closest && e.target.closest('input,textarea,select,[contenteditable="true"]')) return;
  e.preventDefault(); feedBack();
});

/* ---- following ---- */
function feedFollow() {
  FEEDS.found = null;
  bottomSheet('Follow a feed', '<label class="note" for="fdurl">Site, feed or podcast</label><input id="fdurl" class="txt" inputmode="url" autocapitalize="off" autocomplete="off" placeholder="https://" onkeydown="if(event.key===\'Enter\')feedLook()"><div id="fdsay" class="note u-mt8" role="status"></div><button class="b p wide u-mt8" id="fdgo" onclick="feedLook()">Follow</button>' +
    '<label class="b g u-mt8" style="cursor:pointer">' + ic('upload-simple') + ' Add an OPML file<input type="file" hidden accept=".opml,.xml,text/xml" onchange="feedImport(this.files[0])"></label>');
  focusId('fdurl');
}
const feedSay = (t) => { const e = document.getElementById('fdsay'); if (e) e.textContent = t; };
function feedAdd(url, title) {
  if (feedList().some((f) => f.url === url)) return null;
  const id = uid('f') + Date.now().toString(36), f = { url, title: (EODB_FEEDS.feedTitle(title) || new URL(url).hostname).slice(0, 120) };
  if (ENGINE.audience() === 'me' || !EODB_FEEDS.secretAddress(url)) return appendQ('feed+', { id, ...f });
  if (ENGINE.members().some((m) => m.self && m.mine)) return appendQ('feed+', { id, own: JSON.stringify(f) });
  localStorage.setItem('eodb-feed-own', JSON.stringify([...feedHere(), { id, ...f }])); return null;
}
async function feedLook() {
  const go = document.getElementById('fdgo'), typed = document.getElementById('fdurl').value;
  if (!EODB_FEEDS.siteAddress(typed)) return feedSay('Type a web address.');
  go.disabled = true; feedSay('Looking…');
  try {
    const f = await EODB_FEEDS.findFeed(typed, feedPage);
    if (!f) feedSay('No feed found.');
    else { await feedAdd(f.url, f.title); D = fold(); for (const x of feedList()) if (x.url === f.url) FEEDS.got.set(x.id, { title: f.title, items: f.items, at: Date.now() }); closeM(); FEEDS.show = 'all'; goSection('feeds'); snack('Following ' + EODB_FEEDS.feedTitle(f.title)); return; }
  } catch (e) { feedSay('Could not read that site. ' + ((e && e.message) || '') + ' Try its feed address.'); }
  const b = document.getElementById('fdgo'); if (b) b.disabled = false;
}
async function feedImport(file) {
  if (!file) return; const list = EODB_FEEDS.readOpml(await file.text()); if (!list.length) return feedSay('No feeds in that file.');
  for (const f of list.slice(0, 500)) { await feedAdd(f.url, f.title); D = fold(); }
  closeM(); goSection('feeds'); snack('Following ' + list.length + (list.length === 1 ? ' feed' : ' feeds'));
}
function feedManage() {
  bottomSheet('Following', feedList().map((f) => '<div class="mrow">' + ic('rss') + '<span><b>' + esc(feedName(f)) + '</b><div class="note">' + esc(new URL(f.url).hostname) + '</div></span>' + (ENGINE.mirror ? '' : '<button class="b" data-f="' + esc(f.id) + '" onclick="feedDrop(this.dataset.f)">Unfollow</button>') + '</div>').join('') || '<p class="note">No feeds yet.</p>');
}
async function feedDrop(id) {
  const f = feedList().find((x) => x.id === id); if (!f) return;
  if (feedHere().some((x) => x.id === id)) localStorage.setItem('eodb-feed-own', JSON.stringify(feedHere().filter((x) => x.id !== id))); else await appendQ('feed=', { id, off: true });
  D = fold(); render(); if (feedList().length) feedManage(); else closeM();
  snack('Unfollowed ' + feedName(f), 'Undo', async () => { await feedAdd(f.url, f.title); D = fold(); render(); });
}
