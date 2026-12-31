// page.mjs: foldcode.html's screen. What it keeps (projects, the key if asked to) stays in this browser.
import { PROVIDERS, IN_BROWSER, providerFor, listModels, localModels, here, run, zip, goodPath } from './core.mjs';

const $ = (id) => document.getElementById(id);
const KEY = 'foldcode.key', EXTRA = 'foldcode.server', SERVICE = 'foldcode.service', MODEL = 'foldcode.model', LAST = 'foldcode.project';
let who = null, projects = [], now = null, stopper = null, db = null;

const done = (req) => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });
const open = () => { const r = indexedDB.open('foldcode', 1); r.onupgradeneeded = () => r.result.createObjectStore('projects', { keyPath: 'id' }); return done(r); };
const store = () => db.transaction('projects', 'readwrite').objectStore('projects');
const keep = (p) => done(store().put(p));

const fresh = () => ({ id: crypto.randomUUID(), name: `Project ${projects.length + 1}`, files: {}, asks: [], log: [], before: null, seal: crypto.getRandomValues(new Uint8Array(32)) });
async function choose(p) {
  now = p; localStorage.setItem(LAST, p.id);
  $('project').replaceChildren(...projects.map((x) => new Option(x.name, x.id, false, x === p)));
  draw(); if (!$('shown').hidden) preview(); if (!$('list').hidden) listFiles();
}

const el = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; return d; };
const shown = (e) => e.type === 'you' ? el('you', e.text) : e.type === 'say' ? el('', e.text) : e.type === 'bad' ? el('bad', e.text) : el('step' + (e.ok ? '' : ' bad'), `${e.name === 'read_file' ? 'Read' : e.name === 'edit_file' ? 'Edited' : 'Wrote'} ${e.path}${e.ok ? '' : ' (failed)'}`);
function draw() {
  $('log').replaceChildren(...now.log.map(shown));
  if (now.before && !stopper) { const b = document.createElement('button'); b.textContent = 'Undo last change'; b.onclick = async () => { now.files = now.before; now.before = null; await keep(now); draw(); }; $('log').append(b); }
  $('log').scrollTop = $('log').scrollHeight;
}

async function send(e) {
  e.preventDefault();
  if (stopper) return stopper.abort();
  const text = $('text').value.trim();
  if (!text) return;
  if (!localStorage.getItem(MODEL)) return $('menu').showModal();
  const p = now, before = { ...p.files };
  const note = (x) => { p.log.push(x); if (p === now) draw(); };
  $('text').value = ''; stopper = new AbortController(); $('send').textContent = 'Stop';
  p.before = null; if (!p.asks.length) p.name = text.slice(0, 40);
  note({ type: 'you', text });
  let reply = '';
  try { reply = await run({ files: p.files, asks: p.asks, text, ...who, model: localStorage.getItem(MODEL), sealKey: p.seal, signal: stopper.signal, inBrowser, onEvent: note }); }
  catch (err) { note({ type: 'bad', text: stopper.signal.aborted ? 'Stopped.' : err.message }); }
  p.asks.push({ ask: text, reply });
  const changed = Object.keys({ ...before, ...p.files }).some((k) => before[k] !== p.files[k]);
  if (changed) p.before = before;
  stopper = null; $('send').textContent = 'Send';
  await keep(p);
  await choose(now);
}

/** the project's page with the scripts and styles it names put inside it */
function page() {
  const name = 'index.html' in now.files ? 'index.html' : Object.keys(now.files).find((p) => p.endsWith('.html'));
  if (!name) return '<p style="font:16px system-ui;padding:24px;color:#666">No page yet.</p>';
  const doc = new DOMParser().parseFromString(now.files[name], 'text/html');
  const at = (ref) => { const u = new URL(ref, `https://p.invalid/${name}`); return u.host === 'p.invalid' ? now.files[decodeURIComponent(u.pathname.slice(1))] : undefined; };
  for (const s of doc.querySelectorAll('script[src]')) { const t = at(s.getAttribute('src')); if (t === undefined) continue; s.removeAttribute('src'); s.textContent = t.split('</script').join('<\\/script'); }
  for (const l of doc.querySelectorAll('link[rel=stylesheet][href]')) { const t = at(l.getAttribute('href')); if (t === undefined) continue; const s = doc.createElement('style'); s.textContent = t; l.replaceWith(s); }
  return '<!doctype html>' + doc.documentElement.outerHTML;
}
function preview() {
  const view = $('view'), html = page();
  view.onload = () => { view.onload = null; view.contentWindow.postMessage(html, '*'); };
  view.src = './fold-web/preview.html?' + Date.now();
}

