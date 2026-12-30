// archive-ui.js: "Save to archive.org" on a document: the choice of way, the steps to an account's keys, and what was saved. What is done is in archive-org.mjs, which checks for personal details itself before anything leaves.
// The desktop app only: the standard checker runs there, and nothing goes up unchecked. Keys and what was saved are kept with the website's secrets, on this device.
(function () {
  let A = null, S = null, P = null, state = null, doc = null, step = 'choose', said = '', busy = '', files = [], done = '', shown = '', stopped = false;
  const host = () => { const p = window.foldbaseHost && window.foldbaseHost.places; return p && p.judge && p.wayback ? p : null; };
  /** straight to archive.org, or sealed through a relay where it cannot be reached (a VPN) */
  const go = () => { const h = host(); return A.eitherWay(h.carry ? async (url, o) => { const r = await h.carry(url, { method: o.method, headers: o.headers, body: o.body || null }); if (!r || r.error) throw new Error('no answer'); return new Response(r.body, { status: r.status, headers: r.headers }); } : null); };
  const save = async () => { await ENGINE.keepHostingSecret(JSON.stringify(state)); if (window.sitePublishReload) sitePublishReload(); };
  const btn = (label, call, main) => '<button type="button" class="b' + (main ? ' p' : '') + '" onclick="' + call + '"' + (busy ? ' disabled' : '') + '>' + label + '</button>';
  const out = (url, label) => '<a class="b" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  const acts = (...b) => '<div class="su-acts u-mt8">' + b.join('') + '</div>';
  window.archiveMenu = (d) => (host() && ENGINE.owner().here && !ENGINE.mirror && d.kind !== 'sheet' && !guard('private') ? '<button onclick="' + esc('archiveOpen(' + JSON.stringify(d.id) + ')') + '">' + ic('globe') + ' Save to archive.org</button>' : '');
  window.archiveOpen = async (id) => {
    U.more = false; doc = id; said = ''; busy = ''; files = []; done = ''; step = 'choose'; [A, S, P] = [await import('./archive-org.mjs'), await import('./site-publish.mjs'), await import('./publish-site.mjs')];
    state = S.readState(await ENGINE.hostingSecret()); render(); draw();
  };
  const keys = () => (state.archive && state.archive.access ? state.archive : null);
  const STEPS = {
    choose: () => '<p>It becomes public, for good. Anyone can read it and you can\u2019t count on taking it back.</p>' + ((state.archived || {})[doc] || []).map((x) => '<div class="mrow"><span class="u-grow">Saved ' + esc(new Date(x.at).toLocaleDateString()) + '</span>' + out(x.url, 'Open') + '</div>').join('')
      + '<div class="mrow"><span class="u-grow"><b>Without an account</b><div class="note">This page only. You press Save on archive.org.</div></span>' + btn('Save', "archiveGo('free')", true) + '</div>'
      + '<div class="mrow"><span class="u-grow"><b>With your archive.org account</b><div class="note">' + (keys() ? 'This page and files.' + (keys().email ? ' People may see ' + esc(keys().email) + '.' : '') : 'You can add files too. Takes a few minutes to set up.') + '</div></span>' + (keys() ? btn('Continue', "archiveStep('files')") : btn('Set up', "archiveStep('account')")) + '</div>',
    account: () => '<p>Sign in, or make a free account. The rest is done for you.</p><div class="alert">People may see the account\u2019s email on what you upload. Use one you don\u2019t mind sharing.</div><p class="note">You sign in on archive.org\u2019s own page. Foldbase gets keys for uploading, not your password. The Google button there won\u2019t work; press <b>Email me a code</b> instead.</p>'
      + acts(btn('Back', "archiveStep('choose')"), btn('Sign in to archive.org', 'archiveSignIn()', true)) + '<div class="su-acts u-mt8"><button type="button" class="b g" onclick="archiveStep(\'keys\')"' + (busy ? ' disabled' : '') + '>Paste keys instead</button></div>',
    keys: () => '<p>Get your two keys.</p><ol class="so-steps"><li>Press <b>Open archive.org</b> and sign in if it asks.</li><li>If it shows no keys, press the button there that makes them.</li><li>Copy each one into its box here.</li></ol>'
      + '<form onsubmit="archiveKeys();return false"><label>Access key<input class="txt" id="ar-a" type="password" autocomplete="off" spellcheck="false"></label><label>Secret key<input class="txt" id="ar-s" type="password" autocomplete="off" spellcheck="false"></label><p class="note">They can upload to and change your archive.org items. They stay on this device.</p>'
      + acts(btn('Back', "archiveStep('account')"), out(A.KEYS, 'Open archive.org'), '<button class="b p"' + (busy ? ' disabled' : '') + '>Check them</button>') + '</form>',
    ready: () => '<p>You\u2019re connected.</p>' + (keys().email ? '<div class="alert">People may see <b>' + esc(keys().email) + '</b> on what you upload.</div>' : '') + acts(btn('Use another account', 'archiveForget()'), btn('Continue', "archiveStep('files')", true)),
    files: () => '<p>This page' + (files.length ? ' and:' : '.') + '</p>' + files.map((f, i) => '<div class="mrow"><span class="u-grow">' + esc(f.name) + '</span>' + btn('Remove', 'archiveDrop(' + i + ')') + '</div>').join('') + '<label class="note">Add files<input type="file" multiple onchange="archiveAdd(this.files)"></label>'
      + acts(btn('Back', "archiveStep('choose')"), btn('Forget my keys', 'archiveForget()'), btn('Upload', "archiveGo('account')", true)),
    checker: () => '<p>First, the checker for personal details. Nothing goes up unchecked.</p><p class="note">It is Microsoft Presidio, free and open source, unchanged. It runs on this computer and sends nothing. About 560 MB to download. It needs Python 3.12 or newer.</p>' + acts(out('https://github.com/data-privacy-stack/presidio', 'See its code'), btn('Install it', 'archiveChecker()', true)),
    press: () => '<p>Your page is ready to be saved.</p><ol class="so-steps"><li>Copy this address.</li><li>Open archive.org, paste it under <b>Save Page Now</b>, and press <b>Save Page</b>.</li><li>Come back here.</li></ol><div class="fu-row"><input class="txt" readonly aria-label="Address" value="' + esc(shown) + '"><button type="button" class="b" onclick="archiveCopy(true)">Copy</button></div>' + acts('<button type="button" class="b" onclick="archiveStop()">Cancel</button>', '<a class="b p" href="https://web.archive.org/save" target="_blank" rel="noopener noreferrer">Open archive.org</a>'),
    done: () => '<p>Saved. It can take a few minutes to show.</p><div class="fu-row"><input class="txt" readonly aria-label="Link" value="' + esc(done) + '">' + btn('Copy', 'archiveCopy()') + '</div>' + acts(out(done, 'Open it'), btn('Close', 'closeM()', true)),
  };
  function draw() { openSheet('<div id="archiveui" data-step="' + step + '"><div class="fh u-mb10"><h2>Save to archive.org</h2><button class="b g u-push" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div>' + (said ? '<div class="alert" role="alert">' + esc(said) + '</div>' : '') + STEPS[step]() + (busy ? '<div class="note" role="status">' + esc(busy) + '\u2026</div>' : '') + '</div>'); }
  const showing = () => !!document.getElementById('archiveui');
  async function work(words, run) { if (busy) return; busy = words; said = ''; draw(); try { await run(); } catch (e) { if (e.code === 'nochecker') step = 'checker'; else if (stopped) stopped = false; else { said = e.message + (e.url ? ' See ' + e.url : ''); if (e.code === 'keys') step = 'keys'; } } busy = ''; if (showing()) draw(); else if (step === 'done') snack('Saved to archive.org', 'See', draw); else if (said) snack(said); }
  window.archiveStep = (s) => { step = s; said = ''; draw(); };
  window.archiveKeys = () => { const k = A.readKeys(document.getElementById('ar-a').value, document.getElementById('ar-s').value); if (k.error) { said = k.error; return draw(); }
    work('Checking', () => keep(k)); };
  /** tried with archive.org, then kept on this device */
  async function keep(k) { const r = await A.checkKeys(k, { fetch: go() }); if (!r.ok) throw new Error(r.why === 'down' ? 'archive.org did not answer. Try again.' : 'archive.org did not accept those keys. Try again.'); state.archive = { access: k.access, secret: k.secret, email: r.email }; await save(); step = 'ready'; }
  window.archiveSignIn = () => work('Sign in in the other window', async () => {
    const r = await host().archiveKeys(); if (!r || r.stopped) return; if (r.error) throw new Error(r.error);
    const k = A.readKeys(r.access, r.secret); if (k.error) throw new Error('That did not work. Paste the keys instead.'); await keep(k);
  });
  window.archiveForget = () => work('Forgetting', async () => { delete state.archive; await save(); files = []; step = 'account'; });
  window.archiveAdd = async (list) => { for (const f of list) files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); draw(); };
  window.archiveDrop = (i) => { files.splice(i, 1); draw(); };
  window.archiveChecker = () => work('Installing. This can take several minutes', async () => { const r = await host().checker(); if (r && r.error) throw new Error(r.error); step = 'choose'; });
  /** shows the page, waits for the person to save it there */
  async function byHand(name, html) {
    stopped = false; const h = host(), r = await h.wayback(name, html); if (!r || r.error) return r; shown = r.address; step = 'press'; busy = 'Waiting for the copy'; if (showing()) draw();
    const got = await h.saved(); shown = ''; step = 'choose'; return got;
  }
  window.archiveStop = () => { stopped = true; host().saved(true); };
  window.archiveCopy = async (address) => { try { await navigator.clipboard.writeText(address ? shown : done); snack('Link copied'); } catch (e) { snack('Select the link and copy it'); } };
  window.archiveGo = (way) => work('Checking for personal details', async () => {
    const page = P.checkedPage(DOC(doc)), say = (t) => { busy = t; if (showing()) draw(); }, account = way === 'account';
    const r = await liveRun((reader) => A.post({ state, scope: 'archive:' + doc, page, files: account ? files : [], keys: account ? keys() : null, wayback: byHand, reader, fetch: go(), onStep: say }), state, save);
    if (!r) { draw(); return; }
    done = r.url; state.archived = { ...state.archived, [doc]: [{ url: r.url, at: Date.now() }, ...((state.archived || {})[doc] || [])].slice(0, 20) }; await save(); step = 'done';
  });
})();
