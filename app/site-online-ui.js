// site-online-ui.js: "Put it online" on the Website page: the way in for somebody who has never used GitHub. The screens are here. What is done on GitHub
// is setup/github-site.mjs, and once it has been done the connection is an ordinary one: publishing, the domain and taking down are site-publish-ui.js.
//
// The person does the things that are theirs: sign up, show they are not a robot, confirm their email, and approve once on GitHub's page and bring the
// code back. The words on these screens are for them, so what GitHub calls things is left out; its own words for a failure are behind "Details".
// The code is kept where site-publish-ui.js keeps one that was typed in: this device's secrets (engine.mjs hostingSecret), never the space.
'use strict';
(function () {
  let G = null, loading = null;
  const load = () => loading || (loading = Promise.all([import('./setup/github-site.mjs'), import('./site-publish.mjs')]).then(([g, p]) => (G = { ...g, P: p }), (e) => { loading = null; throw e; }));
  const readState = async (space = ENGINE) => G.P.readState(await space.hostingSecret());
  const told = () => { if (window.sitePublishReload) sitePublishReload(); render(); };   // the rest of the Website page reads what is kept again

  // screen: '' when no dialog is wanted. run: the one putting-online that may be going. own: the place the person is making themselves.
  // name: the place a screen is about. again: they have been through this before, and only the approval ran out.
  const SO = { screen: '', step: '', own: '', name: '', address: '', hadSite: false, login: '', detail: '', back: '', run: null, watch: null };
  const STEPS = [['account', 'Finding your account'], ['place', 'Making room for your website'], ['pages', 'Putting your pages there'], ['on', 'Switching it on'], ['wait', 'Waiting for GitHub to show it. This takes a minute or two']];

  const pretty = (address) => { try { const u = new URL(address), p = u.host + decodeURIComponent(u.pathname); return p.endsWith('/') ? p.slice(0, -1) : p; } catch (e) { return String(address); } };
  const outside = (url) => { window.open(url, '_blank', 'noopener,noreferrer'); };   // the person's own browser (the desktop app's window hands it there)

  /* ---- on the Website page, above everything: one button until there is a website, and then its address ---- */
  const button = (label, call, main) => '<button type="button" class="b' + (main ? ' p' : '') + '" onclick="siteOnline.' + call + '">' + label + '</button>';
  function card(site) {
    if (ENGINE.mirror || (typeof ENGINE.owner === 'function' && ENGINE.owner().here === false)) return '';
    if (SO.run) return '<div class="so-card">' + button('Putting it online…', 'show()', true) + '</div>';
    const here = window.sitePublishHere ? sitePublishHere() : null;   // null while what this device keeps is still being read
    if (!here) return '';
    if (here.address) return '<div class="so-card"><a class="so-addr" href="' + esc(here.address) + '" target="_blank" rel="noopener noreferrer">' + ic('globe') + '<span>' + esc(pretty(here.address)) + '</span></a></div>';
    if (here.kinds.length || !site.pages.length) return '';
    return '<div class="so-card">' + button('Put it online', 'put()', true) + '</div>';
  }

  /* ---- the dialog ---- */
  const frame = (title, body, foot) => '<div class="sodlg" data-screen="' + SO.screen + '"><div class="fh"><b>' + esc(title) + '</b><button type="button" class="b g" aria-label="Close" onclick="closeM()">&times;</button></div>' +
    body + '<div class="alert" id="so-say" role="alert" hidden></div>' + (foot ? '<div class="sofoot">' + foot + '</div>' : '') + '</div>';
  const say = (text) => { const e = document.getElementById('so-say'); if (e) { e.textContent = text; e.hidden = !text; } };
  const paste = '<span class="so-paste"><input id="so-code" class="txt" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Code" aria-label="The code from GitHub" oninput="siteOnline.typed(this.value)">' + button('Paste', 'paste()') + '</span>';
  const choose = (word) => '<span class="so-pic" aria-hidden="true"><span><i></i><u></u></span><span class="on"><i></i>' + word + '</span><span><i></i><u></u></span></span>';
  const details = () => (SO.detail ? '<details class="so-more"><summary>Details</summary><p class="note">' + esc(SO.detail) + '</p></details>' : '');
  const address = () => '<p class="so-url"><a href="' + esc(SO.address) + '" target="_blank" rel="noopener noreferrer">' + esc(pretty(SO.address)) + '</a></p>';
  const oops = (title, text) => frame(title, '<p>' + text + '</p>' + details(), button('Close', 'close()') + button('Try again', 'retry()', true));
  const takeBack = () => 'It stays on this device, and you can <a href="' + esc(G ? G.keysPage : '') + '" target="_blank" rel="noopener noreferrer">take it back</a> whenever you like.';
  const approveSteps = (first, choice) => '<ol class="so-steps">' + first + '<li>Press <b>Open GitHub</b>.</li><li>' + choice + '</li><li>Press the green button at the bottom, and the green one after it.</li><li>Press the copy button next to the long code.</li><li>Paste the code here.' + paste + '</li></ol>';

  const SCREENS = {
    start: () => frame('Put your website online', '<p>It goes in a free GitHub account of your own.</p>',
      button('I have an account', "go('narrow')") + button('Get a free account', "go('signup')", true)),
    signup: () => frame('Get a free account', '<p>GitHub will ask you for:</p><ol class="so-steps"><li>Your email and a password</li><li>A name. Everyone will see it: your website’s address will be <b>name</b>.github.io/website</li><li>To show you’re not a robot</li><li>The code it emails you</li></ol>',
      button('Back', "go('start')") + button('Open GitHub', 'signup()', true)),
    // a new account has nothing else in it, so the approval can cover all of it and Foldbase can make the place itself
    allow: () => frame('Let Foldbase put it there',
      approveSteps('', 'Choose <b>All</b>.' + choose('All')) +
      '<details class="so-more"><summary>What this allows</summary><p class="note">For ' + (G ? G.KEY_DAYS : 90) + ' days the code can do nearly anything with what is in your GitHub account, deleting included. In a new account that is this website and nothing else. Foldbase uses it for this website only. ' + takeBack() + '</p>' + button('I keep other work on GitHub', "go('narrow')") + '</details>',
      button('Back', "go('start')") + button('Open GitHub', 'approve()', true)),
    // somebody who already has an account may have work in it, so the approval covers one empty place that they make, and nothing else of theirs
    narrow: () => frame('Let Foldbase put it there',
      approveSteps('<li>Press <b>Make room</b>, then the green button on GitHub.</li>', 'Choose <b>Only select</b>, and pick <b>website</b> in the list under it.' + choose('Only select')) +
      '<details class="so-more"><summary>What this allows</summary><p class="note">For ' + (G ? G.KEY_DAYS : 90) + ' days the code can change your website and nothing else of yours on GitHub. ' + takeBack() + '</p>' + button('My GitHub account is empty', "go('allow')") + '</details>',
      button('Back', "go('start')") + button('Make room', 'room()') + button('Open GitHub', 'approve()', true)),
    again: () => frame('Let Foldbase in again',
      '<p>GitHub asks for this every so often.</p>' + approveSteps('', 'Choose <b>Only select</b>, and pick <b>' + esc(SO.name) + '</b> in the list under it.' + choose('Only select')),
      button('Open GitHub', 'approve()', true)),
    work: () => {
      const now = STEPS.findIndex((s) => s[0] === SO.step);
      return frame('Putting it online', '<ul class="so-work">' + STEPS.map(([id, words], i) => '<li data-step="' + id + '" class="' + (i < now ? 'done' : i === now ? 'now' : 'todo') + '">' + words + '</li>').join('') + '</ul>', button('Close', 'close()'));
    },
    live: () => frame('Your website is online', address() + (SO.hadSite ? '<p class="note">You already had a website at ' + esc(SO.login.toLowerCase()) + '.github.io. It hasn’t been touched.</p>' : ''),
      button('Copy the address', 'copy()') + button('Open it', 'open()', true)),
    slow: () => frame('Almost there', '<p>Your pages are with GitHub, and it is still putting them up. A new account can take a while.</p>' + address(),
      button('Close', 'close()') + button('Check again', 'check()', true)),
    failed: () => oops('GitHub couldn’t put it up', 'If your account is new, look in your email for a message from GitHub asking you to confirm your address. Then try again.'),
    which: () => frame('Is this the same website?', '<p>You already have one you made with Foldbase, called <b>' + esc(SO.name) + '</b>.</p>',
      button('No, make another', 'another()') + button('Yes, update that one', 'same()', true)),
    denied: () => frame('GitHub didn’t let Foldbase in', '<p>Check two things:</p><ul class="so-steps"><li>The right choice was made on GitHub’s page.</li><li>Your email is confirmed. GitHub sent you a message about it.</li></ul>' + details(),
      (SO.name ? button('Make room myself', "go('make')") : '') + button('Do the GitHub step again', 'redo()', true)),
    make: () => frame('One press on GitHub', '<ol class="so-steps"><li>Press <b>Open GitHub</b>. The name there should say <b>' + esc(SO.name) + '</b>.</li><li>Press the green button at the bottom.</li><li>Come back. Foldbase carries on by itself.</li></ol>',
      button('Back', "go('denied')") + button('Open GitHub', 'make()', true)),
    badkey: () => frame('That code didn’t work', '<p>Copy the whole code, or get a new one from GitHub.</p>', button('Try again', 'redo()', true)),
    waiting: () => frame('One thing first', '<p>Press <b>Make room</b>, then the green button on GitHub. Then paste the code again.</p>', button('Back', 'redo()', true)),
    taken: () => frame('That one is in use', '<p>There are other things at <b>' + esc(SO.name) + '</b>, or it isn’t public. Foldbase won’t touch it.</p>' + details(), button('Back', 'redo()')),
    account: () => frame('That’s a different account', '<p>Your website is with <b>' + esc(SO.name) + '</b> on GitHub. Sign in there as ' + esc(SO.name) + ', and get the code again.</p>', button('Try again', 'redo()', true)),
    nowhere: () => frame('No room for another', '<p>Your GitHub account already uses the names Foldbase would give a website. Nothing was changed.</p>', button('Close', 'close()')),
    offline: () => oops('No connection', 'Check that you are online. Nothing is lost.'),
    busy: () => oops('GitHub is busy', 'Try again in a few minutes.'),
    down: () => oops('GitHub isn’t answering', 'Try again in a few minutes. Nothing is lost.'),
    moved: () => oops('Something else changed it just now', 'Your website was changed somewhere else while this was going. Try again.'),
    nothing: () => frame('Nothing to put online yet', '<p>Make a page public first.</p>', button('Close', 'close()')),
    leak: () => frame('Not put online', '<p>One of your public pages has the code from GitHub written in it. Take it out of the page first.</p>', button('Close', 'close()')),
    other: () => oops('That didn’t work', 'You can try again. Nothing else in your GitHub account was touched.'),
  };

  // the dialog is redrawn only while it is ours: something else opened in the meantime is not replaced by a step finishing
  const showing = () => !!document.querySelector('#modal.on #sheet > .sodlg');
  function draw() {
    openCenter(SCREENS[SO.screen]());
    window.KEEP_CLOSE = closed;
  }
  function go(screen, more = {}) {
    Object.assign(SO, { detail: '' }, more, { screen });
    if (screen !== 'make') unwatch();
    if (screen === 'narrow' || screen === 'allow' || screen === 'again') SO.back = screen;
    if (screen === 'narrow') SO.own = 'website';
    if (screen === 'start' || screen === 'allow' || screen === 'again') SO.own = '';
    draw();
    render();
  }
  function closed() { SO.screen = ''; unwatch(); render(); }
  function unwatch() { clearInterval(SO.watch); SO.watch = null; }

  /* ---- doing it ---- */
  let key = '';   // the code that was brought back, held here only until there is a connection that keeps it: after that Disconnect has to be able to forget it
  async function run({ use = '', fresh = false, quiet = false } = {}) {
    if (SO.run || !key) return;
    if (typeof UNSAVED !== 'undefined' && UNSAVED && !(await keepNow())) return;   // somewhere to keep the code first
    if (ENGINE.branch && ENGINE.branch.open !== 'main') { snack('Go back to the main version of your space first.'); return; }
    if (SO.run) return;
    const me = SO.run = { stop: false }, space = ENGINE;
    if (!quiet) go('work', { step: 'account', name: '' });
    const end = (screen, more = {}) => {
      SO.run = null;
      if (SO.screen && showing()) go(screen, more);
      else if (screen === 'live') snack('Your website is online', 'Open', () => outside(more.address));
      else snack('Your website isn’t online yet', 'See why', () => go(screen, more));
      told();
    };
    try {
      await load();
      const state = await readState(space);
      const out = await liveRun((judge) => G.putOnline({
        judge, key, state, save: (s) => space.keepHostingSecret(JSON.stringify(s)), entries: LOG, who: typeof ENGINE.owner === 'function' ? ENGINE.owner() : undefined, own: use || fresh ? '' : SO.own, use, fresh,
        onStep: (step) => {
          if (me.stop || space !== ENGINE) throw new G.Refused('stopped');
          SO.step = step;
          if (quiet && step === 'pages') { quiet = false; go('work', { step }); }
          else if (!quiet && SO.screen === 'work' && showing()) draw();
        },
      }), state, (s) => space.keepHostingSecret(JSON.stringify(s)));
      if (!out) { SO.run = null; return closeM(); }
      key = ''; SO.own = ''; SO.step = 'wait';
      if (SO.screen === 'work' && showing()) draw();
      told();
      const pace = window.EODB_GITHUB_WAIT || {};   // a test waits less; nothing else is taken from it
      const w = await G.waitLive({ state, address: out.address, everyMs: pace.everyMs, forMs: pace.forMs, stopped: () => me.stop || space !== ENGINE });
      if (w.why === 'stopped') { SO.run = null; return; }
      end(w.live ? 'live' : w.why === 'failed' ? 'failed' : 'slow', { address: out.address, hadSite: out.hadSite, login: out.login });
    } catch (e) {
      const kind = e && e.kind, detail = e && e.said ? e.said + (e.status ? ' (' + e.status + ')' : '') : '';
      if (kind === 'stopped' || (quiet && kind === 'waiting')) { SO.run = null; return; }   // or: still waiting for their press on GitHub
      if (kind === 'key') { key = ''; return end('badkey'); }
      const about = kind && (kind !== 'denied' || e.step === 'place') ? e.name || '' : '';   // "make room myself" is offered only where making room is what was refused
      end(kind && SCREENS[kind] ? kind : 'other', { name: about, detail: detail || (kind ? '' : String((e && e.message) || e)) });
    }
  }

  function take(text) {
    const found = G && G.readKey(text);
    if (!found) return false;
    key = found;
    run();
    return true;
  }

  window.siteOnline = {
    card,
    go,
    screens: SCREENS,   // read by test/github-site.test.mjs, which holds every screen to the words a person may be shown
    show() { go(SO.run ? 'work' : SO.screen || 'work'); },
    close() { closeM(); },
    async put() {
      if (SO.run) return go('work');
      try { await load(); } catch (e) { snack('This didn’t load. Check that you are online.'); return; }
      if (!key) key = (await readState()).making?.token || '';   // cut off last time, by a closed tab: it finishes with the code it had
      if (key) return run();
      go('start');
    },
    /** the approval ran out, on a website that was put online from here */
    async again() {
      try { await load(); } catch (e) { snack('This didn’t load. Check that you are online.'); return; }
      const conf = (await readState()).hosts.github;
      key = '';
      go('again', { name: conf ? conf.repo : 'website' });
    },
    async retry() {
      if (!key) { const conf = (await readState()).hosts.github; key = (conf && conf.auto && conf.token) || ''; }   // GitHub could not build it: it is connected already
      if (key) return run();
      this.redo();
    },
    redo() { go(SO.back || 'start'); },
    same() { run({ use: SO.name }); },
    another() { run({ fresh: true }); },
    signup() { outside(G.signupPage); go('allow'); },
    room() { outside(G.newPlacePage('website')); },
    approve() { outside(G.keyPage([...crypto.getRandomValues(new Uint8Array(2))].map((x) => x.toString(16).padStart(2, '0')).join(''))); },
    make() {
      outside(G.newPlacePage(SO.name));
      SO.own = SO.name;
      unwatch();
      SO.watch = setInterval(() => { if (SO.screen !== 'make' || !showing()) return unwatch(); run({ quiet: true }); }, (window.EODB_GITHUB_WAIT || {}).everyMs || 4000);   // typed, not measured: how often it looks for the place
    },
    typed(value) {
      say('');
      if (!take(value) && String(value).trim().length > 25) say('That isn’t the code. Press the copy button on GitHub, then paste.');
    },
    async paste() {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch (e) { /* not allowed here: they paste into the box */ }
      if (text && take(text)) return;
      say(text ? 'That isn’t the code. Press the copy button on GitHub, then try again.' : 'Press in the box and paste it there.');
      document.getElementById('so-code')?.focus();
    },
    open() { outside(SO.address); },
    async copy() {
      try { await navigator.clipboard.writeText(SO.address); snack('Copied'); } catch (e) { snack(pretty(SO.address)); }
    },
    async check() {
      try { await load(); } catch (e) { return; }
      const state = await readState();
      if (await G.P.liveAt(SO.address, state) === 'live') { if (showing()) go('live'); else snack('Your website is online', 'Open', () => outside(SO.address)); }
      else if (showing()) say('Not up yet. Try again in a minute.');
      told();
    },
  };
})();