function listFiles() {
  const paths = Object.keys(now.files).sort();
  $('files').replaceChildren(...paths.map((p) => {
    const b = document.createElement('button'); b.textContent = p;
    b.onclick = () => { const back = document.createElement('button'); back.textContent = '‹ ' + p; back.onclick = listFiles; const pre = document.createElement('pre'); pre.textContent = now.files[p]; $('files').replaceChildren(back, pre); };
    return b;
  }));
  if (!paths.length) $('files').replaceChildren(el('step', 'No files yet.'));
}

function tab(name) {
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-selected', b.dataset.tab === name);
  for (const id of ['chat', 'shown', 'list']) $(id).hidden = id !== name;
  if (name === 'shown') preview();
  if (name === 'list') listFiles();
}

const service = () => document.querySelector('#service input:checked').value;
function setService(id) {
  if (!PROVIDERS[id]) return;
  document.querySelector(`#service input[value="${id}"]`).checked = true;
  const local = id === 'local';   // each thing keeps its place, so nothing on the screen moves
  $('key').disabled = local; $('key').placeholder = local ? 'No key needed' : 'Paste your API key';
  if (local) $('key').value = '';
  $('tick').classList.toggle('gone', local);
  $('goes').textContent = local ? 'Small models, in this browser or on your computer. Nothing you write leaves.' : `Your key goes only to ${PROVIDERS[id].name}.`;
}

/** the pixel half of the wordmark flickers through its letters and settles; "fold" never does, so the name is always readable */
function scramble() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  [...document.querySelectorAll('#logo use')].forEach((u, i) => {
    const settled = 'code'[i];
    let left = 6 + Math.floor(Math.random() * 8);
    const tick = () => { u.setAttribute('href', `#l-${--left > 0 ? 'code'[Math.floor(Math.random() * 4)] : settled}`); if (left > 0) setTimeout(tick, 75); };
    tick();
  });
}

async function enter(provider, key, remember) {
  const local = provider === 'local';
  if (local) key = '';
  else if (!key) throw new Error('Paste your API key first.');
  const theirs = providerFor(key);
  if (theirs && theirs !== provider) throw new Error(`That key is from ${PROVIDERS[theirs].name}. Pick ${PROVIDERS[theirs].name} above.`);
  const models = local ? await localModels({ extra: localStorage.getItem(EXTRA) || '' }) : (await listModels({ provider, key })).map((id) => ({ id, label: id }));
  if (!models.length) throw new Error('That key lists no models.');
  who = { provider, key };
  if (!local) (remember ? localStorage : sessionStorage).setItem(KEY, key);
  $('forget').textContent = local ? 'Change service' : 'Forget my key';
  $('other').hidden = !local; $('extra').value = localStorage.getItem(EXTRA) || '';
  localStorage.setItem(SERVICE, provider);
  // a local model is never picked for them: the first use of one may be a large download
  const has = (id) => models.some((m) => m.id === id), had = localStorage.getItem(MODEL), first = PROVIDERS[provider].first;
  const model = has(had) ? had : has(first) ? first : '';
  offer(models, model);
  $('door').hidden = true; $('work').hidden = false;
  if (!model) $('menu').showModal();
}

function offer(models, model) {
  const option = (m) => new Option(m.label, m.id, false, m.id === model), groups = new Map();
  for (const m of models.filter((x) => x.group)) {
    if (!groups.has(m.group)) groups.set(m.group, Object.assign(document.createElement('optgroup'), { label: m.group }));
    groups.get(m.group).append(option(m));
  }
  $('model').replaceChildren(...(model ? [] : [new Option('Choose a model', '')]), ...models.filter((m) => !m.group).map(option), ...groups.values());
  localStorage.setItem(MODEL, model);
}

