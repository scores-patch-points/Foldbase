// messages-ui.js: the inbox. A talk goes by Foldbase (pairs.mjs: two people, no address), by Matrix (matrix-chat.mjs), or by radio (radio-chat.mjs; a
// computer with a LoRa radio carries it). Somebody is invited by voice: a number is said, and six figures are read back (keys/ins-figure/meet.mjs).
'use strict';
// a server's sign-in page comes back with ?loginToken=: taken out of the address at once
(() => { const u = new URL(location.href), token = u.searchParams.get('loginToken'), kept = JSON.parse(sessionStorage.getItem('eodb-matrix-sso') || 'null'); if (!token) return;
  u.searchParams.delete('loginToken'); history.replaceState(null, '', u.pathname + u.search + u.hash); if (kept) sessionStorage.setItem('eodb-matrix-sso', JSON.stringify({ ...kept, token })); })();
const MSG = { pairs: null, talks: { pairs: [], invites: [] }, ask: null, open: null, mx: null, mxBusy: '', mxErr: '', draft: '', radio: null, sig: '', timer: null, ok: null };
// an invite in the address (#i=): read once, then out of the address. It waits here through a sign-in screen or a reload
const readInviteHash = () => { if (new URLSearchParams(location.search).has('framed')) return false; const c = new URLSearchParams(location.hash.slice(1)).get('i'); if (c === null) return false;
  history.replaceState(history.state, '', location.pathname + location.search); try { sessionStorage.setItem('eodb-invite', '#i=' + c); } catch { /* this window forgets */ } MSG.ask = { link: '#i=' + c }; return true; };
if (!readInviteHash()) try { const l = !new URLSearchParams(location.search).has('framed') && sessionStorage.getItem('eodb-invite'); if (l) MSG.ask = { link: l }; } catch { /* none */ }
addEventListener('hashchange', () => { if (readInviteHash()) msgAsk(); else readMeetHash(); });
// foldbase.org/join (#meet): the box for a number somebody said; #meet=<code>: one that was scanned. It waits here until the app is up
const readMeetHash = () => { if (new URLSearchParams(location.search).has('framed') || !new URLSearchParams(location.hash.slice(1)).has('meet')) return; const code = new URLSearchParams(location.hash.slice(1)).get('meet'); history.replaceState(history.state, '', location.pathname + location.search); MSG.meet = code || true; };
readMeetHash();
const msgDraw = () => { if (U.sel === 'messages') render(); };
const msgTry = async (f) => { try { await f(); } catch (e) { alert(String((e && e.message) || e)); } msgDraw(); };
/** a sheet: at the thumb on a phone, in the middle on a computer */
function msgSheet(title, body) { bottomSheet(title, body); if (matchMedia('(min-width:801px)').matches) document.getElementById('modal').classList.replace('bottom', 'center'); }
const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

/* ---- Matrix ---- */
const MX_KEPT = 'matrix-chat';
async function mxOpen(session, password) {
  const M = await import('./matrix-chat.mjs');
  // one tab at a time: two would spoil each other's encryption keys
  const mine = !navigator.locks || await new Promise((ok) => { navigator.locks.request('foldbase-matrix', { ifAvailable: true }, (l) => { ok(!!l); return l ? new Promise((end) => { MSG.unlock = end; }) : null; }); });
  if (!mine) throw new Error('Matrix is open in another tab.');
  try { MSG.mx = await M.openChat(session, { password, onChange: () => { clearTimeout(MSG.soon); MSG.soon = setTimeout(msgDraw, 150); } }); }
  catch (e) { if (MSG.unlock) MSG.unlock(); if (e.code === 'SIGNED_OUT') await talkIn().keepSecret(MX_KEPT, null); throw e; }
  MSG.ok = await MSG.mx.verified().catch(() => false);
}
/** on opening Messages: sign back in from what this device kept, or finish a sign-in that went through the server's own page */
async function mxResume() {
  if (MSG.resumed || MSG.mx || !talkIn()) return;
  MSG.resumed = true;   // once: what it draws calls here again
  MSG.mxBusy = 'Matrix…'; MSG.mxErr = '';
  try {
    const back = JSON.parse(sessionStorage.getItem('eodb-matrix-sso') || 'null');
    if (back && back.token) { sessionStorage.removeItem('eodb-matrix-sso'); await mxKeep(await (await import('./matrix-chat.mjs')).signIn({ server: back.server, loginToken: back.token })); }
    else { const s = await talkIn().keptSecret(MX_KEPT); if (s) await mxOpen(s); }
  } catch (e) { MSG.mxErr = String(e.message || e); }
  MSG.mxBusy = ''; msgDraw();
}
async function mxKeep(session, password) {
  if (window.keepNow && !await keepNow()) throw new Error('This Foldbase could not be saved.');
  await talkIn().keepSecret(MX_KEPT, session);
  await mxOpen(session, password);
  const k = MSG.mx.recovery();
  if (k) openSheet('<h3>Matrix recovery key</h3><p><code class="u-wrap">' + esc(k) + '</code></p><button class="b p" onclick="navigator.clipboard.writeText(\'' + esc(k) + '\');closeM()">Copy</button>');
}
const val = (id) => ((document.getElementById(id) || {}).value || '').trim();
function mxSignIn() {
  const server = val('mxs'), user = val('mxu'), password = (document.getElementById('mxp') || {}).value || '';
  return msgTry(async () => { if (!server || !user || !password) throw new Error('Server, name and password.'); const M = await import('./matrix-chat.mjs'); const session = await M.signIn({ server, user, password }); closeM(); await mxKeep(session, password); });
}
function mxSso() {
  return msgTry(async () => {
    const server = val('mxs'); if (!server) throw new Error('Name your server.');
    const M = await import('./matrix-chat.mjs');
    sessionStorage.setItem('eodb-matrix-sso', JSON.stringify({ server }));
    location.href = M.ssoUrl(server, location.origin + location.pathname);
  });
}
function mxSignOut() { return msgTry(async () => { if (!confirm('Sign out of Matrix on this device?')) return; await MSG.mx.signOut(); await talkIn().keepSecret(MX_KEPT, null); MSG.mx = null; MSG.open = null; if (MSG.unlock) MSG.unlock(); }); }
function mxVerify() { const k = val('mxrk'); return msgTry(async () => { await MSG.mx.verify(k); MSG.ok = await MSG.mx.verified(); closeM(); }); }

