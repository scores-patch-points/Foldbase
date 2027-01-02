// maker-ui.js: the App builder (maker.mjs, APP-BUILDER.md). A person makes an app from a template or from HTML of their own, puts it out with one press, and reads here what visitors let them read.
// What visitors entered is in the log only as they sealed it. What is read on this screen is in memory, and goes when they take it back.
(function () {
  let M = null, R = null, A = null, loading = null, MK = null;   // MK: the editor that is open
  const load = () => loading || (loading = Promise.all([import('./maker.mjs'), import('./relational.mjs'), import('./apprun.mjs')]).then(([m, r, a]) => { M = m; R = r; A = a; render(); }));
  const call = (fn, ...args) => esc(fn + '(' + args.map((a) => "'" + String(a).replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'").join(',') + ')');
  const button = (label, onclick, cls = 'b', more = '') => '<button type="button" class="' + cls + '" onclick="' + onclick + '"' + more + '>' + label + '</button>';
  const here = () => /^build(:|$)/.test(U.sel), openId = () => (here() ? U.sel.split(':')[1] || '' : '');   // regex-ok: our own route
  const readOnly = () => ENGINE.mirror || !ENGINE.owner().here;
  const notHere = () => { if (ENGINE.owner().here) return false; snack('This is done from the device that made this Foldbase, or one marked there as yours.'); return true; };
  const state = () => M.foldApps(LOG, ENGINE.owner()), db = () => R.materialize(LOG);
  const bytes = (n) => { const u = new Uint8Array(n); crypto.getRandomValues(u); return [...u].map((b) => b.toString(16).padStart(2, '0')).join(''); };

  /* ---- keys: sealed in the log, opened here, in memory ---- */
  const opened = new Map();
  async function open(seal) { if (!seal) return null; const k = JSON.stringify(seal); if (!opened.has(k)) { const text = await ENGINE.openForMe(seal).catch(() => null); if (!text) return null; opened.set(k, JSON.parse(text)); } return opened.get(k); }
  const bodyOf = (a, more = {}) => ({ id: a.id, name: a.name, ...(a.spec ? { spec: a.spec } : { html: a.html }), show: a.show || null, ...(a.about ? { about: a.about } : {}), keys: a.keys, ...more });
  const content = (app) => ({ name: app.name || 'App', html: M.htmlOf(app), shown: M.shownRows(db(), app.show) });
  const linkOf = async (app) => { const keys = await open(app.keys); if (!keys) throw new Error('This app was made on another device of yours.'); return M.appUrl(keys, linkBase() || keys.relay + '/'); };

  /* ---- what visitors let us read: in memory only ---- */
  const people = new Map();   // app -> Map(seat -> { who, node, records, locked })
  const of = (app) => { if (!people.has(app)) people.set(app, new Map()); return people.get(app); };
  /** one visitor looked at: what they have there now is kept as they sealed it, and opened with the key they give now */
  async function look(app, keys, who) {
    const key = app.id + ':' + who.id, kept = state().seats.get(app.id)?.get(key), known = kept && await open(kept.who); if (kept && !known) return;
    const seat = known || who, got = await M.visit(keys, seat);
    if (!got) { if (known) of(app.id).set(who.id, { who: known, locked: true }); return; }
    const full = { id: who.id, secret: seat.secret, node: got.node };
    if (got.sealed && (!kept || kept.sealed !== got.sealed)) await appendQ('pdata=', { id: key, app: app.id, who: kept ? kept.who : await ENGINE.sealForOwners(JSON.stringify(full)), sealed: got.sealed, at: Date.now() });
    const had = of(app.id).get(who.id);
    const now = got.records ? got : (!got.sealed && kept ? await M.openKept(keys, full, got.grant, kept.sealed) : null) || (had && !had.locked ? had : { records: [], has: new Set() });   // being changed just now: what was there stays on the screen until the next look
    const sent = []; for (const n of M.waiting(state().said.get(key)?.notes, now.has)) sent.push({ at: n.at, v: await M.openNote(got.grant, full, n) });
    of(app.id).set(who.id, { who: full, records: now.records, has: now.has, grant: got.grant, sent });   // in memory: the grant is theirs to take back
  }
  const out = new Map();   // app -> what this device last saw there or put there
  /** what the link opens is what was put out, with the rows as they are now; one that was turned off is off */
  async function even(app, keys) {
    if (!app.live) { if (out.get(app.id) !== 'off') { await M.turnOff(keys); out.set(app.id, 'off'); } return; }
    const want = content(app.live), sum = JSON.stringify(want); if (out.get(app.id) === sum && Date.now() - (even.at.get(app.id) || 0) < 600000) return;
    const now = await M.openApp(new URL(await M.appUrl(keys, 'https://x.invalid/')).hash).catch((e) => { if (e.code === 'off' || e.code === 'forged') return null; throw e; });
    if (!now || JSON.stringify({ name: now.name, html: now.html, shown: now.shown }) !== sum) await M.publish(keys, want, { fetcher: ENGINE.pooledFetch });
    out.set(app.id, sum); even.at.set(app.id, Date.now());
  }
  even.at = new Map();

  let looking = false, failed = 0, swept = 0, last = 0, engine = null;
  const SOON = 4000, SWEEP = 60000, AWAY = 30000;   // typed gaps: hand-set
  async function round(all) {
    for (const app of [...state().apps.values()]) {
      const keys = await open(app.keys); if (!keys) continue;
      await even(app, keys);
      for (const n of await M.atDoor(keys)) { if (n.id) await look(app, keys, { id: n.id, secret: n.secret }); await M.takeNote(keys, n.note); }   // the note goes once what it told of is kept
      if (all || (openId() === app.id && !people.has(app.id))) for (const s of (state().seats.get(app.id) || new Map()).values()) { const who = await open(s.who); if (who) await look(app, keys, who); }   // somebody who took it back while nobody was looking is seen here
    }
  }
  const typing = () => { const e = document.activeElement; return !!(e && e.closest && e.closest('#makerui form') && e.value); };
  window.makerTick = () => {
    if (!ENGINE) return; if (engine !== ENGINE) { engine = ENGINE; for (const m of [opened, people, out, even.at]) m.clear(); swept = 0; }
    if (ENGINE.mirror || looking || Date.now() - failed < AWAY || !LOG.some((e) => e.op === 'madeapp=') || !ENGINE.owner().here) return;
    const now = Date.now(); if (now - last < (here() ? SOON : AWAY)) return;
    looking = true; last = now; const all = now - swept > SWEEP, E = ENGINE, before = draws();
    load().then(() => round(all)).then(() => { if (all) swept = now; }).catch((e) => { failed = Date.now(); console.warn('apps:', (e && e.message) || e); }).finally(() => { looking = false; if (E === ENGINE && here() && draws() !== before && !typing()) render(); });
  };
  const draws = () => (M ? JSON.stringify([...of(openId() || '-')].map(([k, v]) => [k, v.locked, v.records])) : '');
  setInterval(() => { if (!document.hidden) window.makerTick(); }, SOON);

  /* ---- actions ---- */
  window.openBuilder = () => goSection('build');
  const START = '<!doctype html>\n<title>My app</title>\n<style>body { font: 17px/1.5 system-ui; margin: 2rem auto; max-width: 32rem; padding: 0 1rem }</style>\n\n<h1>My app</h1>\n<form name="Answers">\n  <label>Name <input name="Name" required></label>\n  <button>Send</button>\n</form>\n';
  window.makerNew = async (id) => {
    if (notHere()) return; await load(); const t = M.TEMPLATES.find((x) => x.id === id);
    edit({ id: bytes(6), name: t ? t.spec.title : 'My app', spec: t ? structuredClone(t.spec) : null, html: t ? '' : START, show: null, about: t && t.about ? structuredClone(t.about) : null, keys: null, live: null }, true);
  };
  window.makerEdit = async (id) => { if (notHere()) return; await load(); const a = state().apps.get(id); if (a) edit(structuredClone(a)); };
  async function keep(app, live) {
    if (!await keepNow()) throw new Error('Not kept yet.');   // a Foldbase not kept yet is kept first: keys sealed in the one about to be put away would open nowhere
    if (!app.keys) { const relay = await relayForLinks(); if (!relay) throw new Error('This copy has no server for apps yet.'); app.keys = await ENGINE.sealForOwners(JSON.stringify(await M.newKeys(relay))); }
    await appendQ('madeapp=', bodyOf(app, live ? { live: true } : {}));
  }
  async function putOut(app) { await keep(app, true); D = fold(); const keys = await open(app.keys), want = content(app); await M.publish(keys, want, { fetcher: ENGINE.pooledFetch }); out.set(app.id, JSON.stringify(want)); even.at.set(app.id, Date.now()); }
  window.makerLink = async (id) => {
    const app = state().apps.get(id); if (!app) return; const made = linkOf(app); let copied = false;
    try { const text = made.then((u) => new Blob([u], { type: 'text/plain' })); text.catch(() => {}); await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]); copied = true; } catch { /* below */ }
    try { const url = await made; if (!copied) try { await navigator.clipboard.writeText(url); copied = true; } catch { /* the share sheet */ } if (copied) snack('Link copied'); else snack('Link ready', 'Share', () => sendShare(app.name, url)); } catch (e) { snack(e.message); }
  };
  window.makerOpen = async (id) => { const app = state().apps.get(id), w = window.open('about:blank', '_blank'); try { const url = await linkOf(app); if (w) { w.opener = null; w.location.replace(url); } else location.href = url; } catch (e) { if (w) w.close(); snack(e.message); } };
  window.makerPut = async (id) => { if (notHere()) return; const app = state().apps.get(id); if (!app) return; try { await putOut(app); render(); snack('Published', 'Copy link', () => makerLink(id)); } catch (e) { render(); snack(e.code && e.code !== 'full' ? 'Not out yet: the server did not answer.' : e.message); } };
  /** anybody in the space may turn an app off; the server is told by a device that holds its keys */
  window.makerOff = async (id) => {
    if (ENGINE.mirror) return; const app = state().apps.get(id), was = app && app.live; if (!was) return; out.delete(id); await act('madeapp=', { id, off: true });
    snack('Turned off', 'Undo', async () => { try { await putOut({ ...was, keys: app.keys }); render(); } catch (e) { snack(e.message); } });
    const keys = await open(app.keys); if (keys) M.turnOff(keys).then(() => out.set(id, 'off')).catch(() => snack('Off as soon as the server answers.'));
  };
  window.makerGone = async (id) => {
    if (notHere()) return; const app = state().apps.get(id); if (!app) return; const keys = await open(app.keys);
    try { if (keys) await M.turnOff(keys); } catch { return snack('Not deleted: the server did not answer.'); }
    out.delete(id); await appendQ('madeapp=', { id, gone: true }); D = fold(); goSection('build');
    snack('Deleted', 'Undo', async () => { try { await appendQ('madeapp=', bodyOf(app)); if (app.live) await putOut({ ...app.live, keys: app.keys }); D = fold(); render(); } catch (e) { snack(e.message); } });
  };
  /** into the person's own record: theirs from then on. -> true once it is on its way */
  async function tell(id, seat, values, t) {
    const s = state(), app = s.apps.get(id), p = of(id).get(seat); if (!app || !p || !p.grant) { snack('They have taken it back.'); return false; }
    try { const keys = await open(app.keys), note = await M.write(keys, p.who, p.grant, values, t), notes = [...M.waiting(s.said.get(id + ':' + seat)?.notes, p.has), note]; await M.say(keys, p.who, notes, { fetcher: ENGINE.pooledFetch }); await appendQ('madesay=', { id: id + ':' + seat, notes, at: Date.now() }); p.sent = [...(p.sent || []), { at: note.at, v: values }]; return true; } catch { snack('Not sent: the server did not answer.'); return false; }
  }
  window.makerSay = async (id, seat, form) => {
    if (notHere()) return; const input = form.querySelector('input'), text = input.value.trim().slice(0, 4000); if (!text || !await tell(id, seat, { Reply: text }, 'Reply')) return;
    input.value = ''; input.blur(); D = fold(); render(); snack('Sent');
  };
  /** a form of the maker's, filled in about one person */
  window.makerAbout = (id, seat) => {
    if (notHere()) return; const app = state().apps.get(id), about = app && M.aboutOf(app); if (!about || !of(id).get(seat)?.grant) return; let busy = false;
    const ask = (f) => {
      const n = f.n, more = { name: n, required: !!f.must && f.t !== 'many' && f.t !== 'yes' };
      if (f.t === 'many') return el('fieldset', { class: 'mk-q' }, el('legend', {}, n), ...(f.of || []).map((o) => el('label', { class: 'mk-tick' }, el('input', { type: 'checkbox', name: n, value: o }), o)));
      if (f.t === 'yes') return el('label', { class: 'mk-tick' }, el('input', { type: 'checkbox', name: n, value: 'Yes' }), n);
      return el('label', { class: 'mk-f' }, el('span', {}, n), f.t === 'choice' ? el('select', { class: 'txt', ...more }, el('option', { value: '' }), ...(f.of || []).map((o) => el('option', { value: o }, o))) : f.t === 'long' ? el('textarea', { class: 'txt', rows: '3', ...more }) : el('input', { class: 'txt', type: { number: 'number', email: 'email', tel: 'tel', date: 'date', time: 'time' }[f.t] || 'text', ...(f.t === 'number' ? { step: 'any' } : {}), ...more }));
    };
    const form = el('form', { class: 'mk-about', onsubmit: async (e) => {
      e.preventDefault(); if (busy) return; const data = new FormData(form), v = {}; for (const f of about.fields) { const x = f.t === 'many' ? data.getAll(f.n) : String(data.get(f.n) || '').trim(); if (x.length) v[f.n] = x; } if (!Object.keys(v).length) return;
      busy = true; const sent = await tell(id, seat, v, about.name); busy = false; if (!sent) return; closeM(); D = fold(); render(); snack('Sent. It is theirs now');
    } }, el('p', { class: 'note' }, 'This becomes theirs. Only they can delete it.'), ...about.fields.map(ask), el('div', { class: 'mk-acts' }, el('button', { class: 'b p' }, 'Send'), el('button', { type: 'button', class: 'b', onclick: () => closeM() }, 'Cancel')));
    bottomSheet(about.name, ''); document.getElementById('sheet').append(form); form.querySelector('input,select,textarea').focus();
  };
  window.makerFile = (id, seat, rec, key, i) => {
    const r = of(id).get(seat)?.records?.find((x) => x.id === rec), f = r && [].concat(r.v[key])[Number(i)]; if (!f || !f.data) return;
    const comma = f.data.indexOf(','), head = f.data.slice(0, comma); let body; try { body = head.endsWith(';base64') ? Uint8Array.from(atob(f.data.slice(comma + 1)), (c) => c.charCodeAt(0)) : decodeURIComponent(f.data.slice(comma + 1)); } catch { return snack('This file is damaged.'); }
    const u = URL.createObjectURL(new Blob([body], { type: 'application/octet-stream' })), a = document.createElement('a'); a.href = u; a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);   // saved, never opened: it is a stranger's
  };
  /** the apps anybody with a link can open: for Who can see what. null: not known yet */
  window.makerAppsOut = () => { if (!LOG.some((e) => e.op === 'madeapp=')) return []; if (!M) { load(); return null; } return [...state().apps.values()].filter((a) => a.live).map((a) => ({ name: a.live.name })); };

  /* ---- pages ---- */
  const head = (title, back) => '<div class="tbar">' + (back ? button(ic('arrow-left'), back, 'tool tback', ' aria-label="Back" title="Back"') : '') + '<h1>' + esc(title) + '</h1></div>';
  const isOut = (a) => (!a.live ? 'Draft' : JSON.stringify(bodyOf(a.live)) === JSON.stringify(bodyOf(a)) ? 'Published' : 'Published \u00b7 changes not out');
  function listPage(s) {
    let h = head('App builder');
    for (const a of s.apps.values()) { const n = (s.seats.get(a.id) || new Map()).size; h += '<div class="mk-row">' + button(esc(a.name || 'App'), call('goSection', 'build:' + a.id), 'b g mk-name') + '<span class="chip">' + esc(isOut(a)) + '</span>' + (n ? '<span class="note">' + n + (n === 1 ? ' person' : ' people') + '</span>' : '') + '</div>'; }
    if (!readOnly()) h += '<h2 class="mk-h">New</h2><div class="mk-new">' + M.TEMPLATES.map((t) => button(ic(t.icon) + '<span>' + esc(t.name) + '</span>', call('makerNew', t.id))).join('') + button(ic('code') + '<span>Your own HTML</span>', call('makerNew', 'html')) + '</div>';
    return h;
  }
  const valueHtml = (app, seat, r, k, v) => [].concat(v).map((x, i) => (x && x.data ? button(ic('download-simple') + ' ' + esc(x.name), call('makerFile', app, seat, r.id, k, i), 'b g') : esc(x))).join(', ');
  const title = (p, i) => { for (const r of p.records || []) for (const v of Object.values(r.v)) if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 60); return 'Person ' + (i + 1); };
  function appPage(s, a) {
    let h = head(a.name || 'App', call('openBuilder')); const on = !!a.live, same = isOut(a) === 'Published', ro = readOnly();
    h += '<div class="mk-row"><span class="chip">' + esc(isOut(a)) + '</span></div><div class="mk-acts">' + (ro ? '' : (same ? '' : button(on ? 'Update' : 'Publish', call('makerPut', a.id), 'b p'))) + (on ? button('Copy link', call('makerLink', a.id), same ? 'b p' : 'b') + button('Open', call('makerOpen', a.id)) : '') + (ro ? '' : button('Edit', call('makerEdit', a.id)))
      + (on && !ENGINE.mirror ? button('Turn off', call('makerOff', a.id)) : '') + (ro ? '' : button('Delete', call('makerGone', a.id))) + '</div>';
    const seats = s.seats.get(a.id) || new Map(), P = people.get(a.id), about = M.aboutOf(a);
    h += '<h2 class="mk-h">Answers</h2>'; if (ro) return h + (seats.size ? '<p class="note">' + seats.size + (seats.size === 1 ? ' person' : ' people') + '. Read on the device that made this app.</p>' : '<p class="note">None yet</p>');
    if (!seats.size) return h + '<p class="note">None yet</p>'; if (!P) { window.makerTick(); return h + '<p class="note" role="status">Opening\u2026</p>'; }
    const list = [...P].map(([id, p], i) => ({ id, i, ...p })).filter((p) => p.locked || p.records.length), newest = (p) => (p.locked ? 0 : p.records.at(-1).at);
    for (const p of list.sort((x, y) => newest(y) - newest(x))) {
      if (p.locked) { h += '<section class="mk-person"><h3>Person ' + (p.i + 1) + '</h3><p class="note">' + ic('lock-simple') + ' Taken back</p></section>'; continue; }
      h += '<section class="mk-person"><h3>' + esc(title(p, p.i)) + '</h3>' + [...p.records].reverse().map((r) => '<div class="card mk-card"><div class="note">' + (r.ours ? 'You wrote \u00b7 ' : '') + esc(new Date(r.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })) + '</div><dl>' + Object.entries(r.v).filter(([, v]) => v !== '').map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + valueHtml(a.id, p.id, r, k, v) + '</dd>').join('') + '</dl></div>').join('')
        + (p.sent || []).map((m) => '<div class="mk-said">' + (m.v ? Object.values(m.v).map((x) => esc([].concat(x).join(', '))).join(' \u00b7 ') : 'Sent') + '<small class="note"> Not opened yet</small></div>').join('') + (about ? '<div>' + button(ic('plus') + ' ' + esc(about.name), call('makerAbout', a.id, p.id)) + '</div>' : '') + '<form class="mk-send" onsubmit="event.preventDefault();' + call('makerSay', a.id, p.id).replace(/\)$/, ',this)') + '"><input class="txt" aria-label="Reply" placeholder="Reply"><button class="b">Send</button></form></section>';   // regex-ok: the call built above
    }
    return h + (list.length ? '' : '<p class="note">None now</p>');
  }
  window.vBuilder = () => { if (!M) { load(); return '<div id="makerui"></div>'; } const s = state(), a = s.apps.get(openId()); return '<div id="makerui">' + (a ? appPage(s, a) : listPage(s)) + '</div>'; };

  /* ---- the editor: over the page, so that a redraw of the page does not touch it ---- */
  const el = (tag, attrs = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v; else if (k === 'html') n.innerHTML = v; else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v); n.append(...kids.filter((x) => x != null && x !== false)); return n; };
  function edit(app, fresh = false) {
    if (MK) return; closeM(); const first = JSON.stringify(bodyOf(app)), stopped = new Set(); let stop = null, timer = 0, mem = [], tell = () => {}, busy = false;
    const label = (text, input) => el('label', { class: 'mk-f' }, el('span', {}, text), input);
    const text = (name, value, set, more = {}) => label(name, el('input', { class: 'txt', value: value || '', oninput: (e) => { set(e.target.value); soon(); }, ...more }));
    const form = el('div', { class: 'mk-form' }), view = el('div', { class: 'mk-view' }), note = el('div', { class: 'note mk-no', role: 'status' });
    /* the preview is the app itself, over a memory that goes when this closes */
    const api = {
      async save(t, v) { const id = bytes(4); mem.push({ id, table: t, at: Date.now(), values: v }); tell(); return id; }, async change(id, v) { const r = mem.find((x) => x.id === id); if (!r) throw new Error('That is not here.'); r.values = v; tell(); return id; }, async remove(id) { mem = mem.filter((x) => x.id !== id); tell(); },
      async mine(t) { return mem.filter((x) => t == null || x.table === t); }, async shown() { return M.shownRows(db(), app.show); }, async replies() { return []; },
    };
    const draw = () => {
      if (stop) stop(); stopped.clear(); note.textContent = ''; const f = el('iframe', { title: 'Preview' }); view.replaceChildren(f);
      stop = A.run(f, new Map([['index.html', new TextEncoder().encode(M.htmlOf(app)).buffer]]), { api, news: (fn) => { tell = fn; }, get: async () => { throw new Error('no'); }, broke: (why) => { note.textContent = why; }, flow: (x) => { if (!x.ok && x.host !== 'this device') { stopped.add(x.host); note.textContent = 'Not let out: ' + [...stopped].join(', '); } } });
    };
    const soon = () => { clearTimeout(timer); timer = setTimeout(draw, 500); };
    const again = () => { fields(); draw(); };
    function fieldRow(f, i, list, types = M.TYPES) {
      const of = f.t === 'choice' || f.t === 'many';
      return el('fieldset', { class: 'mk-q', 'aria-label': 'Question ' + (i + 1) },
        el('div', { class: 'mk-row' }, el('input', { class: 'txt mk-name', 'aria-label': 'Question', value: f.n, oninput: (e) => { f.n = e.target.value; soon(); } }),
          el('select', { class: 'txt', 'aria-label': 'Kind', onchange: (e) => { f.t = e.target.value; if (/^(choice|many)$/.test(f.t) && !f.of) f.of = ['One', 'Two']; again(); } }, ...types.map(([k, n]) => el('option', { value: k, selected: f.t === k }, n)))),   // regex-ok: our own kinds
        of && el('textarea', { class: 'txt', rows: '3', 'aria-label': 'Choices, one on each line', oninput: (e) => { f.of = e.target.value.split('\n').map((x) => x.trim()).filter(Boolean); soon(); } }, (f.of || []).join('\n')),
        el('div', { class: 'mk-row' }, !/^(yes|many)$/.test(f.t) && el('label', { class: 'mk-tick' }, el('input', { type: 'checkbox', checked: !!f.must, onchange: (e) => { f.must = e.target.checked; soon(); } }), 'Required'), el('span', { class: 'mk-gap' }),   // regex-ok: our own kinds
          i > 0 && el('button', { type: 'button', class: 'tool', 'aria-label': 'Move up', title: 'Move up', html: '\u2191', onclick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; again(); } }),
          el('button', { type: 'button', class: 'tool', 'aria-label': 'Remove', title: 'Remove', html: ic('trash'), onclick: () => { list.splice(i, 1); again(); snack('Removed', 'Undo', () => { list.splice(i, 0, f); again(); }); } })));
    }
    /** questions the maker answers about a person */
    function aboutThem() {
      const a = app.about; if (!a) return el('button', { type: 'button', class: 'b', onclick: () => { app.about = { name: 'Note', fields: [{ n: 'Note', t: 'long' }] }; again(); } }, 'A form you fill in about them');
      return el('div', { class: 'mk-show' }, text('You fill in about them', a.name, (v) => { a.name = v; }), el('div', { class: 'note' }, 'What you write becomes theirs. Only they can delete it.'), ...a.fields.map((f, i) => fieldRow(f, i, a.fields, M.ABOUT_TYPES)),
        el('div', { class: 'mk-acts' }, el('button', { type: 'button', class: 'b', onclick: () => { a.fields.push({ n: 'Question', t: 'text' }); again(); } }, 'Add a question'), el('button', { type: 'button', class: 'b', onclick: () => { app.about = null; again(); snack('Removed', 'Undo', () => { if (!MK) return; app.about = a; again(); }); } }, 'Remove')));
    }
    function tables() {
      const all = db().tables.filter((t) => t.columns.length), t = app.show && all.find((x) => x.id === app.show.tb); if (!all.length) return null;
      return el('div', { class: 'mk-show' }, label('Show a table', el('select', { class: 'txt', onchange: (e) => { const x = all.find((y) => y.id === e.target.value); app.show = x ? { tb: x.id, fields: [] } : null; again(); } }, el('option', { value: '' }, 'None'), ...all.map((x) => el('option', { value: x.id, selected: t === x }, x.name)))),
        t && el('div', { class: 'note' }, 'Everyone with the link sees what you tick.'), t && el('div', {}, ...t.columns.map((c) => el('label', { class: 'mk-tick' }, el('input', { type: 'checkbox', checked: app.show.fields.includes(c.id), onchange: (e) => { app.show.fields = app.show.fields.filter((x) => x !== c.id).concat(e.target.checked ? [c.id] : []); tell(); } }), c.name))));
    }
    function fields() {
      const s = app.spec, own = () => { const was = s; app.html = M.pageFor(s); app.spec = null; again(); snack('Now it is HTML', 'Undo', () => { if (!MK) return; app.spec = was; app.html = ''; again(); }); };
      const pick = el('input', { type: 'file', accept: '.html,.htm,text/html', hidden: true, onchange: async (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > M.MOST_HTML) return snack('This page is too large.'); const was = app.html; app.html = await f.text(); again(); snack('Opened', 'Undo', () => { app.html = was; again(); }); } });
      form.replaceChildren(...(s ? [
        text('Title', s.title, (v) => { s.title = v; app.name = v; }), text('Line under it', s.line, (v) => { s.line = v; }), ...s.fields.map((f, i) => fieldRow(f, i, s.fields)),
        el('button', { type: 'button', class: 'b', onclick: () => { s.fields.push({ n: 'Question', t: 'text' }); again(); const all = form.querySelectorAll('.mk-q .mk-name'); all[all.length - 1].select(); } }, 'Add a question'),
        text('Button', s.send, (v) => { s.send = v; }), label('Colour', el('input', { type: 'color', class: 'mk-color', value: s.color, oninput: (e) => { s.color = e.target.value; soon(); } })), aboutThem(), tables(), el('button', { type: 'button', class: 'b g', onclick: own }, 'Edit as HTML'),
      ] : [
        text('Name', app.name, (v) => { app.name = v; }), label('HTML', el('textarea', { class: 'txt mk-code', rows: '18', spellcheck: 'false', autocapitalize: 'off', value: app.html, oninput: (e) => { app.html = e.target.value; soon(); } })),
        pick, el('button', { type: 'button', class: 'b', onclick: () => pick.click() }, 'Open a file'),
        el('details', {}, el('summary', {}, 'What a page can do'), el('p', {}, 'Everything it uses goes in the page: nothing is fetched from elsewhere. A form is saved by itself, under its name. A script has:'),
          el('pre', {}, 'await foldbase.save(table, values)\nawait foldbase.change(id, values)\nawait foldbase.remove(id)\nawait foldbase.mine(table)\nawait foldbase.shown()\nawait foldbase.replies()\nfoldbase.onchange(draw)')), aboutThem(), tables(),
      ]).filter(Boolean));
    }
    const box = el('div', { id: 'mkbox', role: 'dialog', 'aria-label': 'App builder' }), me = MK = {};
    const shut = (pop) => { if (MK !== me) return; MK = null; clearTimeout(timer); if (stop) stop(); box.remove(); removeEventListener('keydown', esc_); if (!pop) overDrop(back); render(); };
    const draft = async () => { if (JSON.stringify(bodyOf(app)) !== first) { await keep(app, false); D = fold(); } };
    const done = async (pop) => { if (busy) return; busy = true; try { await draft(); shut(pop); if (app.keys && fresh) goSection('build:' + app.id); } catch (e) { busy = false; if (pop) overPush(back); snack(e.message); } };
    const back = () => done(true), esc_ = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(); } };
    const publish = el('button', { type: 'button', class: 'b p', onclick: async () => {
      if (busy) return; if (M.htmlOf(app).length > M.MOST_HTML) return snack('This page is too large.'); busy = true; publish.textContent = 'Publishing\u2026'; let said = null;
      try { await putOut(app); } catch (e) { said = e; if (!e.code) { busy = false; publish.textContent = app.live ? 'Update' : 'Publish'; return snack(e.message); } }
      shut(); goSection('build:' + app.id); if (said) snack(said.code === 'full' ? said.message : 'Not out yet: the server did not answer.'); else snack('Published', 'Copy link', () => makerLink(app.id));
    } }, app.live ? 'Update' : 'Publish');
    const side = (see) => el('button', { type: 'button', class: 'b', 'aria-pressed': String(see === false), onclick: () => { box.classList.toggle('see', see); for (const b of tabs.children) b.setAttribute('aria-pressed', String(b === tabs.children[see ? 1 : 0])); } }, see ? 'See' : 'Edit'), tabs = el('div', { class: 'mk-tabs' }); tabs.append(side(false), side(true));
    box.append(el('header', {}, el('button', { type: 'button', class: 'b', onclick: () => done() }, 'Close'), tabs, el('span', { class: 'mk-gap' }), publish), el('main', {}, form, el('div', { class: 'mk-see' }, view, note)));
    document.body.append(box); overPush(back); addEventListener('keydown', esc_); fields(); draw(); form.querySelector('input').focus();
  }
})();
