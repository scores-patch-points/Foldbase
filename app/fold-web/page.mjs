// page.mjs: foldcode.html's screen. What it keeps (projects, the key if asked to) stays in this browser.
import { PROVIDERS, providerFor, listModels, run, zip, goodPath } from './core.mjs';

const $ = (id) => document.getElementById(id);
const KEY = 'foldcode.key', MODEL = 'foldcode.model', LAST = 'foldcode.project';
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
  const p = now, before = { ...p.files };
  const note = (x) => { p.log.push(x); if (p === now) draw(); };
  $('text').value = ''; stopper = new AbortController(); $('send').textContent = 'Stop';
  p.before = null; if (!p.asks.length) p.name = text.slice(0, 40);
  note({ type: 'you', text });
  let reply = '';
  try { reply = await run({ files: p.files, asks: p.asks, text, ...who, model: localStorage.getItem(MODEL), sealKey: p.seal, signal: stopper.signal, onEvent: note }); }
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

async function enter(key, remember) {
  const provider = providerFor(key);
  if (!provider) throw new Error('That does not look like an Anthropic, OpenAI or OpenRouter key.');
  const models = await listModels({ provider, key });
  if (!models.length) throw new Error('That key lists no models.');
  who = { provider, key };
  (remember ? localStorage : sessionStorage).setItem(KEY, key);
  const had = localStorage.getItem(MODEL), first = PROVIDERS[provider].first;
  const model = models.includes(had) ? had : models.includes(first) ? first : '';
  $('model').replaceChildren(...(model ? [] : [new Option('Choose a model', '')]), ...models.map((m) => new Option(m, m, false, m === model)));
  localStorage.setItem(MODEL, model);
  $('door').hidden = true; $('work').hidden = false;
  if (!model) $('menu').showModal();
}

const forget = () => { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); location.reload(); };

async function start() {
  db = await open();
  projects = await done(store().getAll());
  if (!projects.length) { projects = [fresh()]; await keep(projects[0]); }
  await choose(projects.find((p) => p.id === localStorage.getItem(LAST)) || projects[0]);

  $('enter').onclick = async () => {
    $('enter').disabled = true; $('why').textContent = '';
    try { await enter($('key').value.trim(), $('remember').checked); $('key').value = ''; }
    catch (e) { $('why').textContent = e.message; }
    $('enter').disabled = false;
  };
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
  if (held) { try { await enter(held, !!localStorage.getItem(KEY)); return; } catch (e) { $('why').textContent = e.message; } }
  $('door').hidden = false;
}
start().catch((e) => { $('door').hidden = false; $('why').textContent = e.message; });