/* ---- Foldbase: two people (pairs.mjs) ---- */
/** the talks of the Foldbase that is open now. Made again when that changes */
async function pairsNow() {
  const at = await privReady(); if (!at) throw new Error('Messages are locked.'); if (MSG.pairs && MSG.pairsOf === at) return MSG.pairs;
  const P = await import('./pairs.mjs'); if (at !== talkIn()) return pairsNow(); if (MSG.pairs && MSG.pairsOf === at) return MSG.pairs;
  if (MSG.pairs) MSG.pairs.close();
  MSG.lib = P; MSG.pairsOf = at;
  return (MSG.pairs = P.pairs(at, { routes: () => [...phoneWays(), ...(window.EODB_MEET || [])], base: inviteBase, onChange: () => { refreshLog(); talksNow(); msgDraw(); msgTick(); } }));
}
/* ---- find me (find.mjs): off until turned on ---- */
const findAt = () => window.EODB_FIND || 'https://matrix.foldbase.org/find';
async function findNow() {
  const P = await pairsNow(); if (MSG.find && MSG.findOf === P) return MSG.find; const F = await import('./find.mjs'); if (MSG.find && MSG.findOf === P) return MSG.find;
  MSG.findLib = F; MSG.findOf = P; return (MSG.find = F.finder(talkIn(), P, { at: findAt, places: meetAt, onChange: () => { refreshLog(); msgDraw(); msgTick(); } }));
}
const findAsks = () => (MSG.find && MSG.findOf === MSG.pairs && talkIn() && MSG.pairsOf === talkIn() ? MSG.find.asks() : []);
function findMe() {
  return msgTry(async () => {
    const m = (await findNow()).me();
    msgSheet('Find me', '<form class="msg-form stack" autocomplete="off" onsubmit="event.preventDefault();findMeOn()"><input class="txt" id="fmn" maxlength="80" placeholder="Name" aria-label="Name" value="' + esc(m.name || myName()) + '"><input class="txt" id="fma" maxlength="160" placeholder="About you (optional)" aria-label="About you" value="' + esc(m.about) + '"><p class="note" id="fmsaid" role="status">Anyone can see this.</p><button class="b p wide" id="fmgo" type="submit">' + (m.on ? 'Save' : 'Turn on') + '</button>' + (m.on ? '<button class="b wide" type="button" onclick="findMeOff()">Turn off</button>' : '') + '</form>');
  });
}
const findSaid = (t) => { const e = document.getElementById('fmsaid'); if (e) e.textContent = t; };
async function findMeOn() {
  const go = document.getElementById('fmgo'), name = val('fmn'), about = val('fma'); if (!name) return findSaid('Add a name.'); go.disabled = true;
  try { if (!await keepNow()) throw new Error('This Foldbase could not be saved.'); await (await findNow()).on({ name, about }); keepMyName(name); closeM(); snack('People can find you'); render(); } catch (e) { go.disabled = false; findSaid(e.message); }
}
async function findMeOff() { try { await (await findNow()).off(); closeM(); snack('Off'); render(); } catch (e) { findSaid(e.code === 'OFFLINE' ? 'No answer. It goes off when the list answers.' : e.message); } }
/** looks on the public list, only when pressed: what is typed under New is otherwise looked for on this device alone */
async function findPeople(q) {
  const el = document.getElementById('nwl'), here = () => el.isConnected && val('nwq') === q, line = (t) => { el.innerHTML = '<p class="note" role="status">' + esc(t) + '</p>'; }; line('Looking\u2026');
  try {
    const r = await (await findNow()).search(q); if (!here()) return; if (!r.people.length) return line('Nobody by that name.');
    MSG.rows = r.people.map((p) => ({ run: () => findAskSheet(p) })); el.innerHTML = r.people.map((p, i) => '<button class="irow" onclick="MSG.rows[' + i + '].run()">' + avatar(p.name) + '<span><b>' + esc(p.name) + '</b>' + (p.about ? '<small>' + esc(p.about) + '</small>' : '') + '</span></button>').join('') + (r.more ? '<p class="note">More. Type more of the name.</p>' : '');
  } catch (e) { if (here()) line(e.message); }
}
function findAskSheet(p) {
  msgSheet(p.name, (p.about ? '<p class="note">' + esc(p.about) + '</p>' : '') + '<form class="msg-form stack" autocomplete="off" onsubmit="event.preventDefault();MSG.askThem()"><input class="txt" id="fan" maxlength="80" placeholder="Your name" aria-label="Your name" value="' + esc(myName()) + '"><input class="txt" id="fax" maxlength="500" placeholder="Message (optional)" aria-label="Message"><button class="b p wide" id="fago" type="submit">Ask to connect</button></form><p class="note" id="fmsaid" role="status"></p>');
  MSG.askThem = async () => {
    const me = val('fan'), go = document.getElementById('fago'); if (!me) return findSaid('Add your name.'); go.disabled = true;
    try { if (!await keepNow()) throw new Error('This Foldbase could not be saved.'); const id = await (await findNow()).ask(p, { me, x: val('fax') }); keepMyName(me); closeM(); talksNow(); MSG.open = { via: 'invite', id }; goSection('messages'); } catch (e) { go.disabled = false; findSaid(e.message); }
  };
}
const findYes = (id) => msgTry(async () => { const F = await findNow(); MSG.open = { via: 'pair', id: await F.yes(id, { me: F.me().name }) }; talksNow(); MSG.at = 0; pairTick(); });
const findNo = (id) => msgTry(async () => { await (await findNow()).no(id); MSG.open = null; });
/* is it who they say? Only if somebody wants to know: a number said on a call, six figures read back, and both sides see whether it is one talk */
function checkPerson(id) { msgSheet('Check ' + pairOf(id).name, '<p class="note">Do this on a call.</p><button class="b p wide" onclick="checkSay(\'' + id + '\')">Say a number</button><button class="b wide u-mt8" onclick="numberSheet()">They said a number</button>'); }
function checkSay(id) {
  return msgTry(async () => {
    await findNow(); const M = await MEET(), P = await pairsNow(), F = MSG.findLib, number = M.newNumber(), name = pairOf(id).name; let over = false, give = null;
    msgSheet('Say this', '<div class="meet-n" id="meetn" aria-label="' + esc([...number].join(' ')) + '">' + esc(M.spoken(number)) + '</div><p class="note">They press New and type it.</p><div id="meetback" hidden>' + figuresBox('meetq', 7, 'Number they see', 'Check', 'MSG.give()') + '</div>');
    const at = document.getElementById('meetn'), here = () => at.isConnected && !over; window.KEEP_CLOSE = () => { over = true; if (give) give(null); };
    MSG.give = () => { const v = [...val('meetq')].filter((c) => c >= '0' && c <= '9').join(''); if (v.length !== 6 || !give) return; document.getElementById('meetqgo').disabled = true; meetSaid('Checking\u2026'); const g = give; give = null; g(v); };
    M.host(number, meetAt(), { stopped: () => over, way: async () => F.check(id), stage: () => { if (here()) { document.getElementById('meetback').hidden = false; document.getElementById('meetq').focus(); } },
      typed: ({ wrong }) => new Promise((ok) => { if (!here()) return ok(null); give = ok; document.getElementById('meetqgo').disabled = false; if (wrong) { meetSaid('Not their number. Ask again.'); document.getElementById('meetq').value = ''; } }) })
      .then((back) => checkDone(back === F.check(id) ? id : null, name, id), (x) => { if (!over) msgSheet('Not checked', '<p class="note">' + esc(x.message) + '</p><button class="b p wide" onclick="checkSay(\'' + id + '\')">Try again</button>'); });
  });
}
/** `same`: the talk both sides have, or null. `of`: the one that was asked about, where this side knows */
async function checkDone(same, name, of) {
  if (same) { await (await pairsNow()).checked(same); talksNow(); MSG.open = { via: 'pair', id: same }; goSection('messages'); return msgSheet('Checked', '<p class="note">You are talking to the person on the call.</p>'); }
  msgSheet('Not the same person', '<p class="note">The person on the call is not who this chat is with.</p>' + (of ? '<button class="b p wide" onclick="personBlock(\'' + of + '\',true)">Block ' + esc(name) + '</button>' : ''));
}
/** where an invite link opens: an installed app's own address means nothing to anybody else, so it names the website */
const inviteBase = () => window.EODB_SITE || linkBase() || location.href;
function talksNow() { if (MSG.pairs && talkIn() && MSG.pairsOf === talkIn()) MSG.talks = MSG.pairs.list(); return MSG.talks; }
/** collect and send: often while Messages is open, now and then otherwise (a relay that can tells at once: push-watch.mjs) */
async function pairTick() {
  if (!window.ENGINE && typeof ENGINE === 'undefined' || !ENGINE || !ENGINE.role || FRAMED || UNSAVED || ENGINE.mirror || !talkIn()) return;
  const P = await pairsNow(), t = talksNow(); if (Date.now() - (MSG.findAt || 0) > 61_000) { MSG.findAt = Date.now(); findNow().then((F) => F.tick()).catch((e) => console.warn('find me:', (e && e.message) || e)); }
  if (!t.pairs.length && !t.invites.length) return;
  if (!MSG.landed) { MSG.landed = true; if (t.pairs.length && U.sel === 'home' && !hashNow().has('doc') && !hashNow().has('note') && !ENGINE.view().some((e) => e.op === 'doc+' || e.op === 'file+')) goSection('messages'); }
  const wait = U.sel === 'messages' && !document.hidden ? 5000 : 30000; if (Date.now() - (MSG.at || 0) < wait) return;
  MSG.at = Date.now(); try { await P.tick(); await cxFromTalks(P); } catch (e) { console.warn('messages:', e && e.message || e); }
}
setInterval(() => { pairTick().catch(() => {}); }, 2500);
const pairOf = (id) => MSG.talks.pairs.find((p) => p.id === id);
const myName = () => { const l = [...MSG.talks.pairs, ...MSG.talks.invites].filter((x) => x.me); let kept = ''; try { kept = localStorage.getItem('eodb-my-name') || ''; } catch { /* none */ } return kept || (l.length ? l[l.length - 1].me : ''); };
const keepMyName = (n) => { try { if (n) localStorage.setItem('eodb-my-name', n); } catch { /* asked again */ } };
const cardWord = (c) => (!c ? '' : c.k === 'thing' || c.k === 'folder' ? c.t : c.k === 'doc' ? c.title : c.k === 'intro' ? 'Meet ' + c.name : c.k === 'invite' ? 'Invite from ' + c.name : '');

/** one of the two ways to link: somebody else. They get what is sent to them and nothing more */
function inviteSheet() { msgNew('Connect with a user'); }
/** a chat with somebody who is not connected yet: nothing is made until the first message is sent, and that message goes inside the invite */
function draftChat(name, ct, card) { talksNow(); MSG.open = { via: 'new', id: ct || name, name, ct: ct || '', card: card || null }; MSG.draft = ''; MSG.focus = true; goSection('messages'); }
const inviteTo = (name, ct) => draftChat(name, ct);
function firstSend(x) { const o = MSG.open; MSG.draft = x; return sayInvite({ name: o.name, ct: o.ct, card: o.card, x }); }   // the message stays in its box until they are in
const talkWith = (list, name, ct) => (ct && list.find((c) => c.ct === ct)) || list.find((c) => c.name === name && !(ct && c.ct)) || null;

