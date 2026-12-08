// cloud-ui.js: the "My cloud" page. One place to get a cloud of your own, connect it, and give it your own address.
// A connection code is { server, token } for a person's own inbox. It arrives in the part of a link after # (never sent to a server) or is pasted, and
// nothing connects until the person says so: a link someone else sent must not quietly point their forms at someone else's server.
(function () {
  let pending = null, frame = null, step = '', say = '', health = null, pipeUp = null, I = null, busy = false, timer = null, kind = '', verifier = '';
  const client = async () => I || (I = await import('./inbox/client.mjs'));
  const read = (code) => {
    try {
      const v = JSON.parse(atob(String(code).trim().replaceAll('-', '+').replaceAll('_', '/')));
      const u = new URL(v.server);
      if ((u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) || typeof v.token !== 'string' || !v.token) return null;
      return { server: u.origin, token: v.token };
    } catch (e) { return null; }
  };
  // The cloud is the person's own, so only they start a space on it (box.mjs). The key for that is made from the code's secret.
  const ownerKeyOf = async (found) => (await import('./box.mjs')).cloudOwnerKey(found.token);
  // a connection code pasted where a relay asks for its owner's key: its key, if the code is for that very relay
  window.cloudKeyFromCode = async (text, uri) => { const found = read(text); try { return found && found.server === new URL(uri.slice(uri.indexOf(':') + 1)).origin ? await ownerKeyOf(found) : null; } catch (e) { return null; } };
  function takeLink() {
    const h = new URLSearchParams(location.hash.slice(1)), code = h.get('cloud');
    if (code === null) return false;
    pending = read(code);
    if (!pending) say = 'That connection link is incomplete. Copy the code from the setup page and paste it below.';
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
  const mine = () => accounts().find((a) => a.server === localStorage.getItem('eodb-inbox-server')) || accounts()[0];
  const host = (url) => { try { return new URL(url).host; } catch (e) { return url; } };
  const redraw = () => { if (U.sel === 'cloud') render(); };

  async function check(account) {
    const c = (await client()).inboxClient(account), began = performance.now();
    let next;
    try {
      let report = null;
      try { report = await c.status(); } catch (e) { if (e.status !== 404) throw e; await c.items(); }   // an older cloud: it answers, but has no report
      next = { server: account.server, ok: true, ms: Math.round(performance.now() - began), report, at: Date.now() };
    } catch (e) { next = { server: account.server, ok: false, why: e.message, at: Date.now() }; }
    health = next; redraw();
  }
  // is there a helper that lets a browser set up a cloud? asked once
  async function lookForPipe() {
    pipeUp = false;
    // the app's own helper; a copy being tried out on this computer may use one running here
    const local = ['localhost', '127.0.0.1'].includes(location.hostname);
    for (const [pipe, page] of [[window.EODB_PIPE, './cloud-setup.html'], ...(local ? [['ws://127.0.0.1:8794/', './cloud-setup.html?pipe=ws://127.0.0.1:8794/']] : [])]) {
      try { const u = new URL(pipe || ''); const r = await fetch(u.href.replace('ws', 'http').replace(/\/?$/, '/health'), { signal: AbortSignal.timeout(4000) }); if (r.ok) { pipeUp = page; break; } } catch (e) { /* not there */ }   // regex-ok: url
    }
    redraw();
  }

  const command = () => (['localhost', '127.0.0.1'].includes(location.hostname) ? 'node app/setup/wizard.mjs --app ' + location.origin + location.pathname : 'npx github:scores-patch-points/Foldbase --app ' + location.origin + location.pathname);
  const card = (title, body) => '<div class="gt">' + title + '</div><div class="card">' + body + '</div>';
  const line = (id, placeholder, button, run, type) => '<div style="display:flex;gap:8px;flex-wrap:wrap"><input id="' + id + '" class="txt" style="flex:1;min-width:200px" placeholder="' + esc(placeholder) + '"' + (type ? ' type="' + type + '" autocomplete="off"' : '') + '><button class="b p" onclick="' + run + '">' + button + '</button></div>';

  const size = (n) => (n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
  const row = (icon, title, detail, extra) => '<div class="mrow">' + ic(icon) + '<span><b>' + title + '</b><div class="note">' + detail + '</div></span>' + (extra || '') + '</div>';
  // how full the free space is, said before it is a problem. The warning line (80%) is a choice, not a measurement.
  function meter(r) {
    const room = r.room || 524288000, part = Math.min(1, r.stored / room), pct = Math.round(part * 100), low = part >= 0.8;
    return '<div class="mrow">' + ic('hard-drives') + '<span style="flex:1"><b>' + size(r.stored) + ' of about ' + size(room) + ' free space used</b>' +
      '<div role="meter" aria-label="Free space used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" style="height:8px;border-radius:4px;background:var(--s2);margin:6px 0;overflow:hidden"><div style="height:100%;width:' + Math.max(pct, 1) + '%;background:' + (low ? 'var(--bad)' : 'var(--ok)') + '"></div></div>' +
      '<div class="note">' + (low ? '<b style="color:var(--bad)">Almost full. Add storage below now.</b> ' : '') + 'When it is full, new answers are turned away and syncing stops until you add storage or collect what is waiting. Nothing already kept is lost.</div></span></div>';
  }
  function healthCard(s) {
    if (!s || s.ok === null) return card('HEALTH', '<div class="note">Checking…</div>');
    if (!s.ok) return card('HEALTH', row('warning', 'Not answering', esc(s.why || '') + ' Nothing can be received until it answers.'));
    const when = new Date(s.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), r = s.report;
    if (!r) return card('HEALTH', row('check', 'Answering', 'In ' + s.ms + ' ms, at ' + when + '. This cloud was installed with an older version, so it cannot say more. Set it up again to see what it holds.'));
    return card('HEALTH', row('check', 'Answering', 'In ' + s.ms + ' ms, at ' + when) +
      row('envelope', r.waiting.n + ' waiting to be collected', size(r.waiting.bytes)) +
      meter(r) +
      row('git-branch', r.automations.n + ' automation' + (r.automations.n === 1 ? '' : 's') + ' on', r.automations.n ? r.automations.runs + ' run' + (r.automations.runs === 1 ? '' : 's') + (r.automations.failing ? '. <span style="color:var(--bad)">' + r.automations.failing + ' failing</span>' : '') : 'Answers stay sealed.') +
      (r.storage ? row('archive', 'Extra storage', r.storage.ok ? 'Working' : '<span style="color:var(--bad)">' + esc(r.storage.error) + '</span>') : '') +
      '<div class="note">What Cloudflare itself counts (requests used today, billing) is only on Cloudflare’s own dashboard.</div>');
  }
  // the databases that travel through this cloud: they are the ones in this space, once the space syncs through it
  function syncCard(a) {
    const route = 'relay:' + a.server, found = (ENGINE.routeList() || []).find((x) => x.uri === route);
    const dbs = (D.ws || []).map((w) => { const t = D.tb.filter((x) => x.ws === w.id); return row('database', esc(w.name), t.length + ' table' + (t.length === 1 ? '' : 's') + ' · ' + t.reduce((n, x) => n + x.r.length, 0) + ' rows'); }).join('');
    const r = health && health.report;
    const others = (ENGINE.routeList() || []).filter((x) => x.uri !== route && !x.uri.startsWith('webrtc:')).map((x) => row(x.uri.startsWith('gdrive:') ? 'upload-simple' : 'broadcast', 'Also syncs through ' + esc(routeName(x.uri)), x.ok === false ? '<span style="color:var(--bad)">Not working: ' + esc(x.error || '') + '</span>' : x.ok ? 'Working' : 'Not tried yet')).join('');
    if (!found) return card('SYNCED DATABASES', '<div class="note" style="margin-bottom:8px">None yet. Syncing through your cloud lets your devices reach each other while one is off. It carries everything in this space, locked: the cloud cannot read it.</div>' +
      (ENGINE.role === 'guest' ? '<div class="note">Only the device that made the space can add this.</div>' : '<button class="b p" onclick="cloudSync(true)">Sync this space through my cloud</button>') + others);
    return card('SYNCED DATABASES', row('broadcast', 'This space syncs through your cloud', (found.ok === false ? '<span style="color:var(--bad)">Not working: ' + esc(found.error || '') + '</span>' : found.ok ? 'Working' : 'Not tried yet') + (r ? ' · ' + r.sync.n + ' locked pieces, ' + size(r.sync.bytes) + ' of ' + size(r.sync.limit) : ''), '<button class="b g" onclick="cloudSync(false)">Stop</button>') + dbs + others);
  }

  // Filen, the recommended room: connected once, used by every device of the space and by the cloud. It needs no cloud.
  function filenCard() {
    let s = null; try { s = JSON.parse(D.filen || 'null'); } catch (e) { s = null; }
    const route = (ENGINE.routeList() || []).find((x) => x.uri === 'filen:foldbase');
    const cloudHas = health && health.report && health.report.storage && health.report.storage.kind === 'filen';
    const shared = '<div class="note" style="margin-top:8px">The sign-in is kept inside this space so your devices can use it. It opens your whole Filen account, and so can anyone you add to this space as a member. A separate Filen account just for Foldbase is safest.</div>';
    if (s) return card('FILEN', row('archive', 'Connected as ' + esc(s.email || 'your account'), route && route.ok === false ? '<span style="color:var(--bad)">Not working: ' + esc(route.error || '') + '</span>' : 'Every device of this space syncs a locked copy to a folder called foldbase.' + (cloudHas ? ' Your cloud stores there too.' : ''), '<button class="b g" onclick="cloudFilen(false)">Disconnect</button>') +
      (mine() && health && health.report && !cloudHas ? '<button class="b p" onclick="cloudFilenToCloud()">Let my cloud store there too</button>' : '') + shared);
    return card('FILEN · RECOMMENDED', '<div class="note" style="margin-bottom:8px">Free extra room that locks your files before they leave. Connect it once and all your devices store there.</div>' +
      (ENGINE.role === 'guest' ? '<div class="note">Only the person who made this space can connect it.</div>' : '<div id="filenbox">' + EODB_STORAGE.fields('filen') + '<button class="b p" onclick="cloudFilen(true)">Connect Filen</button></div>' + shared));
  }
  window.cloudFilen = async (yes) => {
    if (busy) return;
    const values = Object.fromEntries([...document.querySelectorAll('#filenbox [data-s]')].map((i) => [i.dataset.s, i.dataset.s === 'password' ? i.value : i.value.trim()]));
    if (!yes && !confirm('Disconnect Filen? What is already there stays there, locked.')) return;
    if (typeof UNSAVED !== 'undefined' && UNSAVED && !(await keepNow())) return;
    busy = true; say = yes ? 'Signing in to Filen…' : 'Disconnecting…'; redraw();
    try {
      if (yes) {
        const a = mine(), s = await EODB_STORAGE.connectFilen(values, a ? (await client()).inboxClient(a) : null);
        say = s && !s.ok ? 'Your devices now store in Filen. Your cloud could not use it: ' + s.error : 'Filen is connected.';
      } else {
        await ENGINE.removeRoute('filen:foldbase'); await appendQ('filen=', { json: '' }); D = fold(); refreshLog(); say = 'Filen disconnected.';
      }
      health = null;
    } catch (e) { say = e.code === 'LAST_ROUTE' ? 'This is the only way this space syncs, so it cannot be removed.' : e.message; }
    busy = false; redraw();
  };
  window.cloudFilenToCloud = async () => {
    const a = mine(); if (!a || busy) return; busy = true;
    try { const { email, ...session } = JSON.parse(D.filen); const s = await (await client()).inboxClient(a).setStorage({ kind: 'filen', ...session }); say = s.ok ? 'Your cloud stores in Filen too.' : 'Your cloud could not use it: ' + s.error; health = null; } catch (e) { say = e.message; }
    busy = false; redraw();
  };

  // Google Drive, every way of getting there, easiest first. The first two end the same way: paste the script's link here.
  function googleCard() {
    let s = null; try { s = JSON.parse(D.gscript || 'null'); } catch (e) { s = null; }
    const route = (ENGINE.routeList() || []).find((x) => x.uri === 'gscript:foldbase');
    const cloudHas = health && health.report && health.report.storage && health.report.storage.kind === 'gscript';
    if (s) return card('GOOGLE DRIVE', row('archive', 'Connected', route && route.ok === false ? '<span style="color:var(--bad)">Not working: ' + esc(route.error || '') + '</span>' : 'Every device of this space syncs a locked copy to its folder.' + (cloudHas ? ' Your cloud stores there too.' : ''), '<button class="b g" onclick="cloudGoogle(false)">Disconnect</button>') +
      (mine() && health && health.report && !cloudHas ? '<button class="b p" onclick="cloudGoogleToCloud()">Let my cloud store there too</button>' : ''));
    if (ENGINE.role === 'guest') return '';
    const way = (n, title, note, body) => '<details style="margin-top:10px"' + (n === 1 ? ' open' : '') + '><summary><b>' + n + '. ' + title + '</b> <span class="note">' + note + '</span></summary><div style="margin-top:8px">' + body + '</div></details>';
    return card('GOOGLE DRIVE', '<div class="note">Free room in your own Drive. Everything is locked before it goes there. Easiest way first.</div>' +
      way(1, 'Copy and paste a script', 'nothing to install', '<a class="b" style="text-decoration:none" href="google-setup.html" target="_blank" rel="noopener">Open the steps</a>') +
      way(2, 'Terminal', 'needs Node; asks Google for much more while setting up', '<div style="display:flex;gap:8px"><input id="gcmd" class="txt mono" readonly value="npx -p github:scores-patch-points/Foldbase foldbase-google" onclick="this.select()"><button class="b" onclick="cloudCopy(\'gcmd\')">Copy</button></div>') +
      '<div id="googlebox" style="margin-top:12px">' + EODB_STORAGE.fields('gscript') + '<button class="b p" onclick="cloudGoogle(true)">Connect Google Drive</button></div>' +
      way(3, 'Your own Google app ID', 'the most steps; sign in about hourly, this space only', '<button class="b g" onclick="U.sel=\'profile\';render()">Go to Backup routes</button>'));
  }
  window.cloudGoogle = async (yes) => {
    if (busy) return;
    const url = ((document.querySelector('#googlebox [data-s="url"]') || {}).value || '').trim();
    if (!yes && !confirm('Disconnect Google Drive? What is already there stays there, locked.')) return;
    if (typeof UNSAVED !== 'undefined' && UNSAVED && !(await keepNow())) return;
    busy = true; say = yes ? 'Testing your script…' : 'Disconnecting…'; redraw();
    try {
      if (yes) {
        const a = mine(), s = await EODB_STORAGE.connectScript({ url }, a ? (await client()).inboxClient(a) : null);
        say = s && !s.ok ? 'Your devices now store in Google Drive. Your cloud could not use it: ' + s.error : 'Google Drive is connected.';
      } else {
        await ENGINE.removeRoute('gscript:foldbase'); await appendQ('gscript=', { json: '' }); D = fold(); refreshLog(); say = 'Google Drive disconnected.';
      }
      health = null;
    } catch (e) { say = e.code === 'LAST_ROUTE' ? 'This is the only way this space syncs, so it cannot be removed.' : e.message; }
    busy = false; redraw();
  };
  window.cloudGoogleToCloud = async () => {
    const a = mine(); if (!a || busy) return; busy = true;
    try { const s = await (await client()).inboxClient(a).setStorage({ kind: 'gscript', ...JSON.parse(D.gscript) }); say = s.ok ? 'Your cloud stores in Google Drive too.' : 'Your cloud could not use it: ' + s.error; health = null; } catch (e) { say = e.message; }
    busy = false; redraw();
  };

  // Dropbox and the like: room the cloud uses for what is waiting
  function storageCard() {
    const r = health && health.report;
    if (!r) return '';
    const names = Object.fromEntries(EODB_STORAGE.KINDS), s = r.storage;
    return card('MORE ROOM', (s ? row('archive', esc(names[s.kind] || s.kind), s.ok ? 'Working. New answers and synced data are kept there, locked.' : '<span style="color:var(--bad)">Not working: ' + esc(s.error) + '</span>', '<button class="b" onclick="cloudStorage(\'check\')">Check</button> <button class="b g" onclick="cloudStorage(\'remove\')">Stop</button>') : '<div class="note">Add room from a service you like. Everything is locked before it goes there.</div>') +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' + [['webdav', 'Koofr or Nextcloud', 'easiest'], ['s3', 'Backblaze B2 or S3', '10 GB free at Backblaze'], ['dropbox', 'Dropbox', 'a few more steps']].map(([v, l, hint]) => '<button class="b' + (v === kind ? ' p' : '') + '" onclick="cloudKind(\'' + v + '\')">' + ic('plus') + ' ' + l + ' <small>' + hint + '</small></button>').join('') + '</div>' +
      (kind ? '<div id="cloudstore">' + EODB_STORAGE.fields(kind).replace('data-do="dropbox"', 'onclick="cloudStorage(\'dropbox\')"') + '<p class="note">The password or key is kept in your own cloud. Use a folder or bucket just for Foldbase.</p><button class="b p" onclick="cloudStorage(\'save\')">Connect</button></div>' : ''));
  }

  // the person's own other device may have connected or moved their cloud: only they can say it is theirs
  function offerCard() {
    return offers().map((o) => card('FROM A LINKED DEVICE', '<div class="note" style="margin-bottom:10px">A linked device ' + (accounts().some((a) => a.id === o.id) ? 'says your cloud is now at' : 'connected a cloud at') + ' <b>' + esc(host(o.server)) + '</b>. This device sends nothing there. Use it only if it is yours: form pages, and storage passwords you enter here, would go to it.</div><button class="b" data-id="' + esc(o.id) + '" onclick="cloudTake(this.dataset.id)">Use it on this device</button>')).join('');
  }
  window.cloudTake = async (id) => {
    const o = offers().find((a) => a.id === id); if (!o || busy) return;
    if (!confirm('Send to ' + host(o.server) + ' from now on? Say yes only if it is your own.')) return;
    await appendQ('inbox=', { id: o.id, json: JSON.stringify(o) }); D = fold(); await ENGINE.settle();
    localStorage.setItem('eodb-inbox-server', o.server); health = null; say = 'Now using ' + host(o.server) + '.'; redraw();
  };

  const claim = () => { try { const c = JSON.parse(localStorage.getItem('eodb-cloud-claim') || 'null'); return c && (!c.by || Date.parse(c.by) > Date.now()) ? c : null; } catch (e) { return null; } };
  function claimCard() {
    const c = claim(); if (!c) return '';
    const until = c.by ? new Date(c.by).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'within the hour';
    return card('ONE LAST STEP', '<div class="note" style="margin-bottom:10px"><b>Claim your account before ' + esc(until) + '</b>, or Cloudflare deletes it. Sign in or sign up there. This button stays here until you say you have.</div>' +
      '<a class="b p" style="text-decoration:none" href="' + esc(c.url) + '" target="_blank" rel="noopener noreferrer">Claim my account</a> <button class="b g" onclick="cloudClaimed()">I have claimed it</button>');
  }
  window.cloudClaimed = () => { localStorage.removeItem('eodb-cloud-claim'); redraw(); };

  // one button: accept, and everything else happens here
  window.cloudStart = async () => {
    if (frame || !pipeUp) return;
    if (typeof WebAssembly === 'undefined') { say = 'Setting up needs a feature this browser has switched off. In Tor Browser, choose Standard under the shield icon, then try again.'; redraw(); return; }
    if (typeof UNSAVED !== 'undefined' && UNSAVED && !(await keepNow())) return;   // somewhere to keep the connection first
    say = ''; step = 'Starting'; redraw();
    const url = pipeUp + (pipeUp.includes('?') ? '&' : '?') + 'embed=1';
    frame = document.createElement('iframe'); frame.hidden = true; frame.title = 'Cloud setup'; frame.src = url; document.body.appendChild(frame);
    const end = () => { removeEventListener('message', hear); removeEventListener('beforeunload', hold); frame.remove(); frame = null; step = ''; };
    const hold = (e) => e.preventDefault();
    const hear = async (e) => {
      if (!frame || e.origin !== location.origin || e.source !== frame.contentWindow || !e.data?.cloudSetup) return;
      const m = e.data.cloudSetup;
      if (m.ready) frame.contentWindow.postMessage({ cloudStart: { accept: true, name: 'foldbase-inbox', own: true } }, location.origin);
      else if (m.step) { step = m.step; redraw(); }
      else {
        const claimUrl = m.done ? m.done.claimUrl : m.claimUrl;
        if (claimUrl) localStorage.setItem('eodb-cloud-claim', JSON.stringify({ url: claimUrl, by: m.done ? m.done.claimBy : m.claimBy }));
        const code = m.done && m.done.code; end();
        if (code) await connect(read(code)); else { say = m.error || 'Setup did not finish.'; redraw(); }
      }
    };
    addEventListener('message', hear); addEventListener('beforeunload', hold);
  };

  window.vCloud = function () {
    if (ENGINE.mirror) return '<h1>My cloud</h1><p class="note">This device only looks. Set up the cloud from a device that can make changes.</p>';
    let h = '<h1>My cloud</h1>';
    if (say) h += '<div class="alert" role="status">' + esc(say) + '</div>';
    if (pending) {
      h += card('CONNECT', '<div class="note" style="margin-bottom:10px">Connect this space to <b>' + esc(host(pending.server)) + '</b>? Say yes only if you just set it up yourself.</div><button class="b p" onclick="cloudAccept()">Connect</button> <button class="b g" onclick="cloudCancel()">Not now</button>');
    }
    h += claimCard() + offerCard();
    const a = mine();
    if (step) return h + card('SETTING UP', '<div class="note" role="status">' + esc(step) + '…</div><div class="note" style="margin-top:8px">This takes a minute or two. Keep Foldbase open.</div>');
    if (!a) {
      if (pipeUp === null) lookForPipe();
      h += '<p class="note">A cloud of your own receives form answers and runs automations while your computer is off. It lives in your own free Cloudflare account. Form answers are locked before they get there; ordinary webhooks arrive readable.</p><p class="note">' + EODB_ALWAYS_ON.CLOUDFLARE_NOTE + '</p><p class="note"><b>The free space is small: about 500 MB.</b> That is plenty for answers and notes, not for lots of photos or files. You can add more room from other services at any time.</p>';
      h += card(pipeUp ? 'ONE BUTTON' : '1 · MAKE IT', (pipeUp ? '<div class="note" style="margin-bottom:10px">By pressing the button you accept Cloudflare’s <a href="https://www.cloudflare.com/terms/" target="_blank" rel="noopener">terms</a> and <a href="https://www.cloudflare.com/privacypolicy/" target="_blank" rel="noopener">privacy policy</a>. At the end you claim the account, once.</div><button class="b p" onclick="cloudStart()">Accept and set up my cloud</button>'
        : '<div class="note" style="margin-bottom:8px">' + (pipeUp === null ? 'Checking whether this browser can do it…' : 'Run this on your computer. A page opens and does the rest.') + '</div>') +
        (pipeUp ? '<details style="margin-top:10px"><summary class="note">Or run it on your computer</summary>' : '') +
        '<div style="display:flex;gap:8px;margin-top:8px"><input id="cloudcmd" class="txt mono" readonly value="' + esc(command()) + '" onclick="this.select()"><button class="b" onclick="cloudCopy(\'cloudcmd\')">Copy</button></div>' + (pipeUp ? '</details>' : ''));
      if (!pipeUp) h += card('2 · CONNECT IT', '<div class="note" style="margin-bottom:8px">The setup page has a button that brings you back here already filled in. Or paste its connection code.</div>' + line('cloudcode', 'Connection code', 'Connect', 'cloudPaste()', 'password') +
        '<details style="margin-top:10px"><summary class="note">I have an address and a token instead</summary><div style="margin-top:8px"><input id="cloudurl" class="txt" placeholder="https://….workers.dev" style="margin-bottom:8px">' + line('cloudtoken', 'Token', 'Connect', 'cloudTwo()', 'password') + '</div></details>');
      return h + filenCard() + googleCard();
    }
    if (!health || health.server !== a.server) { health = { server: a.server, ok: null }; check(a); }
    const forms = (D.forms || []).map((x) => { try { return { tb: x.tb, c: JSON.parse(x.json), id: x.id }; } catch (e) { return null; } }).filter((f) => f && f.c.via === 'inbox' && f.c.server === a.server && TB(f.tb));
    const on = EODB_ALWAYS_ON.registered(a, location.hostname);
    if ((health.report && health.report.host === 'cloudflare') || host(a.server).endsWith('.workers.dev')) h += '<p class="note">' + EODB_ALWAYS_ON.CLOUDFLARE_NOTE + '</p>';
    h += card('ALWAYS-ON SERVER', '<div class="mrow">' + ic('hard-drives') + '<span><b>' + esc(host(a.server)) + '</b><div class="note">' + (health.ok === null ? 'Checking…' : health.ok ? 'Working.' : 'Not answering: ' + esc(health.why || '')) + '</div></span><button class="b" onclick="cloudRecheck()">Check</button></div>' +
      '<div class="note" style="margin-bottom:8px">' + (on ? 'Registered: it can receive forms and webhooks while your devices sleep. <button class="b g" onclick="cloudRegister(false)">Stop receiving here</button>' : '<b>Not registered, so it cannot receive.</b> <button class="b p" onclick="cloudRegister(true)">Register as always-on</button>') + '</div>' +
      '<div class="note"><a href="' + esc(a.server) + '/about-inbox" target="_blank" rel="noopener">What it can see</a> · <a href="' + esc(a.server) + '/log" target="_blank" rel="noopener">Its public log</a></div>');
    h += healthCard(health) + filenCard() + googleCard() + storageCard() + syncCard(a);
    // while the page is open the report is asked for again about every half minute
    clearTimeout(timer); timer = setTimeout(() => { const typing = kind || [...document.querySelectorAll('#filenbox input, #googlebox input')].some((i) => i.value) || (document.activeElement && document.activeElement.matches('#main input, #main select'));   // never redraw under the person's hands
      if (U.sel === 'cloud' && !busy && !typing) check(a); }, 30000);
    h += card('FORMS', (forms.length ? forms.map((f) => '<div class="mrow">' + ic('list-checks') + '<span><b>' + esc(TB(f.tb).name) + '</b><div class="note">' + esc(a.server + '/f/' + f.id) + '</div></span><button class="b" onclick="cloudForm(\'' + esc(f.tb) + '\')">Open</button></div>').join('') : '<div class="note">None yet. Open a table, press <b>Form</b>, then <b>Publish</b>. It will use this cloud.</div>'));
    h += card('YOUR OWN ADDRESS', '<div class="note" style="margin-bottom:8px">Optional. Use a domain you own, such as forms.yourname.org. Do this early: links already sent keep working, but a copy of Foldbase at the old address does not move by itself.</div>' +
      '<ol class="steps"><li>In Cloudflare, add your domain to the same account (it will ask you to change the domain’s name servers).</li><li>Open <b>Workers &amp; Pages</b>, your inbox, <b>Settings</b>, <b>Domains &amp; Routes</b>, <b>Add</b>, <b>Custom Domain</b>.</li><li>Type it here and press Use it.</li></ol>' +
      line('clouddomain', 'forms.yourname.org', 'Use it', 'cloudDomain()') + (a.also && a.also.length ? '<div class="note" style="margin-top:8px">Still answers at ' + esc(a.also.map(host).join(', ')) + '.</div>' : ''));
    return h;
  };

  async function connect(found) {
    if (busy) return;
    if (!EODB_ALWAYS_ON.reachable(found.server, location.hostname)) { say = 'Others cannot reach that address, so it cannot receive anything. Use a public https address.'; return redraw(); }
    busy = true;
    if (!await keepNow()) { busy = false; return redraw(); }   // saved first: the key for the cloud is kept inside this space, so there has to be one
    U.sel = 'cloud'; say = 'Connecting…'; redraw();   // saving for the first time goes to Home: come back
    try {
      const had = accounts().find((a) => a.server === found.server);
      if (!had) {
        // a linked device may have connected this same server first: the person has now named it here, so its inbox (and the forms on it) is taken over
        let theirs = offers().find((a) => a.server === found.server);
        if (theirs) { try { await (await client()).inboxClient(theirs).items(); } catch (e) { theirs = null; } }
        const account = theirs || await (await client()).newInbox({ server: found.server, operatorToken: found.token });
        await appendQ(theirs ? 'inbox=' : 'inbox+', { id: account.id, json: JSON.stringify({ ...account, alwaysOn: true, registered: new Date().toISOString() }) }); D = fold(); await ENGINE.settle();
      }
      localStorage.setItem('eodb-inbox-server', found.server);
      await ENGINE.setRelayKey('relay:' + found.server, await ownerKeyOf(found));   // before syncing through it is turned on; when already connected, a newer code takes over
      pending = null; health = null; say = had ? 'Already connected.' : 'Connected and registered as an always-on server.';
      // wired in all the way: this space also syncs through it (locked), so other devices reach each other while one is off
      if (!had && ENGINE.role !== 'guest') { try { await ENGINE.addRoute('relay:' + found.server, DEFAULT_ROUTES); refreshLog(); D = fold(); say += ' This space now syncs through it.'; } catch (e) { say += ' Syncing through it can be turned on below.'; } }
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
  window.cloudSync = async (yes) => {
    const a = mine(); if (!a || busy) return; busy = true; say = yes ? 'Starting to sync…' : ''; redraw();
    try {
      if (yes) await ENGINE.addRoute('relay:' + a.server, DEFAULT_ROUTES); else await ENGINE.removeRoute('relay:' + a.server);
      refreshLog(); D = fold(); say = ''; health = null;
    } catch (e) { say = e.code === 'LAST_ROUTE' ? 'This is the only way this space syncs, so it cannot be removed.' : 'Could not change syncing: ' + (e.message || e); }
    busy = false; redraw();
  };
  window.cloudKind = (v) => { kind = kind === v ? '' : v; say = ''; redraw(); };
  window.cloudStorage = async (what) => {
    const a = mine(); if (!a || busy) return;
    const values = Object.fromEntries([...document.querySelectorAll('#cloudstore [data-s]')].map((i) => [i.dataset.s, i.value.trim()]));
    if (what === 'dropbox') {
      if (!values.appKey) { say = 'Enter the App key first.'; return redraw(); }
      const d = await (await import('./inbox-storage.mjs')).dropboxStart(values.appKey); verifier = d.verifier; window.open(d.url, '_blank', 'noopener'); return;
    }
    if (what === 'remove' && !confirm('Stop using this storage?')) return;
    busy = true;
    try {
      const c = (await client()).inboxClient(a);
      const s = what === 'check' ? await c.checkStorage() : what === 'remove' ? await c.removeStorage() : await c.setStorage({ kind, ...values, verifier });
      if (what === 'save') { kind = ''; verifier = ''; }
      say = !s.kind ? 'Storage removed.' : s.ok ? 'Storage is working.' : 'Storage is not working: ' + s.error;
      busy = false; health = null;
    } catch (e) { busy = false; say = e.message; }
    redraw();
  };
  window.cloudRecheck = () => { health = null; say = ''; redraw(); };
  window.cloudCopy = (id) => { const e = document.getElementById(id); e.select(); navigator.clipboard.writeText(e.value).catch(() => {}); };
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
      for (const x of D.forms || []) { const c = JSON.parse(x.json); if (c.via === 'inbox' && c.server === old) await appendQ('form=', { id: x.id, tb: x.tb, json: JSON.stringify({ ...c, server: next }) }); }
      localStorage.setItem('eodb-inbox-server', next); D = fold(); await ENGINE.settle(); health = null; say = 'Done. New links use ' + host(next) + '.';
    } catch (e) { say = host(next) + ' does not lead to your inbox yet. New domains can take a while.'; }
    busy = false; redraw();
  };
})();