/** the in-browser model: one worker, kept so the model loads once; stopping ends it */
let worker = null;
const status = (text) => { $('status').textContent = text; };
function inBrowser({ repo, messages, signal }) {
  const { revision } = IN_BROWSER.find((m) => m.repo === repo);
  worker ||= new Worker(new URL('./browser-model.mjs', import.meta.url), { type: 'module' });
  return new Promise((ok, no) => {
    const over = (fn, v) => { signal.removeEventListener('abort', stop); status(''); fn(v); };
    const end = (e) => { worker.terminate(); worker = null; over(no, e); };
    const stop = () => end(new Error('Stopped.'));
    signal.addEventListener('abort', stop);
    worker.onerror = () => end(new Error('this browser could not run the model'));
    worker.onmessage = ({ data }) => data.type === 'progress' ? status(data.text) : data.type === 'done' ? over(ok, data.text) : end(new Error(data.text));
    worker.postMessage({ repo, revision, messages, max: 2048 });
  });
}

const forget = () => { localStorage.removeItem(SERVICE); localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); location.reload(); };

async function start() {
  db = await open();
  projects = await done(store().getAll());
  if (!projects.length) { projects = [fresh()]; await keep(projects[0]); }
  await choose(projects.find((p) => p.id === localStorage.getItem(LAST)) || projects[0]);

  $('enter').onclick = async () => {
    $('enter').disabled = true; $('why').textContent = '';
    try { await enter(service(), $('key').value.trim(), $('remember').checked); $('key').value = ''; }
    catch (e) { $('why').textContent = e.message; }
    $('enter').disabled = false;
  };
  for (const r of document.querySelectorAll('#service input')) r.onchange = () => setService(r.value);
  // a key says who made it: pasting one picks its service
  $('key').oninput = () => setService(providerFor($('key').value.trim()));
  $('key').onkeydown = (e) => { if (e.key === 'Enter') $('enter').click(); };
  $('say').onsubmit = send;
  $('project').onchange = () => choose(projects.find((p) => p.id === $('project').value));
  $('more').onclick = () => $('menu').showModal();
  $('close').onclick = () => $('menu').close();
  $('model').onchange = () => localStorage.setItem(MODEL, $('model').value);
  $('new').onclick = async () => { const p = fresh(); projects.push(p); await keep(p); $('menu').close(); tab('chat'); await choose(p); };
  $('drop').onclick = async () => {
    if (stopper || !confirm(`Delete "${now.name}" and its files? This cannot be undone.`)) return;
    await done(store().delete(now.id));
    projects = projects.filter((p) => p !== now);
    if (!projects.length) { projects = [fresh()]; await keep(projects[0]); }
    $('menu').close(); await choose(projects[0]);
  };
  $('forget').onclick = forget;
  $('extra').onchange = async () => {
    const typed = $('extra').value.trim();
    if (typed && !here(typed)) return alert('Give an address on this computer, like http://127.0.0.1:8000');
    localStorage.setItem(EXTRA, typed);
    offer(await localModels({ extra: typed }), localStorage.getItem(MODEL));
  };
  for (const b of document.querySelectorAll('nav button')) b.onclick = () => tab(b.dataset.tab);
  $('add').onclick = () => $('pick').click();
  $('pick').onchange = async () => {
    const skipped = [];
    for (const f of $('pick').files) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (!goodPath(f.name) || bytes.includes(0) || bytes.length > 500_000) { skipped.push(f.name); continue; }
      now.files[f.name] = new TextDecoder().decode(bytes);
    }
    $('pick').value = ''; await keep(now); listFiles();
    if (skipped.length) alert(`Only text files under 500 KB can be added. Left out: ${skipped.join(', ')}`);
  };
  $('save').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([zip(now.files)], { type: 'application/zip' })); a.download = 'foldcode.zip'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  const held = sessionStorage.getItem(KEY) || localStorage.getItem(KEY);
  setService(localStorage.getItem(SERVICE) || (held && providerFor(held)) || 'local');
  if (localStorage.getItem(SERVICE) === 'local') { try { await enter('local', '', false); return; } catch (e) { $('why').textContent = e.message; } }
  else if (held) { try { await enter(localStorage.getItem(SERVICE) || providerFor(held), held, !!localStorage.getItem(KEY)); return; } catch (e) { $('why').textContent = e.message; } }
  $('door').hidden = false; scramble();
}
start().catch((e) => { $('door').hidden = false; $('why').textContent = e.message; });