const MEET = () => import('./keys/ins-figure/meet.mjs');
/** the address that is said or scanned: one that opens anywhere, so a copy running on this computer names the website */
const meetBase = () => window.EODB_SITE || phoneBase() || (linkBase() || 'https://foldbase.org/');
const meetAt = () => pairRelays(new URL(meetBase()).origin);   // both sides ask the relays of that address
const figuresBox = (id, most, label, word, go) => '<form autocomplete="off" onsubmit="event.preventDefault();' + go + '"><input class="txt meet-in" id="' + id + '" inputmode="numeric" maxlength="' + most + '" aria-label="' + label + '" placeholder="' + label + '"><button class="b p wide u-mt8" id="' + id + 'go" type="submit">' + word + '</button></form><p class="note" id="meetsaid" role="status"></p>';
const meetSaid = (t) => { const e = document.getElementById('meetsaid'); if (e) e.textContent = t; };
/** invite somebody, talking to them: the address and the number are said, and what their screen shows is typed here. `f`: who, and the first message, which goes once they are in */
function sayInvite(f) {
  return msgTry(async () => {
    if (!await keepNow()) throw new Error('This Foldbase could not be saved.');
    const P = await pairsNow(), M = await MEET(), number = M.newNumber(), me = myName(), c = PIM().contacts.find((x) => (f.ct ? x.id === f.ct : (x.name || '') === f.name)) || {};
    const tel = String((c.phones || [])[0] || '').split(' ').join(''), mail = (c.emails || [])[0] || '', e = encodeURIComponent, heads = (me ? me + ' invited' : 'I invited') + ' you to Foldbase. ' + (me ? 'They' : 'I') + ' will tell you how to join when you talk.';   // nothing in it opens anything: no number, no link
    const way = (icon, word, href) => '<a class="b' + (icon === 'phone' ? ' p' : '') + '" href="' + esc(href) + '">' + ic(icon) + ' ' + word + '</a>', at = new URL('join', meetBase()), code = M.newCode(), url = new URL('#meet=' + code, meetBase()).href; let qr = ''; try { qr = await qrFor(url); } catch { /* the number is enough */ }
    let over = false, give = null, pair = null; MSG.number = number; MSG.code = url;   // on this screen and nowhere else
    msgSheet('Invite ' + f.name, (qr ? '<div id="meetqr"><img class="iqr meet-qr" alt="Code to scan" src="' + qr + '"><p class="meet-say">Scan it, or say this. Never send it.</p></div>' : '<p class="meet-say">Say this. Never send it.</p>') + '<div class="meet-at">' + esc(at.host + at.pathname) + '</div><div class="meet-n" id="meetn" aria-label="' + esc([...number].join(' ')) + '">' + esc(M.spoken(number)) + '</div>'
      + '<div id="meetback" hidden>' + figuresBox('meetq', 7, 'Number they see', 'Connect', 'MSG.give()') + '</div>'
      + '<div class="meet-ways">' + (tel ? way('phone', 'Call', 'tel:' + tel) : '') + (mail ? way('envelope', 'Email first', 'mailto:' + e(mail) + '?subject=' + e('Foldbase') + '&body=' + e(heads)) : tel ? way('chat-text', 'Text first', 'sms:' + tel + '?&body=' + e(heads)) : '') + '</div>');
    const mine = document.getElementById('meetn'), here = () => mine.isConnected && !over;
    window.KEEP_CLOSE = () => { over = true; MSG.number = MSG.code = null; if (give) give(null); };
    MSG.give = () => { const v = val('meetq').split('').filter((x) => x >= '0' && x <= '9').join(''); if (v.length !== 6 || !give) return; document.getElementById('meetqgo').disabled = true; meetSaid('Checking\u2026'); const g = give; give = null; g(v); };
    const way_ = async () => { if (pair) throw new Error('used'); pair = 'making'; const x = await P.propose({ me, name: f.name, ct: f.ct || '', places: meetAt() }); pair = x.id; return x.text; };   // whichever is first, the code or the number, and only one of them
    let by = null; const claim = (w) => { by ||= w; }, running = (w) => () => over || (by !== null && by !== w);
    const spoken = M.host(number, meetAt(), { stopped: running('number'), way: async () => { claim('number'); return way_(); }, stage: () => { if (!here()) return; const q = document.getElementById('meetqr'); if (q) q.hidden = true; document.getElementById('meetback').hidden = false; document.getElementById('meetq').focus(); },
      typed: ({ wrong }) => new Promise((ok) => { if (!here()) return ok(null); give = ok; document.getElementById('meetqgo').disabled = false; if (wrong) { meetSaid('Not their number. Ask again.'); document.getElementById('meetq').value = ''; } }) });
    const scanned = M.hostScan(code, meetAt(), { stopped: running('code'), stage: () => claim('code'), way: way_ });
    const mine_ = (p, w) => p.catch((x) => { if (by && by !== w) return new Promise(() => {}); throw x; });   // the one not used ends quietly
    Promise.race([mine_(spoken, 'number'), mine_(scanned, 'code')]).then(async (back) => {
      await P.learn(pair, back, { keep: true }); if (f.x || f.card) await P.send(pair, f.x || '', f.card || null); if (f.old) await P.endInvite(f.old);
      const was = here(); MSG.draft = ''; talksNow(); MSG.open = { via: 'pair', id: pair }; if (was) closeM(); msgDraw(); MSG.at = 0; pairTick();
    }).catch(async (x) => {
      if (!over) console.warn('invite:', x.code || '', x.message);
      const shown = here(); over = true; if (pair && pair !== 'making') await P.drop(pair).catch(() => {}); talksNow(); msgDraw(); if (!shown) return;
      msgSheet(x.code === 'TRIES' ? 'Too many wrong tries' : 'Not connected', (typeof x.code === 'string' ? '' : '<p class="note">' + esc(x.message || x) + '</p>') + '<button class="b p wide" onclick="closeM();MSG.again()">Try again</button>'); MSG.again = () => sayInvite(f);
    });
  });
}
/** the other side: the number somebody said, then the figures to read back */
function numberSheet(typed = '') {
  const cam = window.EODB_SCAN && EODB_SCAN.canScan(); let eye = null;
  msgSheet('Join', figuresBox('meetnq', 20, 'Number they said', 'Join', 'numberGo()') + (cam ? '<video id="meetcam" class="meet-cam" playsinline muted hidden></video><button class="b wide u-mt8" id="meetscan" onclick="MSG.scan()">Scan</button>' : ''));
  MSG.scan = async () => { const v = document.getElementById('meetcam'); v.hidden = false; document.getElementById('meetscan').hidden = true; window.KEEP_CLOSE = () => { if (eye) eye.stop(); };
    try { eye = await EODB_SCAN.startScan(v, async (t) => { const c = meetCode(t); if (!c) { meetSaid('Not an invite.'); return false; } scanGo(c); return true; }); } catch { v.hidden = true; meetSaid('No camera. Type the number.'); } };
  const q = document.getElementById('meetnq'); q.value = typed; q.focus();
}
function numberGo() {
  return msgTry(async () => {
    const M = await MEET(), typed = val('meetnq'), number = M.readNumber(typed); if (!number) return meetSaid('12 figures.');
    const go = document.getElementById('meetnqgo'); if (go.disabled) return; go.disabled = true; meetSaid('Checking\u2026'); let over = false; const slow = setTimeout(() => { if (document.getElementById('meetnq')) meetSaid('Still looking. Is it right?'); }, 15_000); window.KEEP_CLOSE = () => { over = true; };
    try {
      if (!await keepNow()) throw new Error('This Foldbase could not be saved.'); const P = await pairsNow(), me = myName(); await findNow(); const F = MSG.findLib;
      const id = await M.guest(number, meetAt(), { stopped: () => over, take: async (way) => { if (F.isCheck(way)) { const p = F.checkWith(way, P.list().pairs); return { back: p ? F.check(p.id) : 'no', result: { same: p ? p.id : null } }; } const x = await P.join(way, { me }); return { back: x.text, result: x.id }; },
        show: (f) => { msgSheet('Read this to them', '<div class="meet-n" id="meetf" aria-label="' + esc([...f].join(' ')) + '">' + esc(M.spoken(f)) + '</div>'); window.KEEP_CLOSE = () => { over = true; }; } });
      if (id && typeof id === 'object') return void await checkDone(id.same, '', null);
      if (!over) closeM(); MSG.open = { via: 'pair', id }; talksNow(); goSection('messages'); MSG.at = 0; pairTick();
    } catch (x) {
      if (over) return; console.warn('join:', x.code || '', x.message); if (!document.getElementById('meetnq')) numberSheet(); document.getElementById('meetnqgo').disabled = false;
      if (x.code === 'WRONG') { document.getElementById('meetnq').value = typed; return meetSaid('Not right. Check it.'); }
      meetSaid(typeof x.code === 'string' ? 'No answer. Check it, or ask for a new one.' : String(x.message || x));
    } finally { clearTimeout(slow); }
  });
}
const meetCode = (t) => { const at = String(t).indexOf('#meet='); return at < 0 ? null : String(t).slice(at + 6).trim() || null; };
/** a code that was scanned: nothing to press or type. Who showed it is told no name by this side: they wrote one already */
function scanGo(code) {
  return msgTry(async () => {
    const M = await MEET(); if (!M.isCode(code)) return numberSheet(); let over = false; msgSheet('Connecting\u2026', '<p class="note" id="meetsaid" role="status"></p>'); window.KEEP_CLOSE = () => { over = true; };
    try {
      if (!await keepNow()) throw new Error('This Foldbase could not be saved.'); const P = await pairsNow();
      const id = await M.guestScan(code, meetAt(), { stopped: () => over, take: async (way) => { const x = await P.join(way, { me: '' }); return { back: x.text, result: x.id }; } });
      if (!over) closeM(); MSG.open = { via: 'pair', id }; talksNow(); goSection('messages'); MSG.at = 0; pairTick();
    } catch (x) { if (over) return; console.warn('scan:', x.code || '', x.message); msgSheet('Not connected', '<p class="note">' + (typeof x.code === 'string' ? 'The code was used or closed. Ask for a new one.' : esc(x.message || x)) + '</p>'); }
  });
}
/** an invite an older copy made, still waiting: asked again by voice, and its link ends once they are in */
function inviteAgain(id) { const i = MSG.talks.invites.find((x) => x.id === id); if (i) return sayInvite({ name: i.name, ct: i.ct, card: i.card, x: i.x, old: id }); }
const inviteEnd = (id) => msgTry(async () => { await (await pairsNow()).endInvite(id); MSG.open = null; });
/* an invite that was opened: who, what for, yes or no */
async function msgAsk() {
  const a = MSG.ask; if (!a || !ENGINE || FRAMED) return; MSG.open = null; if (U.sel !== 'messages') goSection('messages'); else render();
  if (a.seen || a.busy) return; a.busy = true; a.err = '';
  try { a.seen = await (await pairsNow()).look(a.link); } catch (e) {
    if (e.code === 'have') { askDone(); talksNow(); MSG.open = { via: 'pair', id: e.pair }; return msgDraw(); }   // tapped again: the chat it made
    a.err = String(e.message || e); a.again = e.code === 'offline'; a.over = e.code === 'used' || e.code === 'ended' || e.code === 'bad';
  }
  a.busy = false; msgDraw();
}
const askDone = () => { MSG.ask = null; try { sessionStorage.removeItem('eodb-invite'); } catch { /* none */ } };
function askNo() { askDone(); msgDraw(); }
function askYes() {
  const a = MSG.ask, me = myName(); if (a.busy) return; a.me = me; a.reply = val('askq') || a.reply || ''; a.busy = true; msgDraw(); keepMyName(me);
  return msgTry(async () => {
    try {
      if (!await keepNow()) throw new Error('This Foldbase could not be saved.');
      const P = await pairsNow(), id = await P.accept(a.seen, { me, via: a.via }); askDone(); talksNow(); MSG.open = { via: 'pair', id }; if (a.reply) await P.send(id, a.reply); goSection('messages');
      if (a.seen.card) cardOpen(a.seen.card); MSG.at = 0; pairTick();
    } catch (e) { a.busy = false; if (e.code === 'used' || e.code === 'ended') { a.seen = null; a.err = e.message; a.over = true; } else throw e; }
  });
}
/** a browser inside another app (a webview): what it saves may be gone with it, and a one-time invite with it */
function inAnotherApp() {
  if (window.EODB_SHELL || window.foldbaseHost) return false; const u = navigator.userAgent;
  return u.includes('; wv)') || ['FBAN/', 'FBAV/', 'Instagram', 'MicroMessenger', ' Line/'].some((x) => u.includes(x)) || ((u.includes('iPhone') || u.includes('iPad')) && !u.includes('Safari/') && !navigator.standalone);
}
const askUrl = () => new URL('link.html', inviteBase()).href + MSG.ask.link.slice(MSG.ask.link.indexOf('#i='));
const askCopy = () => navigator.clipboard.writeText(askUrl()).then(() => snack('Copied'), () => openSheet('<input class="u-w100" readonly value="' + esc(askUrl()) + '" onclick="this.select()">'));
function vAsk(a) {
  if (a.err) return '<div class="iask">' + ic('envelope') + '<h1>' + esc(a.err) + '</h1>' + (a.over ? '<p class="note">Ask them for a new one.</p>' : '') + (a.again ? '<button class="b p" onclick="msgAsk()">Try again</button>' : '') + '<button class="b" onclick="askNo()">Close</button></div>';
  if (!a.seen) return '<div class="iask"><p class="note">Opening invite…</p></div>';
  // the app can be asked for only where there is one: Android, or a Mac
  const u = navigator.userAgent, inside = inAnotherApp(), app = !window.EODB_SHELL && !window.foldbaseHost && !matchMedia('(display-mode: standalone)').matches && !inside && (u.includes('Android') || (u.includes('Macintosh') && !navigator.maxTouchPoints));
  const x = a.seen.x, card = a.seen.card, what = card ? '“' + esc(card.title) + '”' : '';
  return '<div class="iask">' + avatar(a.seen.name) + '<h1>' + (x ? esc(a.seen.name === 'Someone' ? 'New message' : a.seen.name) : esc(a.seen.name) + ' invited you to ' + (what || 'chat')) + '</h1>'
    + (x ? '<div class="ib them iask-msg">' + (what ? '<small>' + what + '</small>' : '') + '<span>' + esc(x) + '</span></div>' : '')
    + (inside ? '<div class="note wwarn">You are inside another app. Open this in your browser to keep the chat.</div><button class="b" onclick="askCopy()">Copy link</button>' : '<p class="note">No sign-up.</p>')
    + '<input class="txt" id="askq" placeholder="Reply" aria-label="Reply" value="' + esc(a.reply || '') + '" oninput="MSG.ask.reply=this.value;document.getElementById(\'askgo\').textContent=this.value.trim()?\'Reply\':\'Accept\'" onkeydown="if(event.key===\'Enter\')askYes()">'
    + '<button class="b p" id="askgo" onclick="askYes()"' + (a.busy ? ' disabled' : '') + '>' + (a.reply ? 'Reply' : 'Accept') + '</button><button class="b g" onclick="askNo()">Not now</button>'
    + (app ? '<button class="link" onclick="askInApp()">Open in app</button>' : '') + '</div>';
}
/** the link holds the invite, and another app may claim foldbase: links. Only Android can name the app it is for (and comes back here where there is none); on a Mac it is copied, to paste under New */
function askInApp() {
  const l = MSG.ask.link;
  if (navigator.userAgent.includes('Android')) { location.href = 'intent://link' + l + '#Intent;scheme=foldbase;package=app.foldbase;S.browser_fallback_url=' + encodeURIComponent(askUrl()) + ';end'; return; }
  navigator.clipboard.writeText(askUrl()).then(() => snack('Copied. In the app: Messages, New, paste.'), () => {});
  location.href = 'foldbase://link';
}

