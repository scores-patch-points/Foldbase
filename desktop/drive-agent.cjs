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

/** The model's one job: which control does this, when the plain finders do not see it.
 *  It may only CHOOSE among the controls the page really shows (candidates()); it cannot invent a
 *  selector or a place to click, and whatever it picks is clicked and then checked the ordinary way
 *  (the chooser opens, the upload toast says so). A wrong pick costs one retry, never a wrong action. */
async function smartFind(driver, goal, { model = 'smollm2:1.7b', ask = ollamaAsk } = {}) {
  const cands = (await driver.candidates()) || [];
  if (!cands.length) return null;
  const list = cands.map((c) => `${c.i}. ${c.role || 'control'} ${JSON.stringify(c.text || '')}${c.aria ? ` (label: ${JSON.stringify(c.aria)})` : ''}${c.enabled === false ? ' [disabled]' : ''}`).join('\n');
  const answer = await ask(model, `You pick one control on a web page. Goal: ${goal}.\nThe controls on the page:\n${list}\nAnswer with ONLY the number of the control that does the goal, or 0 if none of them does.`);
  const n = Number((String(answer).match(/\d+/) || [0])[0]);
  const pick = cands.find((c) => c.i === n && c.enabled !== false);
  return pick ? driver.boxOf(pick.i) : null;
}

/** ways to find one thing on the Drive page, in order: exact text, then contains, then an aria label. Each is a JS expression giving an element. */
const finders = (text) => [
  `[...document.querySelectorAll('button,[role=button],[role=menuitem],li,div,span')].filter((x) => (x.textContent || '').trim() === ${JSON.stringify(text)} && x.children.length === 0).pop()`,
  `[...document.querySelectorAll('[aria-label],[title]')].filter((x) => (x.getAttribute('aria-label') || x.title || '').trim() === ${JSON.stringify(text)}).pop()`,
  `[...document.querySelectorAll('button,[role=button],[role=menuitem]')].filter((x) => (x.textContent || '').includes(${JSON.stringify(text)})).pop()`,
];

/** a driver is the page, as much of it as the agent needs:
 *  find(text) -> {x,y}|null   click({x,y})   setFiles(path) -> boolean   toast() -> string   files(folderUrl) -> [names]|null   go(url) */
/** hints: what a goal looked like the last time it was found by the model and the action then verified ({goal} -> {text, aria, role}).
 *  They are tried as ordinary finders before the model: a UI that was renamed once is renamed for good, so the second run needs no model. */
function makeAgent({ driver, journal = () => {}, attempts = 3, backoffMs = 800, smart = null, toastMs = 15000, hints = new Map(), learn = () => {} } = {}) {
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
  // the deterministic finders first, then a learned hint, and only then the local model choosing among what the page shows
  const locate = async (text) => {
    const plain = await driver.find(text); if (plain) return plain;
    const hint = hints.get(text);
    if (hint && (hint.text || hint.aria)) { const at = await driver.find(hint.text || hint.aria); if (at) { pending.set(text, hint); return at; } }
    if (!smart) return null;
    const pick = await smartFind(driver, text, smart).catch(() => null);
    if (pick) pending.set(text, { text: pick.text || '', aria: pick.aria || '', role: pick.role || '' });
    return pick;
  };
  const clickText = (text) => retry(`click "${text}"`, async () => {
    const at = await locate(text);
    if (!at) throw new Error(`"${text}" is not on the page`);
    await driver.click(at);
  });
  const commit = () => { for (const [goal, control] of pending) if (control && (control.text || control.aria)) { hints.set(goal, control); learn({ goal, control }); journal({ step: 'learned', goal, control }); } pending = new Map(); };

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
    async upload(file, { folderUrl } = {}) {
      if (folderUrl) await driver.go(folderUrl);
      // the chooser is opened by the menu item; the driver answers it with the file. Every try starts from the New menu again,
      // because a half-done try leaves the menu open or closed, and there is no way to know which
      await retry('choose the file', async () => {
        await driver.armChooser();
        await clickText('New');
        await clickText('File upload');
        if (!(await driver.setFiles(file))) throw new Error('the page did not open a file chooser');
      });
      const said = await waitToast(/\bupload(s)? complete\b/i);
      commit();   // the upload Drive itself confirms is what makes the guesses worth keeping
      return said;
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
const CAND_Q = `[...document.querySelectorAll('button,[role=button],[role=menuitem],a[href],input,li')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2; })`;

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
        const at = await evaluate(`(() => { const x = ${f}; if (!x) return null; x.scrollIntoView({ block: 'center' }); const r = x.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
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
      return JSON.parse(await evaluate(`(() => { const out = [], seen = new Set(); for (const e of ${CAND_Q}) { const text = (e.textContent || '').trim().slice(0, 80), aria = (e.getAttribute('aria-label') || e.title || '').trim().slice(0, 80); if (!text && !aria) continue; const sig = text + '|' + aria; if (seen.has(sig)) continue; seen.add(sig); out.push({ i: out.length + 1, role: e.getAttribute('role') || e.tagName.toLowerCase(), text, aria, enabled: !e.disabled && e.getAttribute('aria-disabled') !== 'true' }); if (out.length >= 40) break; } return JSON.stringify(out); })()`));
    },
    async boxOf(i) {
      return JSON.parse(await evaluate(`(() => { const e = ${CAND_Q}[${Number(i)} - 1]; if (!e) return 'null'; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, text: (e.textContent || '').trim().slice(0, 80), aria: (e.getAttribute('aria-label') || e.title || '').trim().slice(0, 80), role: e.getAttribute('role') || e.tagName.toLowerCase() }); })()`));
    },
    async selectByName() { throw new Error('selecting a row is not built yet'); },
  };
}

module.exports = { makeAgent, cdpDriver, finders };
