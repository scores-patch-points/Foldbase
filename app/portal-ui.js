// portal-ui.js: the business's side of portals. What a person is given is decided in portal.mjs; this shows it and writes the choices.
// A person is approved once ("Send records", beside the code both sides see); from then their page follows the tables while the app is open.
// What a person wrote is kept here sealed. Their key is read from their grant and held in memory only: take the grant away and nothing opens.
(function () {
  let P = null, R = null, L = null, loading = null, armed = '';
  const load = () => loading || (loading = Promise.all([import('./portal.mjs'), import('./relational.mjs'), import('./doc-link.mjs')]).then(([p, r, l]) => { P = p; R = r; L = l; render(); }));
  const call = (fn, ...args) => esc(fn + '(' + args.map((a) => "'" + String(a).replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'").join(',') + ')');
  const button = (label, onclick, cls = 'b') => '<button type="button" class="' + cls + '" onclick="' + onclick + '">' + label + '</button>';
  const spaced = (code) => code.slice(0, 3) + ' ' + code.slice(3);
  const here = () => /^(portals|seat)(:|$)/.test(U.sel);   // regex-ok: our own route
  // only the owner's devices invite, send and say whose a row is (portal.mjs foldPortals checks who signed, whatever this screen shows). Ending access is anybody's.
  const readOnly = () => ENGINE.mirror || !ENGINE.owner().here;
  const notHere = () => { if (ENGINE.owner().here) return false; snack('This is done from the device that made this Foldbase, or one marked there as yours.'); return true; };

  // in memory only, never in the log or this device's storage
  const grants = new Map();   // seat id -> their grant, or null when there is none; no entry until looked for
  const theirs = new Map();   // seat id -> what they wrote, opened

  const state = () => ({ ...P.foldPortals(LOG, ENGINE.owner()), db: R.materialize(LOG) });
  const peopleOf = (s, portal) => s.db.tables.find((t) => t.id === portal.people.table);
  const nameOf = (table, row) => String(row.v[table.columns[0]?.id] ?? '') || 'Unnamed';
  const viewOf = (s, seat) => { const portal = s.portals.get(seat.portal); return { from: portal.from || spaceLabel(), records: P.recordsFor(s.db, portal, seat.row, s.ties, s.since), messages: seat.replies || [] }; };

  /* ---- with the server ---- */
  /** their grant, and whatever they have written since we last kept it */
  async function look(seat) {
    const grant = await P.readGrant(seat.invite, { known: seat.node || null }), before = grants.has(seat.id) ? !!grants.get(seat.id) : null;
    grants.set(seat.id, grant);
    if (!grant) { theirs.delete(seat.id); if (before !== false && seat.node) render(); return null; }
    if (!seat.node) { await act('seat=', { ...seat, node: { sign: grant.sign, box: grant.box }, code: grant.code }); return grant; }
    const object = await P.readTheirs(seat.invite, grant), stored = state().theirs.get(seat.id);
    if (object && (!stored || stored.sealed !== P.b64(object))) await act('pdata=', { id: seat.id, sealed: P.b64(object), at: Date.now() });
    const sealed = object || (stored && P.unb64(stored.sealed)), value = sealed ? await P.openTheirs(grant, sealed) : null;
    if (before !== true || JSON.stringify(value) !== JSON.stringify(theirs.get(seat.id) ?? null)) { theirs.set(seat.id, value); render(); }
    return grant;
  }
  async function send(seat, view) {
    await P.publishView(seat.invite, seat.node, view, { fetcher: ENGINE.pooledFetch });
    await act('seat=', { ...seat, sum: JSON.stringify(view), sent: Date.now() });
  }

  /* ---- kept up to date ---- */
  let looking = false, last = 0, seenLog = -1, failed = 0;
  async function refresh() {
    for (const id of [...state().seats.keys()]) {
      try {
        let s = state(), seat = s.seats.get(id);
        if (!seat || seat.ended || !s.portals.has(seat.portal)) continue;
        if (!(await look(seat))) continue;
        s = state(); seat = s.seats.get(id);
        if (seat.sent) { const view = viewOf(s, seat); if (JSON.stringify(view) !== seat.sum) await send(seat, view); }
      } catch { failed = Date.now(); }
    }
  }
  window.portalTick = () => {
    if (!ENGINE || ENGINE.mirror || looking || Date.now() - failed < 30000) return;
    if (!here() && (LOG.length === seenLog || !LOG.some((e) => e.op === 'seat='))) return;
    if (!ENGINE.owner().here) return;
    if (here() && LOG.length === seenLog && Date.now() - last < 3000) return;
    looking = true; seenLog = LOG.length; last = Date.now();
    load().then(refresh).catch(() => {}).finally(() => { looking = false; });
  };
  setInterval(() => { if (here() && !document.hidden) window.portalTick(); }, 4000);

  /* ---- actions ---- */
  window.openPortals = () => goSection('portals');
  window.portalExample = async (kind) => {
    if (notHere()) return;
    await load();
    const entries = P.exampleEntries(kind);
    for (const [op, body] of entries) await appendQ(op, body);
    D = fold();
    goSection('portals:' + entries.find((e) => e[0] === 'portal=')[1].id);
  };
  async function invite(portal, row) {
    await load();
    const s = state(), id = P.seatId(portal, row);
    let seat = s.seats.get(id);
    const relay = seat && !seat.ended ? seat.invite.relay : relayForLinks();
    if (!relay) throw new Error('This copy has no server for portals yet.');
    if (!seat || seat.ended) {
      seat = { id, portal, row, invite: await P.newInvite({ relay, business: s.portals.get(portal)?.from || spaceLabel() }) };
      grants.delete(id); theirs.delete(id);
      await act('seat=', seat);
    }
    return P.inviteUrl(seat.invite, linkBase() || relay + '/');   // where the app is served: our relays serve no page
  }
  window.portalInvite = async (portal, row) => {
    if (notHere()) return;
    const made = invite(portal, row);
    let copied = false;
    try { const text = made.then((u) => new Blob([u], { type: 'text/plain' })); text.catch(() => {}); await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]); copied = true; } catch { /* tried again below */ }
    try {
      const url = await made;
      if (!copied) try { await navigator.clipboard.writeText(url); copied = true; } catch { /* offered through the share sheet */ }
      if (copied) snack('Invite copied'); else snack('Invite ready', 'Share', () => sendShare('Invitation', url));
    } catch (e) { snack(e.message); }
  };
  window.portalSend = async (id) => {
    if (notHere()) return;
    const seat = state().seats.get(id); if (!seat || !seat.node) return;
    try { if (!(await look(seat))) return snack('They have taken their key back.'); await send(state().seats.get(id), viewOf(state(), seat)); snack('Sent'); }
    catch { snack('Not sent: the server did not answer.'); }
  };
  window.portalShare = async (portal, row, tb, rid) => { if (notHere()) return; await act('tie=', { portal, tb, rid, person: row, on: true }); };
  // anybody may untie a row (portal.mjs foldPortals)
  window.portalUnshare = async (portal, row, tb, rid) => { if (!ENGINE.mirror) await act('tie=', { portal, tb, rid, person: row, on: false }); };
  /** the people whose portal is open to them: for Who can see what. null: not known yet */
  window.portalSeatsOut = () => {
    if (!LOG.some((e) => e.op === 'seat=')) return [];
    if (!P || !R) { load(); return null; }
    const s = state();
    return [...s.seats.values()].filter((x) => !x.ended && s.portals.has(x.portal)).map((x) => { const p = s.portals.get(x.portal), t = peopleOf(s, p), row = t?.rows.find((r) => r.id === x.row); return { name: row ? nameOf(t, row) : 'Someone', portal: p.name }; });
  };
  window.portalFrom = async (id, value) => { if (notHere()) return; const portal = state().portals.get(id), from = value.trim().slice(0, 80); if (portal && from && from !== portal.from) await act('portal=', { ...portal, from }); };
  window.portalReply = async (id, form) => {
    if (notHere()) return;
    const input = form.querySelector('input'), words = input.value.trim(), seat = state().seats.get(id); if (!seat?.sent || !words) return;
    input.value = '';
    try { await act('seat=', { ...seat, replies: [...(seat.replies || []), { text: words.slice(0, 4000), at: new Date().toISOString() }] }); const s = state(); await send(s.seats.get(id), viewOf(s, s.seats.get(id))); }
    catch { snack('Not sent yet: the server did not answer.'); }
  };
  window.portalEnd = async (id) => {
    if (armed !== id) { armed = id; render(); return; }
    armed = '';
    const seat = state().seats.get(id); if (!seat) return;
    try { await P.endView(seat.invite); } catch { return snack('Not ended: the server did not answer.'); }
    grants.delete(id); theirs.delete(id);
    await act('seat=', { ...seat, ended: true });
  };

  /* ---- pages ---- */
  const head = (title, back) => '<div class="tbar">' + (back ? '<button type="button" class="tool tback" aria-label="Back" title="Back" onclick="' + back + '">' + ic('arrow-left') + '</button>' : '') + '<h1>' + esc(title) + '</h1></div>';
  const statusOf = (seat) => !seat ? '' : seat.ended ? 'Ended' : !seat.node ? 'Invited' : grants.get(seat.id) === null ? 'Stopped sharing' : !seat.sent ? 'Joined · ' + spaced(seat.code || '') : 'Shared';
  const actionOf = (portal, row, seat) => readOnly() ? '' : !seat || seat.ended || !seat.node ? button(seat && !seat.ended ? 'Copy invite again' : 'Copy invite', call('portalInvite', portal, row))
    : !seat.sent && grants.get(seat.id) !== null ? button('Send records', call('portalSend', seat.id), 'b p') : '';

  function listPage(s) {
    let h = head('Portals');
    for (const p of s.portals.values()) {
      const t = peopleOf(s, p);
      h += '<div class="pt-row">' + button(esc(p.name), call('goSection', 'portals:' + p.id), 'b g pt-name') + '<span class="note">' + (t ? t.rows.length : 0) + '</span></div>';
    }
    if (!readOnly()) h += '<h2 class="pt-h">Examples</h2><div class="pt-acts">' + button('CRM', call('portalExample', 'crm')) + button('Patient portal', call('portalExample', 'patients')) + button('Customer service', call('portalExample', 'service')) + '</div>';
    return h;
  }
  function portalPage(s, portal) {
    const t = peopleOf(s, portal);
    let h = head(portal.name, call('openPortals'));
    h += '<label class="pt-row"><span>Shown to people as</span><input class="txt pt-from" value="' + esc(portal.from || spaceLabel()) + '"' + (readOnly() ? ' disabled' : '') + ' onchange="' + call('portalFrom', portal.id).replace(/\)$/, ',this.value)') + '"></label>';   // regex-ok: the call built above
    for (const row of t ? t.rows : []) {
      const seat = s.seats.get(P.seatId(portal.id, row.id)), said = seat && theirs.get(seat.id)?.messages?.at(-1);
      h += '<div class="pt-row">' + button(esc(nameOf(t, row)), call('goSection', 'seat:' + portal.id + ':' + row.id), 'b g pt-name') + '<span class="chip">' + esc(statusOf(seat)) + '</span>' + actionOf(portal.id, row.id, seat) +
        (said ? '<div class="note pt-said">' + esc(said.text) + '</div>' : '') + '</div>';
    }
    if (t) h += '<div class="pt-acts">' + button('Open table', call('goSection', t.id)) + '</div>';
    return h;
  }
  function personPage(s, portal, rowId) {
    const t = peopleOf(s, portal), row = t?.rows.find((r) => r.id === rowId);
    if (!row) return listPage(s);
    const seat = s.seats.get(P.seatId(portal.id, rowId)), records = P.recordsFor(s.db, portal, rowId, s.ties, s.since), untied = P.untiedFor(s.db, portal, rowId, s.ties, s.since);
    let h = head(nameOf(t, row), call('goSection', 'portals:' + portal.id));
    h += '<div class="pt-row"><span class="chip">' + esc(statusOf(seat)) + '</span>' + actionOf(portal.id, rowId, seat) + '</div>';
    for (const table of records.tables) {
      if (!table.rows.length) continue;
      h += '<h2 class="pt-h">' + esc(table.name) + '</h2>';
      for (const r of table.rows) h += '<div class="card pt-card"><dl>' + table.fields.filter((f) => String(r.v[f.id]) !== '').map((f) => '<dt>' + esc(f.name) + '</dt><dd>' + esc(r.v[f.id]) + '</dd>').join('') + '</dl>' + (table.id !== portal.people.table && !ENGINE.mirror ? button('Stop sharing', call('portalUnshare', portal.id, rowId, table.id, r.id), 'b g') : '') + '</div>';
    }
    if (untied.length) h += '<h2 class="pt-h">Not shared</h2>' + untied.map((u) => '<div class="pt-row"><span>' + esc(u.tableName + ': ' + u.title) + '</span>' + (u.moved ? '<span class="note">Now names ' + esc(u.moved) + '</span>' : button('Share', call('portalShare', portal.id, rowId, u.tb, u.rid))) + '</div>').join('');
    if (seat?.node && !seat.ended) {
      const locked = grants.get(seat.id) === null;
      const messages = [...(theirs.get(seat.id)?.messages || []).map((m) => ({ ...m, theirs: true })), ...(seat.replies || [])].sort((a, b) => String(a.at).localeCompare(String(b.at)));
      h += '<h2 class="pt-h">Messages</h2>' + (locked ? '<div class="pt-msg">Locked</div>' : '') + messages.map((m) => '<div class="pt-msg' + (m.theirs ? '' : ' mine') + '">' + esc(m.text) + '</div>').join('');
      if (seat.sent && !locked && !readOnly()) h += '<form class="pt-send" onsubmit="event.preventDefault();' + call('portalReply', seat.id).replace(/\)$/, ',this)') + '"><input class="txt" aria-label="Message" placeholder="Message"><button class="b p">Send</button></form>';   // regex-ok: the call built above
      if (!ENGINE.mirror) h += '<div class="pt-acts">' + button(armed === seat.id ? 'Press again to end access' : 'End access', call('portalEnd', seat.id), 'b g') + '</div>';
    }
    return h;
  }

  window.vPortals = () => {
    if (!P) { load(); return '<div id="portalui"></div>'; }
    const s = state(), [route, pid, ...rest] = U.sel.split(':'), portal = pid && s.portals.get(pid);
    return '<div id="portalui">' + (!portal ? listPage(s) : route === 'seat' ? personPage(s, portal, rest.join(':')) : portalPage(s, portal)) + '</div>';
  };

  /* ---- where the server is: the same choice a document's link makes ---- */
  function relayForLinks() {
    const own = (ENGINE.routeList ? ENGINE.routeList() : []).map((r) => r.uri).find((u) => u.startsWith('relay:https://'));
    if (own) return L.relayOrigin(own.slice(6));   // with its path: the relay at matrix.foldbase.org is under /relay
    const base = linkBase();
    return base ? relayAt(new URL(base).origin) : null;
  }
  window.relayForLinks = async () => { await load(); return relayForLinks(); };   // maker-ui.js
})();