/* what a message can carry */
function cardOpen(c) { if (c.k !== 'doc') return; openSheet('<div class="fh u-mb6"><h2 class="shname">' + esc(c.title) + '</h2><button class="b g u-push" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div><iframe class="idoc" title="' + esc(c.title) + '" src="' + esc(c.url) + '"></iframe>'); document.getElementById('modal').classList.add('ful'); }
const cardAt = (id) => { const p = pairOf(MSG.open.id); return { p, m: p.messages.find((x) => x.id === id) }; };
function cardTap(id) {
  const { p, m } = cardAt(id), c = m.card;
  if (c.k === 'doc') return cardOpen(c);
  if (c.k === 'intro') return msgTry(async () => { await (await pairsNow()).meet(p.id, c, p.me); });
  if (c.k === 'invite') { MSG.ask = { link: c.link.slice(c.link.indexOf('#i=')), me: p.me, via: m.id }; return msgAsk(); }
}
/** an introduction still waiting for this person's yes */
const asksMe = (p, m) => !m.mine && !!m.card && ((m.card.k === 'intro' && !p.messages.some((q) => q.mine && q.card && q.card.k === 'meet' && q.card.id === m.card.id)) || (m.card.k === 'invite' && !MSG.talks.pairs.some((q) => q.via === m.id)));
function cardHtml(p, m) {
  const c = m.card; if (!c) return '';
  if (c.k === 'thing') return m.mine ? '<div class="icard">' + cxIcon(c.f) + '<b>' + esc(c.t) + '</b></div>' : '<button class="icard thing" id="thing-' + m.id + '" onclick="thingOpen(\'' + p.id + '\',\'' + m.id + '\')">' + cxIcon(c.f) + '<b>' + esc(c.t) + '</b><span>Open</span></button>';
  if (c.k === 'folder') return m.mine ? '<div class="icard">' + ic('folder') + '<b>' + esc(c.t) + '</b></div>' : '<button class="icard thing" id="thing-' + m.id + '" onclick="fdCome(\'' + p.id + '\',\'' + m.id + '\')">' + ic('folder') + '<b>' + esc(c.t) + '</b><span>Open</span></button>';
  if (c.k === 'doc') return '<button class="icard" onclick="cardTap(\'' + m.id + '\')">' + ic('file-text') + '<b>' + esc(c.title) + '</b></button>';
  if (c.k === 'meet') return '<small>You said yes to meeting ' + esc(c.name) + '.</small>';
  if (m.mine) return '<small>' + (c.k === 'intro' ? 'You introduced ' + esc(c.name) + '.' : 'You passed on an invite from ' + esc(c.name) + '.') + '</small>';
  return '<div class="icard"><span><b>Meet ' + esc(c.name) + '</b></span>' + (asksMe(p, m) ? '<button class="b p" onclick="cardTap(\'' + m.id + '\')">Accept</button>' : ic('check')) + '</div>';
}
/* ---- one message: delete, take back, hide ---- */
const msgKey = (cur, m) => (cur.via === 'pair' ? (m.eid ? 'pair|' + cur.id + '|' + m.id : '') : cur.via === 'matrix' ? 'matrix|' + cur.id + '|' + m.id : m.eid ? 'lora|' + (cur.via === 'lora' ? cur.id : '') + '|' + m.eid : '');
function msgMore(key) {
  const [via, chat, id] = key.split('|');
  if (via === 'matrix') { const m = MSG.mx && MSG.mx.messages(chat).find((x) => x.id === id); return delMore(id, { local: true, takeBack: m && m.mine ? () => msgTry(() => MSG.mx.takeBack(chat, id)) : null }); }
  if (via === 'lora') return PRIV.area ? privMsg(id) : delMore(id, { del: true });
  const m = pairOf(chat)?.messages.find((x) => x.id === id); if (!m) return; if (PRIV.area) return privMsg(m.eid, m.mine ? () => msgTry(async () => { await (await pairsNow()).takeBack(chat, id); }) : null);
  delMore(m.eid, { del: true, takeBack: m.mine ? () => msgTry(async () => { await (await pairsNow()).takeBack(chat, id); }) : null });
}

