'use strict';
// updates.cjs: lets the person see, and ask for, what app/local/update.mjs does. That updater already keeps the copy in this app's data folder at GitHub's main, but only when the app is
// launched, and it says nothing when it cannot (no network, a failed download, a version that did not start): the answer went to update.log and nowhere else.
// This file adds: one call that runs the updater and answers in a line of JSON, the last answer it left in the log, the version in plain words, and a check that repeats while the app is open.
// It does not change how an update is fetched, checked or swapped in; that stays update.mjs's.
// Typed gap: CHECK_EVERY_MS is hand-set, not measured.

const CHECK_EVERY_MS = 30 * 60 * 1000;

function createUpdates({ fs, path, spawn, execPath, dir, now = () => new Date(), asked = () => {} }) {
  const updater = path.join(dir, 'update.mjs');
  const log = path.join(dir, 'update.log');
  const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
  const note = (line) => { try { fs.appendFileSync(log, `${now().toISOString()} ${line}\n`); } catch { /* a log is never a reason to fail */ } };
  // a run from the source has no updater beside it: then there is nothing to check and no menu item to show
  const available = () => fs.existsSync(updater);
  const version = () => read(path.join(dir, 'VERSION'));
  const short = () => version().slice(0, 7);

  /** run the updater once; always answers { status, from, to, why } and records it */
  function check() {
    return new Promise((resolve) => {
      let out = '';
      let done = false;
      const finish = (r) => { if (done) return; done = true; for (const host of Array.isArray(r.asked) ? r.asked : []) asked(String(host)); note(JSON.stringify(r)); resolve(r); };
      let child;
      try { child = spawn(execPath, [updater, dir], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'ignore'] }); }
      catch (e) { return finish({ status: 'failed', why: String((e && e.message) || e).slice(0, 200) }); }
      child.stdout.on('data', (d) => { out += d; });
      child.on('error', (e) => finish({ status: 'failed', why: e.message }));
      child.on('close', () => { try { finish(JSON.parse(out.trim().split('\n').pop())); } catch { finish({ status: 'failed', why: 'the updater did not answer' }); } });
    });
  }

  /** the newest answer in the log, or null */
  function last() {
    const lines = read(log).split('\n').filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      const at = lines[i].indexOf(' ');
      try { const r = JSON.parse(lines[i].slice(at + 1)); if (r && typeof r.status === 'string') return { at: lines[i].slice(0, at), ...r }; } catch { /* a line that is not an answer */ }
    }
    return null;
  }

  /** what to tell the person, in words; `restart` says whether a new copy is waiting for a restart */
  function say(r) {
    const to = r.to ? r.to.slice(0, 7) : short();
    switch (r.status) {
      case 'current': return { restart: false, text: `Foldbase is up to date (${to}).` };
      case 'updated': return { restart: true, text: `Foldbase was updated to ${to}. Restart to use it.` };
      case 'offline': return { restart: false, text: `Could not reach GitHub, so Foldbase is still on ${short()}. ${r.why || ''}`.trim() };
      case 'skipped': return { restart: false, text: `Foldbase is on ${short()}. ${r.why || 'The newest version did not start last time.'}` };
      case 'busy': return { restart: false, text: 'Another update is running. Try again in a minute.' };
      default: return { restart: false, text: `The update failed, so Foldbase is still on ${short()}. ${r.why || ''}`.trim() };
    }
  }

  /** repeat the check while the app is open; `onUpdated` runs only when a new copy was put in place */
  function every(onUpdated, ms = CHECK_EVERY_MS) {
    const timer = setInterval(async () => { const r = await check(); if (r.status === 'updated') onUpdated(r); }, ms);
    if (timer.unref) timer.unref();
    return () => clearInterval(timer);
  }

  // the copy on the disk may be newer than the one running: this app's own look, the menu's "Later", or the launcher pressed again while the app was open
  const started = version();
  const waiting = () => { const now = version(); return !!now && now !== started; };

  /** Always on the newest copy, with no button to press: look now and then and when the person comes back, and start again on a new copy once nobody is at the window (`away()`: for how long, 0 while they
   *  are) and nothing would be lost (`safe(ms)`: asked of the page and of every open tab). Until then it waits, for as long as that takes. */
  function keep({ away, safe, restart, lookMs = 10 * 60 * 1000, tryMs = 60 * 1000, awayMs = 2000 }) {
    let looked = Date.now(), trying = false, over = false;
    const go = async () => {
      if (over || trying || !waiting() || away() < awayMs) return; trying = true;
      try { if (await safe(away()) && away() >= awayMs && !over) { over = true; restart(); } } catch { /* a page that does not answer: asked again */ } finally { trying = false; }
    };
    const look = async () => { looked = Date.now(); if (!waiting()) await check(); await go(); };
    const timers = [setInterval(look, lookMs), setInterval(go, tryMs)]; for (const t of timers) if (t.unref) t.unref();
    return { look, again: () => { over = false; }, left: () => setTimeout(go, awayMs + 50), back: () => (Date.now() - looked < 5 * 60 * 1000 ? null : look()), stop: () => { over = true; timers.forEach(clearInterval); } };
  }

  return { available, version, short, check, last, say, every, waiting, keep };
}

/** Electron itself, and what starts this app, come only with a new download: is the one running a whole number behind what this copy of the code was made for? */
const oldShell = (running, wanted) => { const n = (v) => parseInt(String(v || '').replace(/^[^0-9]*/, ''), 10); return n(running) < n(wanted); };   // regex-ok: a version number

/** run in a tab's page, apart from its scripts: is something typed there, or being typed? */
const TYPED = `(()=>{const a=document.activeElement;return [...document.querySelectorAll('input,textarea')].some((x)=>!/^(checkbox|radio|hidden|button|submit|range|color|search)$/.test(x.type)&&!x.readOnly&&x.value!==x.defaultValue)||!!(a&&a.isContentEditable);})()`;
/** run in Foldbase's own page (index.html): would a restart lose anything, or ask for a password too soon? A page still on its way in has neither function: then it waits */
const PAGE_SAFE = (ms) => `(()=>{if(typeof updateSafe!=='function'||typeof askedAgain!=='function')return false;const w=askedAgain();return ${Math.round(ms)}>=w&&updateSafe(${Math.round(ms)});})()`;

module.exports = { createUpdates, CHECK_EVERY_MS, oldShell, TYPED, PAGE_SAFE };
