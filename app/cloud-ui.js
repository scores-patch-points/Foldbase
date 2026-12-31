// cloud-ui.js: the "My cloud" page. One place to connect an always-on server of one's own (inbox/server.mjs) and give it your own address.
// A connection code is { server, token } for a person's own inbox. It arrives in the part of a link after # (never sent to a server) or is pasted, and
// nothing connects until the person says so: a link someone else sent must not quietly point their forms at someone else's server.
(function () {
  let pending = null, say = '', health = null, I = null, busy = false, timer = null;
  const client = async () => I || (I = await import('./inbox/client.mjs'));
  const read = (code) => {
    try {
      const v = JSON.parse(atob(String(code).trim().replaceAll('-', '+').replaceAll('_', '/')));
      const u = new URL(v.server);
      if ((u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) || typeof v.token !== 'string' || !v.token) return null;
      return { server: u.origin, token: v.token };
    } catch (e) { return null; }
  };
  function takeLink() {
    const h = new URLSearchParams(location.hash.slice(1)), code = h.get('cloud');
    if (code === null) return false;
    pending = read(code);
    if (!pending) say = 'That connection link is incomplete. Paste the code below.';
    h.delete('cloud'); history.replaceState(null, '', location.pathname + location.search + (h.size ? '#' + h : ''));
    return true;
  }
  const arrived = takeLink();
  const show = () => { U.sel = 'cloud'; render(); };
  if (arrived) { const t = setInterval(() => { if (typeof ENGINE !== 'undefined' && ENGINE && D) { clearInterval(t); setTimeout(show, 300); } }, 300); }
  addEventListener('hashchange', () => { if (takeLink() && typeof ENGINE !== 'undefined' && ENGINE) show(); });

  // where this device may send is only the maker's word or its own (inbox/client.mjs); what only a linked device named is offered, never used
  const accounts = () => ENGINE.inboxAccounts().use;
  const offers = () => ENGINE.inboxAccounts().offered.filter((a) => EODB_ALWAYS_ON.reachable(a.server, location.hostname));
  const mine = () => { const l = [...accounts()].sort((a, b) => !!b.ownerKeys - !!a.ownerKeys); return l.find((a) => a.server === localStorage.getItem('eodb-inbox-server')) || l[0]; };
  const host = (url) => { try { return new URL(url).host; } catch (e) { return url; } };
  const redraw = () => { if (U.sel === 'cloud') render(); };

  async function check(account) {
    const c = (await client()).inboxClient(account), began = performance.now();
    let next;
    try {
      await c.items(); next = { server: account.server, ok: true, ms: Math.round(performance.now() - began), at: Date.now() };
    } catch (e) { next = { server: account.server, ok: false, why: e.message, at: Date.now() }; }
    health = next; redraw();
  }
  const card = (title, body) => '<div class="gt">' + title + '</div><div class="card">' + body + '</div>';
  const line = (id, placeholder, button, run, type) => '<div style="display:flex;gap:8px;flex-wrap:wrap"><input id="' + id + '" class="txt u-grow u-minw200" placeholder="' + esc(placeholder) + '"' + (type ? ' type="' + type + '" autocomplete="off"' : '') + '><button class="b p" onclick="' + run + '">' + button + '</button></div>';

  const row = (icon, title, detail, extra) => '<div class="mrow">' + ic(icon) + '<span><b>' + title + '</b><div class="note">' + detail + '</div></span>' + (extra || '') + '</div>';
  function healthCard(s) {
    if (!s || s.ok === null) return card('HEALTH', '<div class="note">Checking…</div>');
    if (!s.ok) return card('HEALTH', row('warning', 'Not answering', esc(s.why || '') + ' Nothing can be received until it answers.'));
    return card('HEALTH', row('check', 'Answering', 'In ' + s.ms + ' ms, at ' + new Date(s.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })));
  }
  // the person's own other device may have connected or moved their cloud: only they can say it is theirs
  function offerCard() {
    return offers().map((o) => card('FROM A LINKED DEVICE', '<div class="note u-mb10">A linked device ' + (accounts().some((a) => a.id === o.id) ? 'says your cloud is now at' : 'connected a cloud at') + ' <b>' + esc(host(o.server)) + '</b>. This device sends nothing there. Use it only if it is yours: form pages, and storage passwords you enter here, would go to it.</div><button class="b" data-id="' + esc(o.id) + '" onclick="cloudTake(this.dataset.id)">Use it on this device</button>')).join('');
  }
  window.cloudTake = async (id) => {
    const o = offers().find((a) => a.id === id); if (!o || busy) return;
    if (!confirm('Send to ' + host(o.server) + ' from now on? Say yes only if it is your own.')) return;
    await appendQ('inbox=', { id: o.id, json: JSON.stringify(o) }); D = fold(); await ENGINE.settle();
    localStorage.setItem('eodb-inbox-server', o.server); health = null; say = 'Now using ' + host(o.server) + '.'; redraw();
  };

  window.vCloud = function () {
    if (ENGINE.mirror) return '<h1>My cloud</h1><p class="note">This device only looks. Set up the cloud from a device that can make changes.</p>';
    let h = '<h1>My cloud</h1>';
    if (say) h += '<div class="alert" role="status">' + esc(say) + '</div>';
    if (pending) {
      h += card('CONNECT', '<div class="note u-mb10">Connect this Foldbase to <b>' + esc(host(pending.server)) + '</b>? Say yes only if you just set it up yourself.</div><button class="b p" onclick="cloudAccept()">Connect</button> <button class="b g" onclick="cloudCancel()">Not now</button>');
    }
    h += offerCard();
    const a = mine();
    if (!a) {
      return h + '<p class="note">A server of your own, always on, receives form answers while your devices sleep. Answers are locked before they get there; ordinary webhooks arrive readable. <a href="https://github.com/scores-patch-points/Foldbase/blob/main/app/deploy/inbox/README.md" target="_blank" rel="noopener">How to set one up</a></p>' +
        card('CONNECT IT', '<input id="cloudurl" class="txt u-mb8" placeholder="https://inbox.example.org">' + line('cloudtoken', 'Its token', 'Connect', 'cloudTwo()', 'password') +
        '<details class="u-mt10"><summary class="note">I have a connection code instead</summary><div class="u-mt8">' + line('cloudcode', 'Connection code', 'Connect', 'cloudPaste()', 'password') + '</div></details>');
    }
    if (!health || health.server !== a.server) { health = { server: a.server, ok: null }; check(a); }
    const forms = (D.forms || []).map((x) => { try { return { tb: x.tb, c: JSON.parse(x.json), id: x.id }; } catch (e) { return null; } }).filter((f) => f && f.c.via === 'inbox' && f.c.server === a.server && TB(f.tb));
    const on = EODB_ALWAYS_ON.registered(a, location.hostname);
    h += card('ALWAYS-ON SERVER', '<div class="mrow">' + ic('hard-drives') + '<span><b>' + esc(host(a.server)) + '</b><div class="note">' + (health.ok === null ? 'Checking…' : health.ok ? 'Working.' : 'Not answering: ' + esc(health.why || '')) + '</div></span><button class="b" onclick="cloudRecheck()">Check</button></div>' +
      '<div class="note u-mb8">' + (on ? 'Registered: it can receive forms and webhooks while your devices sleep. <button class="b g" onclick="cloudRegister(false)">Stop receiving here</button>' : '<b>Not registered, so it cannot receive.</b> <button class="b p" onclick="cloudRegister(true)">Register as always-on</button>') + '</div>' +
      '<div class="note"><a href="' + esc(a.server) + '/about-inbox" target="_blank" rel="noopener">What it can see</a> · <a href="' + esc(a.server) + '/log" target="_blank" rel="noopener">Its public log</a></div>');
    h += healthCard(health);
    // while the page is open the report is asked for again about every half minute
    clearTimeout(timer); timer = setTimeout(() => { const typing = (document.activeElement && document.activeElement.matches('#main input, #main select'));   // never redraw under the person's hands
      if (U.sel === 'cloud' && !busy && !typing) check(a); }, 30000);
    h += card('FORMS', (forms.length ? forms.map((f) => '<div class="mrow">' + ic('list-checks') + '<span><b>' + esc(TB(f.tb).name) + '</b><div class="note">' + esc(a.server + '/f/' + f.id) + '</div></span><button class="b" onclick="cloudForm(\'' + esc(f.tb) + '\')">Open</button></div>').join('') : '<div class="note">None yet. Open a table, press <b>Form</b>, then <b>Publish</b>. It will use this cloud.</div>'));
    h += card('YOUR OWN ADDRESS', '<div class="note u-mb8">Optional. Use a domain you own, such as forms.yourname.org. Do this early: links already sent keep working, but a copy of Foldbase at the old address does not move by itself.</div>' +
      '<p class="note">Point the domain at your server first, with https.</p>' +
      line('clouddomain', 'forms.yourname.org', 'Use it', 'cloudDomain()') + (a.also && a.also.length ? '<div class="note u-mt8">Still answers at ' + esc(a.also.map(host).join(', ')) + '.</div>' : ''));
    return h;
  };

  async function connect(found) {
    if (busy) return;
    if (!EODB_ALWAYS_ON.reachable(found.server, location.hostname)) { say = 'Others cannot reach that address, so it cannot receive anything. Use a public https address.'; return redraw(); }
    busy = true;
    if (!await keepNow()) { busy = false; return redraw(); }   // saved first: the key for the cloud is kept inside this space, so there has to be one
    U.sel = 'cloud'; say = 'Connecting…'; redraw();   // saving for the first time goes to Home: come back
    try {
      // forms are published through an inbox whose owner's key this device holds, so only such an inbox counts as already connected
      const C = await client(), here = accounts().filter((a) => a.server === found.server);
      let had = null;
      for (const a of here) if (await C.heldOwnerKey(ENGINE, a.id)) { had = a; break; }
      if (!had) {
        // another of the person's devices may have connected this same server first: the person has now named it here, so its inbox (and the forms on it) is taken over
        let theirs = null;
        for (const a of offers().filter((x) => x.server === found.server)) if (await C.heldOwnerKey(ENGINE, a.id)) { theirs = a; break; }
        if (theirs) { try { await C.inboxClient(theirs).items(); } catch (e) { theirs = null; } }
        const account = theirs || await C.newInbox({ server: found.server, operatorToken: found.token, seal: (text) => ENGINE.sealForOwners(text) });
        await appendQ(theirs ? 'inbox=' : 'inbox+', { id: account.id, json: JSON.stringify({ ...account, alwaysOn: true, registered: new Date().toISOString() }) }); D = fold(); await ENGINE.settle();
      }
      localStorage.setItem('eodb-inbox-server', found.server);
      pending = null; health = null; say = had ? 'Already connected.' : 'Connected and registered as an always-on server.';
    } catch (e) { say = 'Could not connect: ' + (e.message || e) + ' If you just set it up, give it a minute and try again.'; }
    busy = false; redraw();
  }
  window.cloudAccept = () => { if (pending) connect(pending); };
  window.cloudCancel = () => { pending = null; say = ''; redraw(); };
  window.cloudPaste = () => { const found = read(document.getElementById('cloudcode').value); if (!found) { say = 'That is not a connection code.'; return redraw(); } connect(found); };
  window.cloudTwo = () => {
    let server; try { server = new URL(document.getElementById('cloudurl').value.trim()).origin; } catch (e) { say = 'Enter the address, starting with https://'; return redraw(); }
    const token = document.getElementById('cloudtoken').value.trim();
    if (!token || !read(btoa(JSON.stringify({ server, token })))) { say = 'Enter an https address and its token.'; return redraw(); }
    connect({ server, token });
  };
  window.cloudRegister = async (yes) => {
    const a = mine(); if (!a) return;
    if (yes && !EODB_ALWAYS_ON.reachable(a.server, location.hostname)) { say = 'Others cannot reach that address.'; return redraw(); }
    if (!yes && !confirm('Stop receiving here? New forms cannot use this server, and published ones stop being treated as live.')) return;
    await appendQ('inbox=', { id: a.id, json: JSON.stringify({ ...a, alwaysOn: yes }) }); D = fold(); say = ''; redraw();
  };
  window.cloudRecheck = () => { health = null; say = ''; redraw(); };
  window.cloudForm = (tb) => { goTb(tb); openForm(tb); };

  window.cloudDomain = async function () {
    const a = mine(); if (!a || busy) return;
    const typed = document.getElementById('clouddomain').value.trim();
    let next; try { next = new URL(typed.includes('://') ? typed : 'https://' + typed); } catch (e) { say = 'That is not a domain name.'; return redraw(); }
    if (next.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(next.hostname)) { say = 'Use https.'; return redraw(); }
    next = next.origin;
    if (next === a.server) { say = 'It already uses that address.'; return redraw(); }
    busy = true; say = 'Checking ' + host(next) + '…'; redraw();
    try {
      // only your own inbox knows this inbox's secret: an answer proves the address leads to it
      await (await client()).inboxClient({ ...a, server: next }).items();
      const old = a.server, moved = { ...a, server: next, also: [...new Set([old, ...(a.also || [])])].filter((x) => x !== next) };
      await appendQ('inbox=', { id: a.id, json: JSON.stringify(moved) });
      // each form as the owner has it: a definition somebody else wrote is not carried over under this device's name (forms.mjs foldForms)
      const who = ENGINE.owner(), F = await import('./forms.mjs');
      if (who.here) for (const f of F.foldForms(ENGINE.view(), who).values()) if (f.owned && f.conf.via === 'inbox' && f.conf.server === old) await appendQ('form=', { id: f.id, tb: f.tb, json: JSON.stringify({ ...f.conf, server: next }) });
      localStorage.setItem('eodb-inbox-server', next); D = fold(); await ENGINE.settle(); health = null; say = 'Done. New links use ' + host(next) + '.';
    } catch (e) { say = host(next) + ' does not lead to your inbox yet. New domains can take a while.'; }
    busy = false; redraw();
  };
})();