/* what can be done with a person */
function personOpts(id) {
  const p = pairOf(id), others = MSG.talks.pairs.filter((x) => x.id !== id && !x.blocked), row = (icon, word, f, bad) => '<button class="srow' + (bad ? ' danger' : '') + '" onclick="' + f + '">' + ic(icon) + '<span>' + word + '</span></button>';
  msgSheet(p.name, '<div class="ibox">' + (p.blocked ? '' : row('users-three', 'Shared', 'cxWith(\'' + id + '\')')) + row('note-pencil', 'Rename', 'personRename(\'' + id + '\')') + (p.found && !p.checked && !p.blocked ? row('check-circle', 'Check', 'checkPerson(\'' + id + '\')') : '') + (others.length && !p.blocked ? row('users-three', 'Introduce', 'personIntro(\'' + id + '\')') : '') + row('prohibit', p.blocked ? 'Unblock' : 'Block', 'personBlock(\'' + id + '\',' + !p.blocked + ')', !p.blocked) + '</div>');
}
function personRename(id) { const n = prompt('Name', pairOf(id).name); closeM(); if (n && n.trim()) return msgTry(async () => { await (await pairsNow()).rename(id, n); }); }
function personBlock(id, on) { closeM(); if (on && !confirm('Block ' + pairOf(id).name + '? Nothing they send arrives.')) return; return msgTry(async () => { await (await pairsNow()).block(id, on); if (on) await cxDrop(id); }); }
function personIntro(id) { msgSheet('Introduce ' + pairOf(id).name + ' to', '<div class="ibox">' + MSG.talks.pairs.filter((x) => x.id !== id && !x.blocked).map((p) => '<button class="irow" onclick="closeM();msgTry(async()=>{await (await pairsNow()).introduce(\'' + id + '\',\'' + p.id + '\')})">' + avatar(p.name) + '<b>' + esc(p.name) + '</b></button>').join('') + '</div>'); }

/* ---- radio ---- */
const radioRows = () => { const L = talkLog(), out = new Map(), done = new Map(), off = new Set(L.filter((e) => e.op === 'retract').map((e) => e.body.of)); for (const e of L) if (e.op === 'radio-done+') done.set(e.body.of, e.body);
  for (const e of L) if ((e.op === 'radio+' || e.op === 'radio-out+') && !off.has(e.id)) { const mine = e.op === 'radio-out+', d = mine ? done.get(e.body.id) : null;
    (out.get(e.body.peer) || out.set(e.body.peer, []).get(e.body.peer)).push({ eid: e.id, mine, x: String(e.body.x), at: e.body.was || e.ts, state: mine ? (!d ? 'waiting for a radio' : d.ok ? '' : d.why) : '' }); }
  return out; };
/** on the desktop app this window carries: it writes what the radio heard, and sends what is waiting */
async function radioTick() {
  const h = window.foldbaseHost && window.foldbaseHost.radio;
  if (!h || !h.take || !ENGINE || FRAMED || ENGINE.mirror || MSG.radioBusy || (!UNSAVED && !talkIn())) return; MSG.radioBusy = true;
  try {
    const s = await h.status(); MSG.radio = s;
    if (!s.on) return;
    const R = await import('./radio-chat.mjs'), rc = (MSG.carrierOf === talkIn() && MSG.carrier) || (MSG.carrierOf = talkIn(), MSG.carrier = R.radioChat(talkIn(), { send: (to, text) => window.foldbaseHost.radio.send(to, text) }));
    const got = await h.take(0);
    if (got.length) { if (!await keepNow() || !await privReady()) return; if (rc !== MSG.carrier || MSG.carrierOf !== talkIn()) { MSG.carrier = null; return; } for (const m of got) rc.incoming(m.from, m.text); await talkIn().settle(); await h.take(got.length); }
    const sent = await rc.flush();
    if (got.length || sent) { refreshLog(); render(); }
  } catch (e) { console.warn('radio:', e && e.message || e); } finally { MSG.radioBusy = false; }
}
setInterval(radioTick, 4000);

