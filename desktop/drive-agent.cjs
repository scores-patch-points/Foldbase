'use strict';
// drive-agent.cjs: writing Foldbase's sealed files into a Google Drive folder by driving the Drive page in the app's
// own Browser. Driving a web UI is the fragile part, so everything that can be made robust is:
//   - content-addressed names, create-only: a retry, or a Drive conflict copy ("name (1)"), is the same bytes under the same name;
//   - a commit record written LAST (the batch index): a half-uploaded batch does not exist;
//   - verify before forget: an old file is trashed only after the new pack was confirmed by Drive itself;
//   - steps are data, each with several ways to find its element (exact text, then contains, then aria), so a small UI
//     change fails one step with a clear reason, not the agent;
//   - every job is retried with backoff, every outcome is journaled, and a job that cannot finish leaves the folder as it was.
// What it does NOT do: it never deletes for good (Drive's trash is the end of it), never runs without a signed-in page,
// and never guesses: a step it cannot see is a failure it reports.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** ask a model on this computer (Ollama) one question, and get its answer as text. Nothing leaves the machine. */
async function ollamaAsk(model, prompt, { fetcher = (...a) => fetch(...a), base = 'http://127.0.0.1:11434' } = {}) {
  const r = await fetcher(`${base}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0 } }) });
  if (!r.ok) throw new Error(`the model answered ${r.status}`);
  const j = await r.json();
  return String(j.response || '');
}

const STOP = new Set(['the', 'a', 'an', 'my', 'to', 'of', 'on', 'in', 'with', 'and', 'or', 'for', 'it', 'this', 'that', 'is', 'from']);
// words in ANY script, by the platform's own word breaker: a list of a-z letters drops every other script, and every goal
// written in one then files under the same empty name ("upload file" and "delete all files" in Chinese became one memory)
const breaker = new Intl.Segmenter(undefined, { granularity: 'word' });
const tokens = (x) => [...breaker.segment(String(x || '').normalize('NFKC').toLowerCase())].filter((s) => s.isWordLike).map((s) => s.segment);
/** the words of a name, for seeing whether two names are about the same thing */
const wordsOf = (x) => new Set(tokens(x).filter((w) => !STOP.has(w) && (w.length > 1 || w.codePointAt(0) > 127)));
/** a concept is the referent: the goal's words, sorted. A goal with no such words is itself, never the empty name */
const conceptOf = (goal) => [...wordsOf(goal)].sort().join('-') || String(goal || '').normalize('NFKC').toLowerCase().trim();
/** how much a control looks like the goal, in words: the whole goal as a phrase first, then each word.
 *  It only orders the list the model reads - it never hides a control from the model. */
function scoreOf(c, goal) {
  const g = String(goal || '').normalize('NFKC').toLowerCase().trim();
  const hay = `${c.text || ''} ${c.aria || ''} ${c.role || ''}`.normalize('NFKC').toLowerCase(), has = new Set(tokens(hay));
  let n = g && hay.includes(g) ? 4 : 0; for (const w of wordsOf(g)) if (has.has(w) || (w.length > 2 && hay.includes(w))) n += 1; return n;
}
function rank(cands, goal, meaning = '') {
  return cands.map((c, k) => ({ c, k, n: Math.max(scoreOf(c, goal), meaning ? scoreOf(c, meaning) : 0) })).sort((a, b) => b.n - a.n || a.k - b.k).map((x) => x.c);
}
const overlap = (a, b) => { const A = wordsOf(a), B = wordsOf(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.min(A.size, B.size); };
/** the one control whose own words are all in what is asked for, if exactly one is closest */
function namedBy(cands, asked) {
  const said = new Set(tokens(asked));
  const full = cands.map((c) => ({ c, words: tokens(c.text || c.aria) })).filter((x) => x.words.length && x.words.every((w) => said.has(w))).sort((a, b) => b.words.length - a.words.length);
  return full.length && !(full[1] && full[1].words.length === full[0].words.length) ? full[0].c : null;
}

/** what a page says it is written in, as a language's name; where it declares none, the model is asked about its labels */
async function pageLanguage(ask, model, tag, labels) {
  try { if (tag) return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag); } catch { /* not a language tag: ask */ }
  return String((await ask(model, `What language are these words written in: ${labels.join(', ')}? Answer with the name of the language only.`, { tokens: 6 })) || '').trim().split('\n')[0];
}
/** The model READING a goal: any language, any spelling, said again in the page's language. It is not shown the page's controls
 *  (shown them, it repeats one back, and the check on its later choice is worth nothing), and it picks nothing here. */
async function readGoal(ask, model, goal, language) {
  const prompt = `Someone typed this request. It may be in any language and may be misspelled.\nRequest: ${goal}\nWrite what they want in ${language}, five words at most. Only the words.`;
  return String((await ask(model, prompt, { tokens: 16 })) || '').trim().split('\n')[0].trim();
}

/** a control is its name AND what it sits inside: "File upload" in a nav bar is not "File upload" in a menu */
const idOf = (c) => { const name = (c && (c.text || c.aria)) || ''; return name && c.where && c.where !== 'page' ? `${name} [in ${c.where}]` : name; };

/** The model's one job: which control does this, when the plain finders do not see it.
 *  It may only CHOOSE among the controls the page really shows (candidates()); it cannot invent a
 *  selector or a place to click, and whatever it picks is clicked and then checked the ordinary way
 *  (the chooser opens, the upload toast says so). A wrong pick costs one retry, never a wrong action. */
async function smartFind(driver, goal, { model = 'gemma2:2b', ask = ollamaAsk, avoid = new Set(), notes = [], meaning = '', careful = true, refused = () => {} } = {}) {
  const all = (await driver.candidates()) || [];
  // what cannot be pressed is not offered: a greyed-out twin of the goal's words only draws the choice away from the live control
  const cands = rank(all.filter((c) => c.enabled !== false && !avoid.has(idOf(c))), goal, meaning).map((c, k) => ({ ...c, n: k + 1 }));   // best fit first, numbered as shown: an old index can never name a stray control
  const ordered = cands.some((c) => scoreOf(c, goal) > 0 || (meaning && scoreOf(c, meaning) > 0));   // said only when true: told that number 1 fits best when nothing fits, a small model presses number 1
  if (!cands.length) return null;
  // the schema first: what kind of page this is, which controls are in a popup over it, and what each one is for.
  // A popup is read first because it covers the page: what it offers is usually the only thing that can be pressed.
  const line = (c) => `${c.n}. ${c.role || 'control'} ${JSON.stringify(c.text || '')}${c.aria ? ` (label: ${JSON.stringify(c.aria)})` : ''}${c.where && c.where !== 'page' ? ` [in: ${c.where}]` : ''}${c.enabled === false ? ' [disabled]' : ''}`;
  // a popup is a whole over the page: what is inside it is the part that can be used, and the rest is behind it
  const dialogs = cands.filter((c) => c.inDialog), onPage = cands.filter((c) => !c.inDialog);
  const schema = [dialogs.length ? `In a popup over the page (it covers the rest; this is what can be pressed):\n${dialogs.map(line).join('\n')}` : '', onPage.length ? `${dialogs.length ? 'Behind the popup' : 'On the page itself'}:\n${onPage.map(line).join('\n')}` : ''].filter(Boolean).join('\n');
  // what it learned by watching pages before is context for the choice, never a control of its own
  const known = notes.length ? `What was learned by watching pages like this before:\n${notes.slice(0, 4).map((x) => '- ' + x).join('\n')}\n` : '';
  const read = meaning && tokens(meaning).join(' ') !== tokens(goal).join(' ') ? ` (it asks for: ${meaning})` : '';
  const answer = await ask(model, `You pick one control on a web page. Goal: ${goal}${read}.\n${known}${schema}\n${ordered ? '(The list is ordered by how much each control looks like the goal, best first.)\n' : ''}A control named "input file" opens the file chooser.\nThe goal may be in any language and may be misspelled: go by what it asks for.\nAnswer with ONLY the number of the control that does the goal, or 0 if none of them does.`);
  const n = Number((String(answer).match(/\d+/) || [0])[0]);
  let pick = cands.find((c) => c.n === n);
  // a small model rarely says "none". So when careful (the default: a real site), and nothing on the page shares a word with the
  // goal as written, its choice must share a word with what the goal was read to mean, or nothing is pressed. The school yard
  // turns this off: there a wrong press costs nothing and finds the steps (a button that opens a menu shares no word)
  const shares = (c, x) => overlap(`${c.text || ''} ${c.aria || ''}`, x) > 0;
  if (pick && careful && meaning && !all.some((c) => shares(c, goal)) && !shares(pick, meaning)) { refused(pick); pick = undefined; }
  if (driver.think) await driver.think(`model: ${goal} -> ${String(answer).trim().slice(0, 8)} ${pick ? JSON.stringify(pick.text || pick.aria) : '(nothing)'}`);
  return pick ? driver.boxOf(pick.i) : null;
}

/** ways to find one thing on the Drive page, in order: exact text, then contains, then an aria label. Each is a JS expression giving an element. */
const finders = (text) => [
  `[...document.querySelectorAll('button,[role=button],[role=menuitem],li,div,span')].filter((x) => (x.textContent || '').trim() === ${JSON.stringify(text)} && x.children.length === 0 && usable(x)).pop()`,
  `[...document.querySelectorAll('[aria-label],[title]')].filter((x) => (x.getAttribute('aria-label') || x.title || '').trim() === ${JSON.stringify(text)} && usable(x)).pop()`,
  `[...document.querySelectorAll('button,[role=button],[role=menuitem]')].filter((x) => (x.textContent || '').includes(${JSON.stringify(text)}) && usable(x)).pop()`,
  // an input has no words of its own: the agent names it by its type ("input file"), and this is what finds that name again
  `[...document.querySelectorAll('input')].filter((x) => 'input ' + (x.type || 'text') === ${JSON.stringify(text)} && usable(x)).pop()`,
];

/** a driver is the page, as much of it as the agent needs:
 *  find(text) -> {x,y}|null   click({x,y})   setFiles(path) -> boolean   toast() -> string   files(folderUrl) -> [names]|null   go(url) */
/** hints: what a goal looked like the last time it was found by the model and the action then verified ({goal} -> {text, aria, role}).
 *  They are tried as ordinary finders before the model: a UI that was renamed once is renamed for good, so the second run needs no model. */
function makeAgent({ driver, journal = () => {}, attempts = 3, backoffMs = 800, smart = null, toastMs = 15000, hints = new Map(), learn = () => {}, negatives = new Map(), reject = () => {}, notes = new Map(), fail = () => {}, choose = null } = {}) {
  const readings = new Map();   // goal -> what it was read to mean, asked once
  const declined = new Set();   // goals the person has said "none of these" to: not asked again
  const retry = async (what, fn) => {
    let why = '';
    for (let i = 1; i <= attempts; i++) {
      try { const out = await fn(); journal({ step: what, attempt: i, ok: true }); return out; }
      catch (e) { why = (e && e.message) || String(e); journal({ step: what, attempt: i, ok: false, why }); if (i < attempts) await sleep(backoffMs * i); }
    }
    throw new Error(`${what} did not finish after ${attempts} tries: ${why}`);
  };

  // what was found by hint or model in this job, kept only if the job then succeeds (a wrong guess teaches nothing)
  let pending = new Map();
  // a figure that changed nothing for a goal: not offered again. Kept in the log across runs (rejects), like the hints.
  const rejected = negatives;
  // a concept is the referent (conceptOf), so "File upload" and "Upload file" are the SAME thing to learn about.
  // The loops: this site's line for the concept first, then the concept itself (learned on any site), and each success writes the site's line.
  const keyOf = async (goal) => ((driver.host ? await driver.host() : '') + ' :: ' + conceptOf(goal));
  const avoidOf = async (goal) => negatives.get(await keyOf(goal)) || new Set();
  // the deterministic finders first, then a learned hint, and only then the local model choosing among what the page shows
  const locate = async (text) => {
    const key = await keyOf(text), avoid = rejected.get(key) || new Set();
    const plain = await driver.find(text); if (plain && !avoid.has(idOf(plain))) return plain;   // a decoy already shown wrong stays wrong
    const hint = hints.get(key) || hints.get(conceptOf(text)) || hints.get(text);   // this site, then the concept anywhere, then the old literal key
    if (hint && (hint.text || hint.aria)) { const at = await driver.find(hint.text || hint.aria); if (at && !avoid.has(idOf(at))) { pending.set(text, hint); return at; } }
    // the goal's own control is not in sight: take the step that led to it before (a menu that had to be opened)
    const before = `${text} step`, step = hints.get(await keyOf(before)) || hints.get(conceptOf(before));
    if (step && (step.text || step.aria)) { const at = await driver.find(step.text || step.aria); if (at && !avoid.has(idOf(at))) return at; }
    // the ordinary matching does most of the work; the model is the last resort
    const open = ((await driver.candidates()) || []).filter((c) => !avoid.has(idOf(c)) && c.enabled !== false);
    if (hint && (hint.text || hint.aria)) {   // the hint's words against the controls: a rename keeps most of the name
      const best = open.map((c) => [c, overlap(hint.text || hint.aria, `${c.text || ''} ${c.aria || ''}`)]).sort((a, b) => b[1] - a[1])[0];
      if (best && best[1] >= 0.5) { pending.set(text, { text: best[0].text, aria: best[0].aria || '' }); return driver.boxOf(best[0].i); }
    }
    const scored = open.map((c) => [c, scoreOf(c, text)]).sort((a, b) => b[1] - a[1]);
    if (scored.length && scored[0][1] >= 2) { const c = scored[0][0]; pending.set(text, { text: c.text || '', aria: c.aria || '', role: c.role || '' }); return driver.boxOf(c.i); }   // the goal's own words already name it - and a verified success teaches it too
    if (!smart) return asked(text, open);
    // nothing matched the goal as written (another language, a typo, other words): read what it asks, then match THAT
    if (!readings.has(text)) {
      const ask = smart.ask || ollamaAsk, model = smart.model || 'gemma2:2b';
      const said = await (async () => readGoal(ask, model, text, await pageLanguage(ask, model, driver.language ? await driver.language() : '', open.map((c) => c.text || c.aria).slice(0, 20))))().catch(() => '');
      readings.set(text, said);
      if (said && driver.think) await driver.think(`reads "${text}" as "${said}"`);
    }
    const meaning = readings.get(text);
    if (meaning) {
      for (const k of [await keyOf(meaning), conceptOf(meaning)]) { const h = hints.get(k); if (h && (h.text || h.aria)) { const at = await driver.find(h.text || h.aria); if (at && !avoid.has(idOf(at))) { pending.set(text, h); return at; } } }
      // and the opening step learned under other words for the same thing (in another language, before the menu is open)
      const way = hints.get(await keyOf(`${meaning} step`)) || hints.get(conceptOf(`${meaning} step`));
      if (way && (way.text || way.aria) && !namedBy(open, meaning)) { const at = await driver.find(way.text || way.aria); if (at && !avoid.has(idOf(at))) return at; }
      const sorted = open.map((c) => [c, scoreOf(c, meaning)]).sort((a, b) => b[1] - a[1]);
      const c = namedBy(open, meaning) || (sorted[0] && sorted[0][1] >= 2 && !(sorted[1] && sorted[1][1] === sorted[0][1]) ? sorted[0][0] : null);
      if (c) { pending.set(text, { text: c.text || '', aria: c.aria || '', role: c.role || '' }); return driver.boxOf(c.i); }
    }
    let turnedDown = null;
    const refused = async (c) => { turnedDown = c; await fail({ goal: await keyOf(text), said: text, reading: meaning, tried: { text: c.text || c.aria || '', where: c.where }, why: 'the model chose it; refused, it shares no word with the goal or its reading' }); };
    const pick = await smartFind(driver, text, { ...smart, avoid, meaning, refused, notes: notes.get(conceptOf(text)) || [] }).catch(async (e) => { await fail({ goal: await keyOf(text), said: text, reading: meaning, why: `the model could not be asked: ${(e && e.message) || e}` }); return null; });
    // with a person there to ask, a guess is offered rather than pressed (in the school yard, careful is off and it explores)
    if (choose && !(pick && smart.careful === false)) return asked(text, open, meaning, pick || turnedDown);
    if (pick) pending.set(text, { text: pick.text || '', aria: pick.aria || '', role: pick.role || '' });
    return pick;
  };
  // ask when unsure: nothing it has seen work, and no control the words name. Up to three are offered, the model's first;
  // what the person picks is pressed and, if the page then does what was asked, learned - so the same words are not asked twice
  const asked = async (text, open, meaning = '', guess = null) => {
    if (!choose || declined.has(text) || !open.length) return null;
    const first = guess && open.find((c) => idOf(c) === idOf(guess));
    const offered = [...new Set([...(first ? [first] : []), ...rank(open, text, meaning)])].slice(0, 3);
    const name = (c) => c.text || c.aria || 'it';
    const said = await choose(text, offered.map(name), { meaning });
    const c = offered.find((x) => name(x) === said);
    if (!c) { declined.add(text); await fail({ goal: await keyOf(text), said: text, reading: meaning || undefined, offered: offered.map(name), why: 'asked; the person said none of these' }); return null; }
    pending.set(text, { text: c.text || '', aria: c.aria || '', role: c.role || '' });
    return driver.boxOf(c.i);
  };
  const clickText = (text) => retry(`click "${text}"`, async () => {
    const at = await locate(text);
    if (!at) throw new Error(`"${text}" is not on the page`);
    if (driver.spotlight) await driver.spotlight(at, `click ${JSON.stringify(text)}`);
    await driver.click(at);
  });
  const commit = async () => { for (const [goal, control] of pending) if (control && (control.text || control.aria)) { const key = await keyOf(goal); hints.set(key, control); learn({ goal: key, concept: conceptOf(goal), control }); journal({ step: 'learned', goal: key, control }); } pending = new Map(); };

  const waitToast = (want, ms = toastMs) => retry(`wait for "${want}"`, async () => {
    for (let t = 0; t < ms; t += 500) {
      const said = String((await driver.toast()) || '');
      if (want.test(said)) return said;
      await sleep(500);
    }
    throw new Error(`Drive did not say ${want}`);
  });

  return {
    /** one file, through the New menu. Resolves when Drive itself says the upload is complete. */
    async upload(file, { folderUrl, verify = 'toast' } = {}) {
      if (folderUrl) await driver.go(folderUrl);
      // the chooser is opened by the menu item; the driver answers it with the file. Every try starts from the New menu again,
      // because a half-done try leaves the menu open or closed, and there is no way to know which
      await retry('choose the file', async () => {
        await driver.armChooser();
        await clickText('New');
        await clickText('File upload');
        if (!(await driver.setFiles(file))) throw new Error('the page did not open a file chooser');
      });
      // the chooser opening proves the pick was right; a site with an upload toast is waited on for the whole upload
      if (verify === 'chooser') { await commit(); return 'the file chooser opened'; }
      const said = await waitToast(/\bupload(s)? complete\b/i);
      await commit();   // the upload the site itself confirms is what makes the guesses worth keeping
      return said;
    },
    /** any page: choose ONE control for a goal and click it, learning the choice only when the click verifies.
     *  verify: { chooser: true } (a file chooser opened - nothing is put into it) or a function(driver) -> boolean. */
    async pick(goal, { verify = null, expect = null } = {}) {
      const ground = () => (driver.ground ? driver.ground() : Promise.resolve(''));
      // what satisfaction will look like, said BEFORE acting: the ground after must satisfy it (a chooser opening counts as done of its own).
      const satisfied = expect || ((after, { before, opened }) => opened || after !== before);
      let way = null;   // a click that changed the ground without finishing: kept as the step, and only if the goal is then reached
      await retry(`pick "${goal}"`, async () => {
        let at = null;
        try {
        if (verify && verify.chooser) await driver.armChooser();
        const before = await ground();
        at = await locate(goal);
        if (!at) throw new Error(`no control for "${goal}"`);
        await driver.click(at);
        const opened = verify && verify.chooser ? await driver.chooserOpened() : false;
        const after = await ground();
        if (!satisfied(after, { before, opened })) {
          pending.delete(goal);   // what did not verify is not what the goal looks like
          const id = idOf(at);
          if (before !== after && id) way = { text: at.text || '', aria: at.aria || '' };
          if (id) {
            const key = await keyOf(goal), set = rejected.get(key) || new Set(); set.add(id); rejected.set(key, set);   // not tried again in this job
            // only a click that changed NOTHING is remembered as wrong: one that changed the ground may be a step on the way (a menu that opens)
            // and never on a hidden page: a click there may not have landed, which says nothing about the control
            if (before === after && !(driver.hidden && await driver.hidden())) reject({ goal: key, control: { text: at.text || at.aria, ...(at.where && at.where !== 'page' ? { where: at.where } : {}) } });
          }
          throw new Error(`clicking ${JSON.stringify(at.text || at.aria || 'it')} did not reach what was expected (the ground ${before === after ? 'did not change' : 'changed, but not as expected'})`);
        }
        if (typeof verify === 'function') { if (!(await verify(driver))) throw new Error('the click did not verify'); }
        } catch (e) {
          // every failed try is kept, whatever is or is not concluded from it: what went wrong teaches more than what went right
          await fail({ goal: await keyOf(goal), said: goal, reading: readings.get(goal) || undefined, ...(at ? { tried: { text: at.text || at.aria || '', where: at.where } } : {}), why: (e && e.message) || String(e) });
          throw e;
        }
      });
      if (way) pending.set(`${goal} step`, way);
      await commit();
      return 'done';
    },
    /** a batch: every part first, the index LAST, so a reader never sees an index for parts that are not there. */
    async commitBatch({ parts, index }) {
      for (const f of parts) await this.upload(f);
      await this.upload(index);   // the commit record
      return { parts: parts.length, index };
    },
    /** a rewrite: the new pack is uploaded and confirmed FIRST; only then are the old files trashed, one by one, each confirmed. */
    async rewrite({ pack, drop = [] }) {
      await this.upload(pack);
      const trashed = [];
      for (const name of drop) {
        await retry(`trash "${name}"`, async () => {
          await driver.selectByName(name);
          await clickText('Move to trash');
          await waitToast(/\bmoved to trash\b/i);
        });
        trashed.push(name);
      }
      return { pack, trashed };
    },
  };
}

// the controls the model may choose among: one query for both candidates() and boxOf(), so an index means the same element in each
const CAND_Q = `[...document.querySelectorAll('button,[role=button],[role=menuitem],a[href],input,li,[onclick]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2; })`;   // [onclick]: a row that acts is a control, whatever tag it is

// how an element reads, where it sits, and whether a person could use it: one definition for finding, listing and boxing,
// so all three name a thing the same way (a wrong click that has no name can never be rejected; a right one, never learned)
const IN_PAGE = `
  // the window that is open: one the page labels as a dialog, or else whatever fixed layer covers the whole view and lies on top
  const openWindow = () => {
    const marked = [...document.querySelectorAll('[role=dialog],dialog[open],[aria-modal=true]')].find(shown);
    if (marked) return marked;
    const covers = (e) => { const s = getComputedStyle(e); if (s.position !== 'fixed' || s.pointerEvents === 'none' || !shown(e)) return false; const r = e.getBoundingClientRect(); return r.left <= 0 && r.top <= 0 && r.right >= document.documentElement.clientWidth && r.bottom >= document.documentElement.clientHeight; };
    const z = (e) => Number(getComputedStyle(e).zIndex) || 0;
    return [...document.body.querySelectorAll('*')].filter(covers).sort((a, b) => z(a) - z(b)).pop() || null;
  };
  const nameOf = (e) => ({ text: ((e.textContent || '').trim() || (e.tagName === 'INPUT' ? 'input ' + (e.type || 'text') : '')).slice(0, 80), aria: (e.getAttribute('aria-label') || e.title || e.placeholder || '').trim().slice(0, 80) });
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && !e.closest('[aria-hidden=true],[inert]') && (e.checkVisibility ? e.checkVisibility({ checkVisibilityCSS: true }) : getComputedStyle(e).visibility !== 'hidden'); };
  const usable = (e) => shown(e) && !e.closest('[disabled],[aria-disabled=true]');
  const whereOf = (e) => { const where = []; for (let a = e; a && a !== document.documentElement; a = a.parentElement) { const r = a.getAttribute && (a.getAttribute('role') || ''); const tag = a.tagName ? a.tagName.toLowerCase() : ''; const w = r === 'dialog' || tag === 'dialog' ? 'dialog' : r === 'menu' || r === 'menubar' ? 'menu' : r === 'navigation' || tag === 'nav' ? 'nav' : r === 'toolbar' ? 'toolbar' : r === 'main' ? 'main' : null; if (w && !where.includes(w)) where.push(w); } return where.join(' < ') || 'page'; };
`;

/** the real driver: the Drive tab's contents, over the debugger (no window needs to be visible) */
function cdpDriver(debuggerApi) {
  const send = (method, params = {}) => debuggerApi.sendCommand(method, params).then((r) => r);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('the page threw: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || '').slice(0, 200));
    return r.result ? r.result.value : undefined;
  };
  let chooser = null;
  debuggerApi.on('message', (_e, method, params) => { if (method === 'Page.fileChooserOpened') chooser = params; });
  return {
    send, evaluate,
    async go(url) { await evaluate(`location.href = ${JSON.stringify(url)}`); await sleep(2500); },
    async find(text) {
      for (const f of finders(text)) {
        const at = await evaluate(`(() => { ${IN_PAGE} const x = ${f}; if (!x) return null; x.scrollIntoView({ block: 'center' }); const r = x.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, ...nameOf(x), where: whereOf(x) }; })()`);
        if (at) return at;
      }
      return null;
    },
    async click({ x, y }) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await sleep(700);
    },
    async armChooser() { chooser = null; await send('Page.setInterceptFileChooserDialog', { enabled: true }); },
    async ground() { return (await this.candidates()).map((c) => `${c.role}:${c.text}|${c.aria}`).join('\n') + '\n' + (await evaluate(`document.body.innerText.length + ':' + document.body.innerText.slice(0, 200)`)); },
    async host() { return evaluate('location.hostname'); },
    async language() { return evaluate("document.documentElement.lang || ''"); },
    async hidden() { return (await evaluate('document.visibilityState')) === 'hidden'; },
    /** what it is doing, said in the page itself, in a corner panel. Only for watching: nothing acts on it. */
    async think(line) {
      await evaluate(`(() => {
        let p = document.getElementById('__fb_think');
        if (!p) { p = document.createElement('div'); p.id = '__fb_think'; p.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;max-width:46vw;max-height:40vh;overflow:auto;background:rgba(0,0,0,.82);color:#cfe;font:11px/1.4 ui-monospace,monospace;padding:8px 10px;border-radius:8px;pointer-events:none;white-space:pre-wrap'; document.documentElement.appendChild(p); }
        p.append(document.createTextNode(${JSON.stringify(String(line).slice(0, 300))} + '\\n')); p.scrollTop = p.scrollHeight;
      })()`);
    },
    /** the cursor: where it is about to act, drawn in the page before it does */
    async spotlight({ x, y }, label = '') {
      await evaluate(`(() => {
        let c = document.getElementById('__fb_cursor');
        if (!c) { c = document.createElement('div'); c.id = '__fb_cursor'; c.style.cssText = 'position:fixed;z-index:2147483647;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:#ff3355cc;box-shadow:0 0 0 3px #ff335555;pointer-events:none;transition:left .25s,top .25s'; document.documentElement.appendChild(c); }
        c.style.left = ${Number(x)} + 'px'; c.style.top = ${Number(y)} + 'px';
        let r = document.getElementById('__fb_ring');
        if (!r) { r = document.createElement('div'); r.id = '__fb_ring'; r.style.cssText = 'position:fixed;z-index:2147483646;border:2px solid #ff3355;border-radius:8px;pointer-events:none;transition:all .25s'; document.documentElement.appendChild(r); }
        r.style.left = (${Number(x)} - 20) + 'px'; r.style.top = (${Number(y)} - 14) + 'px'; r.style.width = '40px'; r.style.height = '28px';
      })()`);
      if (label) await this.think(label);
    },
    async chooserOpened() { for (let t = 0; t < 20 && !chooser; t += 250) await sleep(250); return !!chooser; },   // kept: setFiles can still answer it
    async setFiles(file) {
      for (let t = 0; t < 20 && !chooser; t += 250) await sleep(250);
      if (!chooser) return false;
      await send('DOM.setFileInputFiles', { files: [file], backendNodeId: chooser.backendNodeId });
      chooser = null;
      return true;
    },
    async toast() { return evaluate(`document.body.innerText.split('\\n').filter((x) => /upload|trash/i.test(x)).slice(0, 3).join(' | ')`); },
    async files() { return null; },   // the UI lists lazily and virtually: Drive's own confirmations are what is trusted
    async candidates() {
      // each control is tagged once (data-fb-id) and every later step names it by that tag: a re-counted index drifts when the page changes
      return JSON.parse(await evaluate(`(() => { ${IN_PAGE} document.querySelectorAll('[data-fb-id]').forEach((e) => e.removeAttribute('data-fb-id')); const out = [], seen = new Set(); for (const e of ${CAND_Q}) {
        // what is hidden from a reader (aria-hidden, inert, visibility) is not offered: it is the thing to ignore, not a choice
        if (!shown(e)) continue;
        const { text, aria } = nameOf(e), where = whereOf(e); if (!text && !aria) continue; const sig = text + '|' + aria + '|' + where; if (seen.has(sig)) continue; seen.add(sig); e.setAttribute('data-fb-id', String(out.length + 1));
        // the holonic path: the chain of containers this control is a part of, nearest first ("menu < dialog < page")
        out.push({ i: out.length + 1, role: e.getAttribute('role') || e.tagName.toLowerCase(), text, aria, where, enabled: !e.disabled && e.getAttribute('aria-disabled') !== 'true', inDialog: !!(e.closest('[role=dialog],dialog,[aria-modal=true]')) }); if (out.length >= 40) break; } return JSON.stringify(out); })()`));
    },
    async boxOf(i) {
      return JSON.parse(await evaluate(`(() => { ${IN_PAGE} const e = document.querySelector('[data-fb-id="${Number(i)}"]'); if (!e) return 'null'; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, ...nameOf(e), where: whereOf(e), role: e.getAttribute('role') || e.tagName.toLowerCase() }); })()`));
    },
    async selectByName() { throw new Error('selecting a row is not built yet'); },
    /** the places text can go, each by the name the page gives it */
    async fields() {
      return JSON.parse(await evaluate(`(() => { ${IN_PAGE} document.querySelectorAll('[data-fb-field]').forEach((e) => e.removeAttribute('data-fb-field')); const out = []; for (const e of document.querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]), textarea')) { if (!shown(e) || e.disabled || e.readOnly) continue; const label = (e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].textContent) || e.placeholder || e.name || '').trim().slice(0, 60); if (!label) continue; e.setAttribute('data-fb-field', String(out.length + 1)); out.push({ i: out.length + 1, label }); } return JSON.stringify(out); })()`));
    },
    /** put words in one of them, as typing does (the page hears it the same way) */
    async type(i, text) {
      const there = await evaluate(`(() => { const e = document.querySelector('[data-fb-field="${Number(i)}"]'); if (!e) return false; e.focus(); e.value = ''; return true; })()`);
      if (there) await send('Input.insertText', { text: String(text) });
      return there;
    },
    /** the control that sends the form that is open */
    async submitBox() {
      return JSON.parse(await evaluate(`(() => { ${IN_PAGE} const e = [...document.querySelectorAll('form button:not([type=button]):not([type=reset]), form input[type=submit]')].find(usable); if (!e) return 'null'; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, ...nameOf(e) }); })()`));
    },
    /** every place a value can go in what is open (a dialog if there is one, else the page), of any kind, as it now stands */
    async controls() {
      return JSON.parse(await evaluate(`(() => { ${IN_PAGE} document.querySelectorAll('[data-fb-control]').forEach((e) => e.removeAttribute('data-fb-control')); const root = openWindow() || document.body; const out = [];
        for (const e of root.querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]), textarea, select')) { if (!shown(e) || e.disabled || e.readOnly) continue; const tag = e.tagName.toLowerCase(), type = tag === 'input' ? (e.type || 'text') : tag; const label = (e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].textContent) || e.placeholder || e.name || '').trim().slice(0, 60); if (!label) continue; e.setAttribute('data-fb-control', String(out.length + 1)); const c = { i: out.length + 1, label, type };
          if (type === 'select') { c.options = [...e.options].map((o) => o.textContent.trim()); c.value = c.options[e.selectedIndex]; } else if (type === 'checkbox') c.value = e.checked; else c.value = e.value; if (e.placeholder) c.placeholder = e.placeholder; out.push(c); }
        return JSON.stringify(out); })()`));
    },
    /** give one of them a value, the way the page would hear a person doing it */
    async set(i, value) {
      return evaluate(`(() => { const e = document.querySelector('[data-fb-control="${Number(i)}"]'); if (!e) return false; const v = ${JSON.stringify(value)};
        if (e.type === 'checkbox') { if (!!v !== e.checked) e.click(); return true; }
        if (e.tagName === 'SELECT') { const k = [...e.options].findIndex((o) => o.textContent.trim() === String(v)); if (k < 0) return false; e.selectedIndex = k; } else { e.focus(); e.value = String(v); }
        e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    },
    /** the buttons of what is open, and whether anything is */
    async dialogButtons() {
      return JSON.parse(await evaluate(`(() => { ${IN_PAGE} document.querySelectorAll('[data-fb-button]').forEach((e) => e.removeAttribute('data-fb-button')); const root = openWindow(); if (!root) return '[]'; const out = [], seen = new Set();
        for (const e of root.querySelectorAll('button,[role=button],input[type=submit]')) { if (!usable(e)) continue; const n = nameOf(e), text = n.text || n.aria; if (!text || seen.has(text)) continue; seen.add(text); e.setAttribute('data-fb-button', String(out.length + 1)); out.push({ i: out.length + 1, text }); }
        return JSON.stringify(out); })()`));
    },
    /** is a window still open (a spinner with no buttons is one: it is not a finished save) */
    async windowOpen() { return evaluate(`(() => { ${IN_PAGE} return !!openWindow(); })()`); },
    /** are these words on the page, outside any open window: the sight of what was asked for, not of a window gone */
    async shows(words) { return evaluate(`(() => { ${IN_PAGE} const w = openWindow(); const all = document.body.innerText, inside = w ? w.innerText : ''; const want = ${JSON.stringify(String(words))}.toLocaleLowerCase(); return !!want && all.toLocaleLowerCase().split(want).length > inside.toLocaleLowerCase().split(want).length; })()`); },
    /** the folded or tabbed parts of the open window not yet shown: marked by their state, not by their words */
    async openers() {
      return JSON.parse(await evaluate(`(() => { ${IN_PAGE} document.querySelectorAll('[data-fb-opener]').forEach((e) => e.removeAttribute('data-fb-opener')); const root = openWindow(); if (!root) return '[]'; const out = [];
        const folds = [...root.querySelectorAll('button,[role=button]')].filter((b) => !b.hasAttribute('aria-expanded') && ['▸', '▶', '►', '+'].includes((b.textContent || '').trim()[0]));   // a fold that says so only by its mark
        for (const e of new Set([...root.querySelectorAll('[aria-expanded=false],[role=tab][aria-selected=false]'), ...folds])) { const at = e.matches('button,a,summary,[role=button]') ? e : e.querySelector('button,a,summary') || e; if (!shown(at)) continue; const text = (at.textContent || '').trim(); if (!text) continue; at.setAttribute('data-fb-opener', String(out.length + 1)); out.push({ i: out.length + 1, text }); }
        return JSON.stringify(out); })()`));
    },
    async openerBox(i) {
      return JSON.parse(await evaluate(`(() => { const e = document.querySelector('[data-fb-opener="${Number(i)}"]'); if (!e) return 'null'; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
    },
    /** press Enter in one of the fields: how a list of guests takes a name */
    async enter(i) {
      await evaluate(`(() => { const e = document.querySelector('[data-fb-control="${Number(i)}"]'); if (e) e.focus(); })()`);
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    },
    /** what one box holds now, or null if it is gone */
    async value(i) { return evaluate(`(() => { const e = document.querySelector('[data-fb-control="${Number(i)}"]'); if (!e) return null; if (e.tagName === 'SELECT') return (e.options[e.selectedIndex]?.textContent || '').trim(); return e.type === 'checkbox' ? String(e.checked) : e.value; })()`); },
    async buttonBox(i) {
      return JSON.parse(await evaluate(`(() => { const e = document.querySelector('[data-fb-button="${Number(i)}"]'); if (!e) return 'null'; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, text: (e.textContent || '').trim() }); })()`));
    },
    /** put away what was opened without sending it */
    async dismiss() { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); },
  };
}

/** hints on disk: one JSON line per learned hint, the last line for a goal winning. Reading is strict (a broken line is skipped, not fatal). */
function loadHints(file, fs) {
  const out = new Map();
  let raw = ''; try { raw = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) { if (!line.trim()) continue; try { const x = JSON.parse(line); if (x && x.goal && x.control && !x.rejected) { out.set(x.goal, x.control); out.set(x.concept || conceptOf(String(x.goal).split(' :: ').pop()), x.control); } } catch { /* a half-written line */ } }
  return out;
}
const saveHint = (file, fs, { goal, control }) => fs.appendFileSync(file, JSON.stringify({ goal, control, at: new Date().toISOString() }) + '\n');
/** the rejected lines of the same log: what changed nothing for a goal, read back as a Map of sets */
function loadRejects(file, fs) {
  const out = new Map();
  let raw = ''; try { raw = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) { if (!line.trim()) continue; try { const x = JSON.parse(line); if (x && x.rejected && x.goal && x.control) { const set = out.get(x.goal) || new Set(); set.add(idOf(x.control)); out.set(x.goal, set); } } catch { /* a half-written line */ } }
  return out;
}
/** a failed try, kept for study. It names what was tried as `tried`, never `control`, so no reader of the log (this one or an older one) takes it as something to do or to avoid */
const saveFailure = (file, fs, x) => fs.appendFileSync(file, JSON.stringify({ ...x, failed: true, at: new Date().toISOString() }) + '\n');
const saveReject = (file, fs, { goal, control }) => fs.appendFileSync(file, JSON.stringify({ goal, control, rejected: true, at: new Date().toISOString() }) + '\n');

module.exports = { makeAgent, cdpDriver, finders, idOf, conceptOf, loadHints, saveHint, loadRejects, saveReject, saveFailure };