/* ---- unread, notices, and the ways in from elsewhere ---- */
const seenAll = () => { try { return JSON.parse(localStorage.getItem('eodb-msg-seen') || '{}'); } catch { return {}; } };
const markSeen = (c) => { const s = seenAll(), k = c.via + ':' + c.id; if ((s[k] || 0) >= c.at) return false; s[k] = c.at; localStorage.setItem('eodb-msg-seen', JSON.stringify(s)); return true; };
const isUnread = (c) => (c.invite || c.inAt || (!c.mine && c.last !== '')) && (c.inAt || c.at) > (seenAll()[c.via + ':' + c.id] || 0);
let UNREAD = 0;
function msgUnread() { return UNREAD; }
/** a notice with the name only, never the words, and only while this window is not being looked at */
async function msgNotice(c) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !document.hidden) return;
  const title = c.name, o = { body: 'New message', tag: 'msg-' + c.via + ':' + c.id };
  try { const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (r) await r.showNotification(title, o); else new Notification(title, o); } catch { /* no notices here */ }
}
const askNotices = () => { try { if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission(); } catch { /* none */ } };
const TOLD = new Map();
/** every few seconds, wherever the person is: count what is new */
function msgTick() {
  if (!window.ENGINE || !ENGINE.role || FRAMED) return;
  if (talkIn() && !MSG.resumed) mxResume();
  if (MSG.meet && document.getElementById('main')) { const c = MSG.meet; MSG.meet = false; if (c === true) numberSheet(); else scanGo(c); }
  if (MSG.ask && !MSG.ask.shown && document.getElementById('main')) { MSG.ask.shown = true; msgAsk(); }
  talksNow();
  let n = 0;
  const open = U.sel === 'messages' && !document.hidden && MSG.open;
  for (const c of msgList()) {
    const k = c.via + ':' + c.id;
    if (open && open.via === c.via && open.id === c.id) markSeen(c);
    if (!isUnread(c)) continue; n++;
    if (TOLD.get(k) !== c.at) { if (TOLD.has(k) || MSG.ticked) msgNotice(c); TOLD.set(k, c.at); }
  }
  MSG.ticked = true;
  if (n !== UNREAD) { UNREAD = n; render(); }
}
setInterval(msgTick, 3000);
/** for the search palette */
function msgJumps() { try { return msgList().map((c) => ({ icon: 'chat-text', label: c.name, hint: 'Message', run: () => { MSG.open = { via: c.via, id: c.id }; MSG.draft = ''; goSection('messages'); } })); } catch { return []; } }
/** from a contact: the talk with them, or an invite with the name filled in */
function msgTo(name, ct) {
  talksNow(); const had = talkWith(msgList().filter((c) => !c.out), name, ct); MSG.open = had ? { via: had.via, id: had.id } : null; goSection('messages'); if (!had) { const out = talkWith(MSG.talks.invites.filter((i) => !i.over && !i.title), name, ct); if (out) { MSG.open = { via: 'invite', id: out.id }; return msgDraw(); } return draftChat(name, ct); }
}
/** Settings > Connected apps */
function msgSettingsCard() {
  mxResume();
  return '<div class="gt">FIND ME</div><div class="card"><div class="mrow">' + ic('user') + '<span><b>' + (MSG.find && MSG.find.me().on ? esc(MSG.find.me().name) : 'Find me') + '</b></span><button class="b" onclick="findMe()">' + (MSG.find && MSG.find.me().on ? 'Change' : 'Turn on') + '</button></div></div>'
    + '<div class="gt">MATRIX</div><div class="card"><div class="mrow">' + ic('chat-text') + '<span><b>' + esc(MSG.mx ? MSG.mx.me : 'Matrix') + '</b></span>'
    + (MSG.mx ? (MSG.ok ? '' : '<button class="b" onclick="mxAskKey()">Verify</button>') + '<button class="b g" onclick="mxSignOut()">Sign out</button>' : '<button class="b p" onclick="mxAsk()">Sign in</button>') + '</div></div>'
    + vMesh() + (MSG.radio && MSG.radio.address ? '<div class="gt">RADIO</div><div class="card"><code class="u-wrap">' + esc(MSG.radio.address) + '</code></div>' : '');
}
const mxAskKey = () => openSheet('<h3>Verify this device</h3><div class="msg-form"><input class="txt" id="mxrk" placeholder="Matrix recovery key"><button class="b p" onclick="mxVerify()">Verify</button></div>');

/* ---- the screen ---- */
/** one field: a name, an invite somebody sent, or a Matrix or radio address. What was typed says which */
function msgNew(title) {
  msgSheet(title || 'New message', '<input class="txt" id="nwq" placeholder="Name or number" aria-label="Name or number" autocomplete="off" oninput="msgNewList()" onkeydown="if(event.key===\'Enter\'){const b=document.querySelector(\'#nwl .irow\');if(b)b.click();}"><div class="ibox nwl" id="nwl"></div><button class="link" onclick="findMe()">Find me</button><button class="link" onclick="closeM();addDeviceSheet()">Add a device I control</button>');
  msgNewList(); if (matchMedia('(pointer:fine)').matches) document.getElementById('nwq').focus();
}
/** a device's code, or a link to a whole Foldbase, where a person's invite goes: explained, and used only on a second press */
function notInvite(typed) {
  const whole = typed.includes('eodb-join:') || typed.includes('pjoin='); MSG.pasted = typed;
  msgSheet(whole ? 'Opens a whole Foldbase' : 'Device code', (whole ? '<p class="note">Not a chat invite. Open it only if you meant to.</p>' : mineBand() + '<p class="note">For your own devices, not for chatting. To chat, connect with a user.</p>')
    + '<button class="b wide u-mt8" onclick="closeM();usePasted(MSG.pasted)">' + (whole ? 'Open it' : 'It is my device') + '</button><button class="b p wide u-mt8" onclick="inviteSheet()">Connect with a user</button>');
}
function msgNewList() {
  const el = document.getElementById('nwl'), typed = val('nwq'), q = typed.toLowerCase(), hit = (n) => !q || String(n).toLowerCase().includes(q), rows = [], add = (name, sub, run, icon) => rows.push({ name, sub, run, icon });
  const figures = [...typed].filter((c) => c >= '0' && c <= '9').join('');
  if (figures.length === 12 && [...typed].every((c) => '0123456789 -'.includes(c))) add('Join', '', () => { numberSheet(typed); numberGo(); }, 'plus');
  else if (meetCode(typed)) add('Join', '', () => scanGo(meetCode(typed)), 'plus');
  else if (typed.includes('#i=')) add('Open invite', '', () => { closeM(); MSG.ask = { link: typed.slice(typed.indexOf('#i=')).split(' ')[0] }; msgAsk(); }, 'envelope');
  else if (typed.startsWith('FBQ1.') || typed.startsWith('FBH1.') || EODB_LINK.readPasted(typed)) add(typed.includes('eodb-join:') || typed.includes('pjoin=') ? 'Not an invite. Opens a whole Foldbase' : 'Not an invite. A device code', '', () => notInvite(typed), 'device-mobile');
  else if ('@#!'.includes(typed[0] || ' ') && typed.includes(':')) add(typed, 'Matrix', () => (MSG.mx ? msgTry(async () => { const id = typed[0] === '@' ? await MSG.mx.start(typed) : await MSG.mx.join(typed); closeM(); MSG.open = { via: 'matrix', id }; }) : mxAsk()), 'chat-text');
  else if (typed[0] === '#' && typed.length > 1 && !typed.includes(' ')) add(typed, 'Mesh radio channel', () => { closeM(); meshOpen('c:' + typed, typed); }, 'broadcast');
  else if (q.length === 32 && [...q].every((c) => '0123456789abcdef'.includes(c))) add(typed.slice(0, 8), 'Radio', () => { closeM(); MSG.open = { via: 'lora', id: q }; msgDraw(); }, 'broadcast');
  else {
    const talks = msgList().filter((c) => !c.out && !c.blocked && hit(c.name)), all = msgList().filter((c) => !c.out);
    for (const c of talks.slice(0, 50)) add(c.name, platOf(c)[1], () => { closeM(); MSG.open = { via: c.via, id: c.id }; MSG.draft = ''; MSG.focus = true; msgDraw(); });
    for (const c of PIM().contacts.filter((x) => x.name && !talkWith(all, x.name, x.id) && hit(x.name)).slice(0, 100)) { const out = talkWith(MSG.talks.invites.filter((i) => !i.over && !i.title), c.name, c.id); add(c.name, out ? 'Invited' : '', () => { closeM(); if (!out) return inviteTo(c.name, c.id); MSG.open = { via: 'invite', id: out.id }; msgDraw(); }); }
    if ([...typed].length > 1) add('Find \u201c' + typed + '\u201d', 'Public list', () => findPeople(typed), 'magnifying-glass');
    if (typed && !rows.some((x) => x.name.toLowerCase() === q)) add(typed, 'New', () => { closeM(); inviteTo(typed); }, 'plus');
  }
  MSG.rows = rows; el.innerHTML = rows.map((x, i) => '<button class="irow" onclick="MSG.rows[' + i + '].run()">' + (x.icon ? '<i class="av">' + ic(x.icon) + '</i>' : avatar(x.name)) + '<span><b>' + esc(x.name) + '</b>' + (x.sub ? '<small>' + x.sub + '</small>' : '') + '</span></button>').join('');
}
function mxAsk() {
  msgSheet('Matrix', '<div class="msg-form stack">' + (MSG.mx ? '<input class="txt" id="mxto" placeholder="@name:server or #room:server"><button class="b p" onclick="mxNew()">Start</button>'
    : '<input class="txt" id="mxs" placeholder="Server" value="matrix.org"><input class="txt" id="mxu" placeholder="Name" autocomplete="username"><input class="txt" id="mxp" type="password" placeholder="Password" autocomplete="current-password"><button class="b p" onclick="mxSignIn()">Sign in</button><button class="b" onclick="mxSso()">Use server’s page</button>') + '</div>');
}
function mxNew() {
  const to = val('mxto');
  return msgTry(async () => { if (to[0] !== '@' && to[0] !== '#' && to[0] !== '!') throw new Error('@name:server or #room:server'); const id = to[0] === '@' ? await MSG.mx.start(to) : await MSG.mx.join(to); MSG.open = { via: 'matrix', id }; closeM(); });
}
function msgList() {
  const out = [];
  for (const p of MSG.talks.pairs) {
    const l = p.messages[p.messages.length - 1], i = p.messages.filter((m) => !m.mine).pop();
    out.push({ via: 'pair', id: p.id, ct: p.ct || '', name: p.name, last: l ? l.x || cardWord(l.card) : 'Connected', at: l ? l.at : p.at, inAt: p.blocked ? -1 : i ? i.at : p.side === 'a' ? p.at : -1, mine: l ? l.mine : true, blocked: p.blocked, request: p.messages.some((m) => asksMe(p, m)) });
  }
  for (const i of MSG.talks.invites) out.push({ via: 'invite', id: i.id, name: i.name, ct: i.ct || '', last: i.x || 'Invited' + (i.title ? ' to ' + i.title : ''), at: i.at || i.until - 7 * 864e5, mine: true, out: true, inAt: -1 });
  for (const a of findAsks()) out.push({ via: 'ask', id: a.id, name: a.name, last: 'Wants to connect', at: a.at, inAt: a.at, x: a.x, request: true, mine: false });
  if (MSG.mx) for (const r of MSG.mx.rooms()) out.push({ via: 'matrix', id: r.id, name: r.name, last: r.invite ? 'Invite' : r.last, at: r.at, invite: r.invite, request: r.invite, mine: r.mine });
  for (const [peer, m] of radioRows()) { const l = m[m.length - 1]; out.push({ via: 'lora', id: peer, name: peer.slice(0, 8), last: l.x, at: l.at, mine: l.mine }); }
  if (MSG.open && MSG.open.via === 'lora' && !out.some((c) => c.via === 'lora' && c.id === MSG.open.id)) out.push({ via: 'lora', id: MSG.open.id, name: MSG.open.id.slice(0, 8), last: '', at: Date.now(), mine: true });
  out.push(...meshTalks(), ...mailTalks());
  return out.sort((a, b) => (b.at || 0) - (a.at || 0));
}
/** what a chat goes through, and who can read it there: [icon, name, the words under the box]. Said on every row, over the chat, in the box and on the button that sends */
function platOf(c) {
  if (c.via === 'matrix') return ['chat-text', 'Matrix', 'Goes through Matrix, not Foldbase.'];
  if (c.via === 'mesh' && c.id[0] === 'n') return meshLocked(c.id) ? ['lock-simple', 'Foldbase by radio', 'Locked by Foldbase. Goes by radio.'] : ['broadcast', 'Radio', 'Goes by radio, locked by the radio only.'];
  if (c.via === 'mesh') return ['broadcast', 'Open radio', 'Anyone on this radio channel can read it.'];
  if (c.via === 'lora') return ['broadcast', 'Radio', 'Goes by radio.'];
  if (c.via === 'mail') return ['envelope', 'Email', 'Locked with their key, sent as email. The subject can be read on the way.'];
  return ['lock-simple', 'Foldbase', 'Locked by Foldbase. Only the two of you can read it.'];
}
const viaMark = (c) => { const [i, n] = platOf(c); return '<i class="ivia"' + (n === 'Foldbase by radio' ? ' aria-label="Locked by Foldbase"' : '') + ' data-by="' + c.via + '">' + ic(i) + ' ' + n + '</i>'; };
const sendBtn = (c) => '<button class="isend" onclick="msgSend()"><span>Send</span><small>' + platOf(c)[1] + '</small></button>';
const sendSays = (c) => '<p class="note isays">' + platOf(c)[2] + '</p>';
const msgWhen = (at) => { const d = new Date(at), days = (new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5; return !at ? '' : days < 1 ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : days < 7 ? d.toLocaleDateString([], { weekday: 'short' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
const msgOpenAt = (i) => { const c = MSG.shown[i]; MSG.open = { via: c.via, id: c.id }; MSG.draft = ''; MSG.focus = matchMedia('(pointer:fine)').matches; markSeen({ ...c, at: c.inAt || c.at }); msgDraw(); window.scrollTo(0, 0); };
const msgBack = () => { MSG.open = null; msgDraw(); };
function msgSend() {
  const el = document.getElementById('msgq'), x = (el && el.value || '').trim(), o = MSG.open; if (!o || (!x && !(o.via === 'new' && o.card))) return;
  askNotices(); if (o.via === 'new') return firstSend(x);
  el.value = ''; MSG.draft = ''; MSG.focus = true;
  return msgTry(async () => {
    try {
      if (o.via === 'matrix') await MSG.mx.send(o.id, x);
      else if (o.via === 'pair') await (await pairsNow()).send(o.id, x);
      else if (o.via === 'mesh') await meshSay(o, x);
      else if (o.via === 'mail') await mailSay(x);
      else { await talkPut('radio-out+', { id: newId(), peer: o.id, x: x.slice(0, 500) }); radioTick(); }
    } catch (e) { MSG.draft = x; throw e; }
  });
}
const msgRow = (c, i) => '<button class="irow' + (MSG.open && MSG.open.via === c.via && MSG.open.id === c.id ? ' on' : '') + (isUnread(c) ? ' new' : '') + '" onclick="msgOpenAt(' + i + ')">' + avatar(c.name) + '<span><b>' + esc(c.name) + viaMark(c) + '</b><small>' + esc((c.mine && !c.out && c.last !== 'Connected' ? 'You: ' : '') + String(c.last).slice(0, 80)) + '</small></span><em>' + msgWhen(c.at) + (isUnread(c) ? '<i class="msg-dot" role="img" aria-label="New"></i>' : '') + '</em></button>';
function inboxHtml(list) {
  const q = (MSG.q || '').toLowerCase(), rows = list.map((c, i) => [c, i]).filter(([c]) => !q || (c.name + ' ' + c.last).toLowerCase().includes(q)), asks = rows.filter(([c]) => c.request), rest = rows.filter(([c]) => !c.request && !c.blocked), shut = rows.filter(([c]) => c.blocked);
  const part = (t, l) => (l.length ? '<div class="gt">' + t + '</div>' + l.map(([c, i]) => msgRow(c, i)).join('') : '');
  return '<div class="phead"><h1>Messages</h1><span class="pact"><button class="tool solid" onclick="msgNew()">' + ic('plus') + ' New</button></span></div>' + privBar() + mailBar() + meshBar()
    + (MSG.mxBusy ? '<div class="note">' + MSG.mxBusy + '</div>' : '') + (MSG.mxErr ? '<div class="note">' + esc(MSG.mxErr) + '</div>' : '') + (MSG.mx && !MSG.ok ? '<button class="b" onclick="mxAskKey()">Verify Matrix</button>' : '')
    + (list.length > 7 || MSG.q ? '<input class="txt" id="msgfind" placeholder="Search" aria-label="Search messages" value="' + esc(MSG.q || '') + '" oninput="MSG.q=this.value;render();focusId(\'msgfind\')">' : '')
    + (list.length ? part('REQUESTS', asks) + (asks.length && rest.length ? '<div class="gt">CHATS</div>' : '') + rest.map(([c, i]) => msgRow(c, i)).join('') + part('BLOCKED', shut) : '<div class="iask">' + ic('chat-text') + '<h1>No messages yet</h1><button class="b p" onclick="inviteSheet()">Connect with a user</button><button class="b" onclick="numberSheet()">I have a number</button></div>');
}
const tickOf = (m) => (m.got ? ic('check-circle').replace('<svg ', '<svg role="img" aria-label="Delivered" ') : m.n >= 0 ? ic('check').replace('<svg ', '<svg role="img" aria-label="Sent" ') : ic('clock').replace('<svg ', '<svg role="img" aria-label="Waiting" '));
/** somebody not connected yet: an empty chat to write the first message in, then that message, waiting for them */
function beforeHtml(cur) {
  const i = cur.via === 'invite' ? MSG.talks.invites.find((x) => x.id === cur.id) : null, m = i, card = m ? m.card : cur.card;
  const head = '<div class="msg-head"><button class="cicon sm iback" aria-label="Back" onclick="msgBack()">' + ic('arrow-left') + '</button>' + avatar(cur.name) + '<b>' + esc(cur.name) + '</b></div>', doc = card ? '<div class="icard">' + ic('file-text') + '<b>' + esc(card.title) + '</b></div>' : '';
  if (!m) return head + '<div class="ithread" id="ithread">' + (doc ? '<div class="ib me has">' + doc + '</div>' : '') + '</div><div class="msg-foot"><textarea id="msgq" rows="1" aria-label="Message" placeholder="Message" onfocus="MSG.focus=true" oninput="MSG.draft=this.value;msgFit(this)" onkeydown="if(event.key===\'Enter\'&&!event.shiftKey&&!event.isComposing){event.preventDefault();msgSend()}">' + esc(MSG.draft) + '</textarea>' + sendBtn(cur) + '</div>' + sendSays(cur);
  return head + '<div class="ithread" id="ithread">' + (m.x || doc ? '<div class="ib me' + (doc && !m.x ? ' has' : '') + '">' + doc + (m.x ? '<span>' + esc(m.x) + '</span>' : '') + '</div>' : '')
    + '<p class="note iday">' + (i.over ? 'The invite ran out' : 'Waiting for ' + esc(cur.name)) + '</p>'
    + (i ? '<div class="iwait">' + (i.over || i.found ? '' : '<button class="b" onclick="inviteAgain(MSG.open.id)">Invite again</button>') + '<button class="b g" onclick="inviteEnd(MSG.open.id)">Cancel</button></div>' : '') + '</div>';
}
function threadHtml(cur) {
  if (cur.via === 'new' || cur.via === 'invite') return beforeHtml(cur); if (cur.via === 'mail') return mailThreadHtml(cur);
  if (cur.via === 'ask') return '<div class="msg-head"><button class="cicon sm iback" aria-label="Back" onclick="msgBack()">' + ic('arrow-left') + '</button>' + avatar(cur.name) + '<b>' + esc(cur.name) + '</b></div><div class="ithread" id="ithread"><p class="note iday">Wants to connect</p>' + (cur.x ? '<div class="ib them"><span>' + esc(cur.x) + '</span></div>' : '') + '<div class="iwait"><button class="b p" onclick="findYes(MSG.open.id)">Accept</button><button class="b g" onclick="findNo(MSG.open.id)">Ignore</button></div></div>';
  const p = cur.via === 'pair' ? pairOf(cur.id) : null; let day = '';
  const rows = p ? p.messages : cur.via === 'matrix' ? (cur.invite ? [] : MSG.mx.messages(cur.id).filter((m) => !(talkIn() || ENGINE).outOfView().all.has(m.id)))  : cur.via === 'mesh' ? meshRows().get(cur.id) || [] : radioRows().get(cur.id) || [], foot = !(cur.invite || (p && p.blocked));
  return '<div class="msg-head"><button class="cicon sm iback" aria-label="Back" onclick="msgBack()">' + ic('arrow-left') + '</button>' + avatar(cur.name) + '<b>' + esc(cur.name) + viaMark(cur) + '</b>' + (p && p.found && !p.checked && !p.blocked ? '<button class="link" onclick="checkPerson(\'' + p.id + '\')">Not checked</button>' : '') + (p ? '<button class="cicon sm u-push" aria-label="More" onclick="personOpts(\'' + p.id + '\')">' + ic('dots') + '</button>' : '') + (cur.via === 'mesh' && cur.id[0] === 'n' ? '<button class="cicon sm u-push" aria-label="Whose radio is this?" title="Whose radio is this?" onclick="msgTry(()=>meshWho(MSG.open.id))">' + ic('dots') + '</button>' : '') + '</div>'
    + (cur.invite ? '<div class="msg-form"><button class="b p" onclick="msgTry(()=>MSG.mx.join(MSG.open.id))">Accept</button><button class="b" onclick="msgTry(async()=>{await MSG.mx.leave(MSG.open.id);MSG.open=null})">Decline</button></div>' : '')
    + '<div class="ithread" id="ithread">' + (cur.via === 'matrix' && !cur.invite ? '<button class="b g" onclick="msgTry(()=>MSG.mx.older(MSG.open.id))">Earlier</button>' : '') + (p && !rows.length ? '<p class="note iday">Connected. Only the two of you can read this.</p>' : '')
    + rows.map((m) => { const d = new Date(m.at).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }), head = d !== day ? '<div class="iday">' + esc(d) + '</div>' : ''; day = d;
      return head + '<div class="ib ' + (m.mine ? 'me' : 'them') + (m.card && !m.x ? ' has' : '') + '"' + (msgKey(cur, m) ? ' data-menu="msg" data-key="' + esc(msgKey(cur, m)) + '"' : '') + '>' + (!m.mine && (cur.via === 'matrix' || (cur.via === 'mesh' && m.name)) ? '<small>' + esc(m.name) + '</small>' : '') + (p ? cardHtml(p, m) : '') + (m.x && !(m.card && m.card.k === 'thing' && m.x === m.card.t) ? '<span>' + esc(m.x) + '</span>' : '') + '<em' + (msgKey(cur, m) ? ' role="button" tabindex="0" aria-label="More" data-key="' + esc(msgKey(cur, m)) + '" onclick="msgMore(this.dataset.key)"' : '') + '>' + esc(new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) + (p && m.mine ? tickOf(m) : '') + (m.state ? ' ' + esc(m.state) : '') + '</em></div>'; }).join('')
    + (p && p.blocked ? '<p class="note iday">Blocked</p>' : '') + (cur.via === 'mesh' ? meshNote(cur) : '') + '</div>'
    + (foot ? '<div class="msg-foot">' + (p && canSend() ? '<button class="cicon" aria-label="Send a file, photo or note" title="Send a file, photo or note" onclick="sendPick(\'' + p.id + '\')">' + ic('plus') + '</button>' : '') + '<textarea id="msgq" rows="1" aria-label="Message" placeholder="Message" onfocus="MSG.focus=true" onblur="setTimeout(()=>{if(this.isConnected)MSG.focus=false})" oninput="MSG.draft=this.value;msgFit(this)" onkeydown="if(event.key===\'Enter\'&&!event.shiftKey&&!event.isComposing){event.preventDefault();msgSend()}">' + esc(MSG.draft) + '</textarea>' + sendBtn(cur) + '</div>' + sendSays(cur) : '');
}
/** a thread fills what is left between what stands above it and a phone's tabs, and gets smaller with the keyboard */
function msgRoom() {
  const el = document.querySelector('.inbox.open .ipane'); if (!el) return; const tabs = document.getElementById('tabbar') || document.querySelector('.tabbar'), t = tabs && tabs.getBoundingClientRect(), v = window.visualViewport, h = v ? v.height : innerHeight;
  const below = t && t.height && t.top < h ? h - t.top : 12; el.style.height = Math.max(240, h - el.getBoundingClientRect().top - window.scrollY - below - 4) + 'px'; const l = document.getElementById('ithread'); if (l && MSG.focus) l.scrollTop = l.scrollHeight;
}
(window.visualViewport || window).addEventListener('resize', msgRoom);
const msgFit = (el) => { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 140) + 'px'; };
function vMessages() {
  const shut = privGate(); if (shut) return shut;
  mxResume(); if (talkIn() && !MSG.pairs && !UNSAVED) pairsNow().then(() => { talksNow(); msgDraw(); }).catch(() => {});
  talksNow(); if (MSG.ask) return vAsk(MSG.ask);
  const list = MSG.shown = msgList();
  // the chat that was waiting for them becomes their chat once they answer
  if (MSG.open && MSG.open.via === 'invite') { const i = MSG.talks.invites.find((x) => x.id === MSG.open.id); if (i) { MSG.open.name = i.name; MSG.open.ct = i.ct || ''; } else { const c = talkWith(list.filter((x) => x.via === 'pair'), MSG.open.name, MSG.open.ct); MSG.open = c ? { via: 'pair', id: c.id } : null; } }
  const o = MSG.open, cur = o && (o.via === 'new' ? { via: 'new', id: o.id, name: o.name, card: o.card } : list.find((c) => c.via === o.via && c.id === o.id));
  if (cur) { if (cur.via !== 'new') markSeen({ ...cur, at: cur.inAt || cur.at }); const was = document.getElementById('ithread'), stay = was && MSG.was === cur.id && was.scrollHeight - was.scrollTop - was.clientHeight > 80 ? was.scrollTop : -1, at = document.activeElement && document.activeElement.id === 'msgq' ? document.activeElement.selectionStart : null; MSG.was = cur.id;
    setTimeout(() => { const t = document.getElementById('ithread'), q = document.getElementById('msgq'); if (t) t.scrollTop = stay >= 0 ? stay : t.scrollHeight; if (q) { msgFit(q); if (MSG.focus && !document.getElementById('modal').classList.contains('on')) { q.focus({ preventScroll: true }); const n = at === null ? q.value.length : at; q.setSelectionRange(n, n); } } }); }
  if (cur) requestAnimationFrame(msgRoom);
  return '<div class="inbox' + (cur ? ' open' : '') + '"><div class="ilist">' + inboxHtml(list) + '</div><div class="ipane">' + (cur ? threadHtml(cur) : list.length ? '<div class="iask">' + ic('chat-text') + '</div>' : '') + '</div></div>';
}
