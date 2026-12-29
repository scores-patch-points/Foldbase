// automation.mjs: a node-graph automation engine — n8n-shaped but grown from the pharos model. A graph is DATA (nodes + edges),
// so it is saved as entries and replayed; each run is itself an entry (the audit log). Nothing here writes unless a node's ctx does.
//
//   runAutomation(graph, ctx)              -> { results, order }   topo-sorted; each node runs once its inputs resolve
//   NODE_TYPES                              -> the node palette (registry of connectors + transforms + sinks)
//   toRows(value, opts)                     -> { columns, rows }   the ingest primitive: JSON -> table rows
//   parseRss(xml)                           -> { title, description, items }
//
// ctx = { fetch, space, askModel, fs, triggerData, log }. Nodes only use what they name; a deterministic graph needs no model. The `model` node uses ctx.askModel
// when the caller has a model on this device, and otherwise asks a device of the space that serves one (infer.mjs).
// A node's inputs come from upstream edges; its `fields` are its literal parameters (the n8n "parameters" panel).

import { DAFTHUNK_NODES, DAFTHUNK_RUNNERS } from './dafthunk.mjs';
import * as Places from './places.mjs';
import { element, tagsNamed, untagged } from './mime.mjs';
import { parse as parseTable } from './tabular.mjs';

export const NODE_TYPES = {
  files: { label: 'Get files', in: [], out: ['files', 'count'], fields: [['what', 'select', 'uploaded files', Places.WHAT], ['type', 'select', 'any type', Places.TYPES], ['name', 'text', 'only names containing…']] },
  newfile: { label: 'The new file', in: [], out: ['files'], fields: [] },
  readfile: { label: 'Read files', in: ['files'], out: ['rows', 'text'], fields: [] },
  send: { label: 'Send copies to a place', in: ['files'], out: ['sent', 'unchanged', 'failed'], fields: [['place', 'place', 'choose a place']] },
  newrow: { label: 'The new row', in: [], out: ['rows'], fields: [['table', 'table', 'choose a table']] },
  rows: { label: 'Get rows from a table', in: [], out: ['rows', 'columns', 'count'], fields: [['table', 'table', 'choose a table'], ['where', 'column', 'every row'], ['is', 'text', 'is… (when a column is chosen)']] },
  upsert: { label: 'Add or update in a table', in: ['rows'], out: ['added', 'updated', 'skipped'], fields: [['table', 'table', 'choose a table'], ['match', 'column', 'always add new rows']] },
  text: { label: 'Text', in: [], out: ['text'], fields: [['text', 'textarea', 'paste or write…']] },
  http: {
    label: 'HTTP request', in: ['body', 'headers'], out: ['status', 'json', 'body', 'headers'],
    fields: [['url', 'text', 'https://api.example.com/…'], ['method', 'select', 'GET', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']], ['headers', 'textarea', '{"Accept":"application/json"}'], ['auth', 'text', 'Bearer <token> or user:pass'], ['body', 'textarea', '']],
  },
  rss: { label: 'RSS / Atom feed', in: ['url'], out: ['items', 'title', 'description'], fields: [['url', 'text', 'https://example.com/feed.xml']] },
  ics: { label: 'Calendar (.ics URL)', in: ['url'], out: ['events', 'title'], fields: [['url', 'text', 'https://example.com/calendar.ics']] },
  email: { label: 'Email (IMAP/SMTP)', in: ['to', 'subject', 'body'], out: ['messages', 'sent'], fields: [['action', 'select', 'fetch', ['fetch', 'send']], ['server', 'text', 'http://127.0.0.1:8852'], ['folder', 'text', 'INBOX'], ['limit', 'text', '20'], ['to', 'text', 'you@example.com'], ['subject', 'text', ''], ['body', 'textarea', '']] },
  file: { label: 'File (URL or path)', in: ['url', 'bytes'], out: ['bytes', 'name', 'type'], fields: [['url', 'text', 'https://… or ./data.csv'], ['path', 'text', 'local path (headless)']] },
  json: { label: 'Parse JSON', in: ['text'], out: ['data'], fields: [['text', 'textarea', 'or wire text in']] },
  transform: { label: 'Transform rows', in: ['data'], out: ['rows', 'columns'], fields: [['op', 'select', 'flatten', ['flatten', 'pick', 'filter', 'rename']], ['arg', 'text', 'columns/keys to pick, or col=value']] },
  model: { label: 'Ask a model', in: ['prompt', 'system'], out: ['answer', 'model', 'node'], fields: [['prompt', 'textarea', 'what to ask (or wire text in)'], ['system', 'text', 'how it should answer'], ['model', 'text', 'a model name (blank: the one a device offers first)']] },
  store: { label: 'Store to table', in: ['rows', 'columns', 'name'], out: ['tableId', 'count'], fields: [['name', 'text', 'table name'], ['ws', 'text', 'w1'], ['append', 'checkbox', 'append to existing table']] },
  webhook: { label: 'Webhook', in: [], out: ['data'], fields: [] },
  ...DAFTHUNK_NODES,
};

// ---- the ingest primitive: any JSON value -> { columns, rows } ------------------------------------------------
function flattenObject(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flattenObject(v, key, out);
    else if (Array.isArray(v)) out[key] = JSON.stringify(v);
    else out[key] = v;
  }
  return out;
}

const ARRAY_KEYS = ['rows', 'items', 'data', 'results', 'records', 'entries', 'values'];

/** turn any value into table rows. Arrays become rows; objects become a single row; nested objects flatten with dot keys.
 *  A wrapper object like { rows: [...] } / { data: [...] } unwraps to its array. `pick` also projects the rows to those keys. */
export function toRows(value, { pick } = {}) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of ARRAY_KEYS) if (Array.isArray(value[k])) return toRows(value[k], { pick });
    const arrays = Object.entries(value).filter(([, v]) => Array.isArray(v));
    if (arrays.length === 1) return toRows(arrays[0][1], { pick });
  }
  const arr = Array.isArray(value) ? value : value == null ? [] : [value];
  let rows = arr.map((o) => (o && typeof o === 'object' && !Array.isArray(o) ? flattenObject(o) : { value: o }));
  let columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  if (pick) {
    const keep = String(pick).split(',').map((s) => s.trim()).filter(Boolean);
    columns = columns.filter((c) => keep.includes(c));
    rows = rows.map((r) => Object.fromEntries(keep.filter((k) => k in r).map((k) => [k, r[k]])));
  }
  return { columns, rows };
}

// ---- transforms (declarative; no model, no eval) --------------------------------------------------------------
export function transform(data, { op = 'flatten', arg = '' } = {}) {
  if (op === 'flatten') return toRows(data);
  const { columns, rows } = toRows(data);
  if (op === 'pick') return toRows(rows, { pick: arg });
  if (op === 'filter') {
    const [key, ...rest] = String(arg).split(/(!=|>=|<=|=|>|<)/);
    const opSym = rest[0], target = rest.slice(1).join('');
    const kept = rows.filter((r) => {
      const a = r[key], b = target;
      const na = Number(a), nb = Number(b);
      if (opSym === '=') return String(a) === String(b);
      if (opSym === '!=') return String(a) !== String(b);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) { if (opSym === '>') return na > nb; if (opSym === '<') return na < nb; if (opSym === '>=') return na >= nb; if (opSym === '<=') return na <= nb; }
      return false;
    });
    return { columns, rows: kept };
  }
  if (op === 'rename') {
    const map = Object.fromEntries(String(arg).split(',').map((s) => { const [a, b] = s.split('='); return [a.trim(), (b || a).trim()]; }));
    return { columns: columns.map((c) => map[c] || c), rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [map[k] || k, v]))) };
  }
  return { columns, rows };
}

// ---- RSS/Atom (regex-based; no XML dependency) -----------------------------------------------------------------
const small = (s) => s.replace(/[A-Z]+/g, (x) => x.toLowerCase());   // regex-ok: tag names
const inside = (block, name) => { const e = element(block, small(block), name.toLowerCase()); return e ? e.inner : null; };
const OPEN = '<![CDATA[', CLOSE = ']]>';
const uncdata = (s) => { const out = []; let at = 0; for (let i = s.indexOf(OPEN); i >= 0; i = s.indexOf(OPEN, at)) { const end = s.indexOf(CLOSE, i); if (end < 0) break; out.push(s.slice(at, i), s.slice(i + OPEN.length, end)); at = end + CLOSE.length; } return out.join('') + s.slice(at); };
const tag = (block, name) => { const m = inside(block, name); return m !== null ? untagged(uncdata(m)).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : ''; };
const inner = (block, ...names) => { for (const n of names) { const m = inside(block, n); if (m !== null) return m.includes(OPEN) ? uncdata(m) : m.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'); } return ''; };   // regex-ok: XML element, its markup kept
const enclosed = (block) => { const t = [...tagsNamed(block, 'enclosure'), ...tagsNamed(block, 'link')].find((x) => /\btype=["']audio\//i.test(x)) || ''; return ((t.match(/\b(?:url|href)=["']([^"']+)/i) || [])[1] || '').replace(/&amp;/g, '&'); };   // regex-ok: XML attributes
const blocks = (xml, name) => { const out = [], low = small(xml); for (let e = element(xml, low, name); e; e = element(xml, low, name, e.to)) out.push(xml.slice(e.from, e.to)); return out; };

export function parseRss(xml) {
  const title = tag(xml, 'title'), description = tag(xml, 'description');
  const items = [...blocks(xml, 'item'), ...blocks(xml, 'entry')].map((b) => ({
    title: tag(b, 'title'), link: tag(b, 'link') || tagsNamed(b, 'link').map((t) => (t.match(/\shref="([^"]+)"/i) || [])[1]).find(Boolean) || '',
    description: tag(b, 'description') || tag(b, 'summary') || tag(b, 'content'),
    date: tag(b, 'pubDate') || tag(b, 'updated') || tag(b, 'published') || '',
    guid: tag(b, 'guid') || tag(b, 'id') || '',
    content: inner(b, 'content:encoded', 'content', 'description', 'summary'), audio: enclosed(b),
    duration: tag(b, 'itunes:duration'), chapters: tagsNamed(b, 'psc:chapter'), chapterFile: tagsNamed(b, 'podcast:chapters')[0] || '',
  })).filter((i) => i.title || i.link);
  return { title, description, items };
}

// ---- iCalendar (.ics) -----------------------------------------------------------------------------------------
// RFC 5545 folded lines are unfolded first (a line beginning with space/tab continues the previous). VEVENT blocks
// become rows; the property value carries its params (`DTSTART;VALUE=DATE:...` -> we keep the value, not the params).
function unfoldIcs(text) {
  return String(text || '').replace(/\r\n[ \t]/g, '').replace(/\r/g, '');
}
const icsProp = (block, name) => {
  const re = new RegExp('^' + name + '(?:;[^:\\r\\n]*)?:([^\\r\\n]*)$', 'm');
  const m = block.match(re);
  return m ? m[1].replace(/\\n/g, ' ').replace(/\\,/g, ',').replace(/\\\\/g, '\\').trim() : '';
};
export function parseIcs(text) {
  const t = unfoldIcs(text);
  const cal = t.match(/X-WR-CALNAME[^:\r\n]*:([^\r\n]+)/) || t.match(/NAME:([^\r\n]+)/);
  const title = cal ? cal[1].trim() : '';
  const events = [];
  const re = /BEGIN:VEVENT([\s\S]*?)END:VEVENT/g;
  let m;
  while ((m = re.exec(t))) {
    const e = {
      summary: icsProp(m[1], 'SUMMARY'),
      start: icsProp(m[1], 'DTSTART'),
      end: icsProp(m[1], 'DTEND') || icsProp(m[1], 'DUE'),
      location: icsProp(m[1], 'LOCATION'),
      description: icsProp(m[1], 'DESCRIPTION'),
      uid: icsProp(m[1], 'UID'),
    };
    if (e.summary || e.start) events.push(e);
  }
  return { title, events };
}

// ---- connector catalog: mainstream apps as RECIPES (data, not code) ----------------------------------------------
// Each entry is a source node (usually http — the universal connector) plus a `pick` hint (which flattened fields to keep).
// `quick: 'url'` means it is a one-click ingest (the host builds rss/ics -> store from a URL). Adding a recipe drops the
// whole source -> transform -> store chain onto the canvas, so "any integration" is one click and every step is audited.
export const CONNECTORS = [
  // Feeds
  { id: 'rss', cat: 'Feeds', label: 'RSS / Atom feed', note: 'blog, Substack, podcast, YouTube, GitHub releases', quick: 'url', pick: 'title,link,date', node: { type: 'rss', fields: {} } },
  { id: 'ics', cat: 'Feeds', label: 'Calendar (.ics URL)', note: 'Outlook private calendar link, or any public .ics feed', quick: 'url', pick: 'summary,start,end,location', node: { type: 'ics', fields: {} } },
  { id: 'hackernews', cat: 'Feeds', label: 'Hacker News', note: 'stories via the Algolia API (no key)', pick: 'title,url,points,author', node: { type: 'http', fields: { method: 'GET', url: 'https://hn.algolia.com/api/v1/search?query=opencode&tags=story' } } },

  // Dev
  { id: 'github', cat: 'Dev', label: 'GitHub issues', note: 'fine-grained PAT', pick: 'title,state,html_url,user.login', node: { type: 'http', fields: { method: 'GET', url: 'https://api.github.com/repos/{owner}/{repo}/issues', headers: '{"Accept":"application/vnd.github+json"}', auth: 'Bearer <pat>' } } },
  { id: 'jsonplaceholder', cat: 'Dev', label: 'JSONPlaceholder', note: 'fake users/posts for testing (no key)', pick: 'name,email,username', node: { type: 'http', fields: { method: 'GET', url: 'https://jsonplaceholder.typicode.com/users' } } },

  // Finance
  { id: 'coingecko', cat: 'Finance', label: 'Crypto prices', note: 'CoinGecko markets (no key)', pick: 'name,symbol,current_price,market_cap_rank', node: { type: 'http', fields: { method: 'GET', url: 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100' } } },

  // Productivity
  { id: 'notion', cat: 'Productivity', label: 'Notion', note: 'internal integration secret', pick: 'object,id,created_time', node: { type: 'http', fields: { method: 'POST', url: 'https://api.notion.com/v1/search', headers: '{"Notion-Version":"2022-06-28","Content-Type":"application/json"}', auth: 'Bearer <integration-secret>', body: '{}' } } },
  { id: 'airtable', cat: 'Productivity', label: 'Airtable', note: 'personal access token', pick: 'records', node: { type: 'http', fields: { method: 'GET', url: 'https://api.airtable.com/v0/{baseId}/{tableId}', auth: 'Bearer <personal-access-token>' } } },
  { id: 'todoist', cat: 'Productivity', label: 'Todoist', note: 'API token', pick: 'content,due.date,priority,completed', node: { type: 'http', fields: { method: 'GET', url: 'https://api.todoist.com/rest/v2/tasks', auth: 'Bearer <api-token>' } } },

  // Weather
  { id: 'weather', cat: 'Weather', label: 'Weather (Open-Meteo)', note: 'no key needed', pick: 'current_weather.temperature,current_weather.windspeed,current_weather.weathercode', node: { type: 'http', fields: { method: 'GET', url: 'https://api.open-meteo.com/v1/forecast?latitude=40.7&longitude=-74.0&current_weather=true' } } },

  // Comms
  { id: 'email', cat: 'Comms', label: 'Email (IMAP/SMTP)', note: 'service password; server holds the secret', pick: 'from,subject,date', node: { type: 'email', fields: { action: 'fetch' } } },
  { id: 'slack', cat: 'Comms', label: 'Slack webhook', note: 'incoming-webhook URL', pick: '', node: { type: 'http', fields: { method: 'POST', url: 'https://hooks.slack.com/services/<token>', headers: '{"Content-Type":"application/json"}', body: '{"text":"hello"}' } } },
  { id: 'discord', cat: 'Comms', label: 'Discord webhook', note: 'webhook URL', pick: '', node: { type: 'http', fields: { method: 'POST', url: 'https://discord.com/api/webhooks/<id>/<token>', headers: '{"Content-Type":"application/json"}', body: '{"content":"hello"}' } } },
];

// ---- header parsing for the http node --------------------------------------------------------------------------
function parseHeaders(raw, auth) {
  const h = {};
  const add = (k, v) => { if (k && v != null && v !== '') h[k.trim()] = String(v).trim(); };
  if (typeof raw === 'string' && raw.trim()) {
    try { Object.entries(JSON.parse(raw)).forEach(([k, v]) => add(k, v)); }
    catch { for (const line of raw.split('\n')) { const i = line.indexOf(':'); if (i > 0) add(line.slice(0, i), line.slice(i + 1)); } }
  } else if (raw && typeof raw === 'object') Object.entries(raw).forEach(([k, v]) => add(k, v));
  if (auth) { if (/^[^:\s]+:.+/.test(auth)) h.Authorization = 'Basic ' + btoa(auth); else h.Authorization = auth; }
  return h;
}

// ---- tables: read one, or add to and update one, by column NAME --------------------------------------------------
const NOT_WRITABLE = new Set(['formula', 'attach', 'created', 'modified', 'auto', 'lookup', 'rollup', 'link']);   // computed or not plain values
const same = (name) => String(name).trim().toLowerCase();
function tableOf(ctx, id) {
  if (!ctx.space || !ctx.space.materialize) throw new Error('this step needs a space');
  const t = ctx.space.materialize().tables.find((x) => x.id === id);
  if (!t) throw new Error(id ? 'that table is not there any more' : 'choose a table');
  return t;
}
const named = (t, row) => Object.fromEntries(t.columns.map((c) => [c.name, row.v[c.id]]));

// ---- the node runners (one async call per type) ----------------------------------------------------------------
const RUNNERS = {
  files: async ({ fields, ctx }) => { const files = Places.items(ctx.space, { what: fields.what || 'uploaded files', type: fields.type, name: fields.name }); return { files, count: files.length }; },
  newfile: async ({ ctx }) => ({ files: ctx.triggerData && ctx.triggerData.file ? [ctx.triggerData.file] : Places.items(ctx.space, { what: 'uploaded files' }).slice(-1) }),
  readfile: async ({ inputs, ctx }) => {
    const rows = [], texts = [], unread = [];
    for (const f of inputs.files || []) {
      const bytes = Places.bytesOf(ctx.space, f), ext = String(f.name).toLowerCase().split('.').pop();
      if (['csv', 'tsv', 'json', 'jsonl'].includes(ext)) rows.push(...parseTable(bytes, f.name, f.type).rows);
      else if (String(f.type).startsWith('text/') || ['txt', 'md'].includes(ext)) texts.push(new TextDecoder().decode(bytes));
      else unread.push(f.name);
    }
    if (unread.length && !rows.length && !texts.length) throw new Error(`cannot read the text of ${unread.join(', ')}`);
    return { rows, text: texts.join('\n\n') };
  },
  send: async ({ fields, inputs, ctx }) => Places.send(ctx.space, fields.place, inputs.files || [], ctx),
  // the row that set this run off; run by hand, the table's last row stands in, so a person can try it on real data
  newrow: async ({ fields, ctx }) => {
    if (ctx.triggerData && ctx.triggerData.row) return { rows: [ctx.triggerData.row] };
    const t = tableOf(ctx, fields.table);
    return { rows: t.rows.slice(-1).map((r) => named(t, r)) };
  },
  rows: async ({ fields, ctx }) => {
    const t = tableOf(ctx, fields.table);
    const col = fields.where ? t.columns.find((c) => c.id === fields.where) : null;
    if (fields.where && !col) throw new Error('that column is not in this table');
    const rows = t.rows.filter((r) => !col || same(r.v[col.id] ?? '') === same(fields.is ?? '')).map((r) => named(t, r));
    return { rows, columns: t.columns.map((c) => c.name), count: rows.length };
  },
  upsert: async ({ fields, inputs, ctx }) => {
    const t = tableOf(ctx, fields.table);
    const key = fields.match ? t.columns.find((c) => c.id === fields.match) : null;
    if (fields.match && !key) throw new Error('that column is not in this table');
    const incoming = toRows(inputs.rows ?? []).rows;
    const base = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const columns = new Map(t.columns.map((c) => [same(c.name), c])), skipped = new Set();
    const valuesOf = (row) => {
      const v = {};
      for (const [name, value] of Object.entries(row)) {
        let c = columns.get(same(name));
        if (!c) { c = { id: `f${base}${columns.size}`, name, type: 'text' }; ctx.space.append('fld+', { tb: t.id, id: c.id, n: name, t: 'text' }); columns.set(same(name), c); }
        if (NOT_WRITABLE.has(c.type)) skipped.add(c.name); else v[c.id] = value;
      }
      return v;
    };
    const known = new Map();
    if (key) for (const r of t.rows) { const k = same(r.v[key.id] ?? ''); if (k && !known.has(k)) known.set(k, { id: r.id, v: { ...r.v } }); }
    const fresh = []; let updated = 0;
    for (const row of incoming) {
      const v = valuesOf(row), k = key ? same(v[key.id] ?? '') : '';
      const found = k ? known.get(k) : null;
      if (!found) { const added = { id: `r${base}${fresh.length}`, v }; fresh.push(added); if (k) known.set(k, added); continue; }
      const changed = Object.entries(v).filter(([f, value]) => JSON.stringify(found.v[f]) !== JSON.stringify(value));
      if (!changed.length) continue;
      const pending = fresh.includes(found);   // a repeat within this run: fold it into the row not yet written
      for (const [f, value] of changed) { found.v[f] = value; if (!pending) ctx.space.append('cell=', { tb: t.id, rid: found.id, fid: f, v: value }); }
      if (!pending) updated++;
    }
    if (fresh.length) ctx.space.append('rows+', { tb: t.id, rows: fresh, src: { name: ctx.automation || 'automation', by: 'automation' } });
    return { added: fresh.length, updated, skipped: [...skipped] };
  },
  text: async ({ fields }) => ({ text: fields.text || '' }),
  http: async ({ fields, inputs, ctx }) => {
    const url = destination(ctx, inputs.url, fields.url, samePage);
    const method = fields.method || 'GET';
    const headers = parseHeaders(inputs.headers !== undefined ? inputs.headers : fields.headers, fields.auth);
    let body = inputs.body !== undefined ? inputs.body : undefined;
    if (body !== undefined && typeof body !== 'string') body = JSON.stringify(body);
    const res = await (ctx.fetch || fetch)(url, { method, headers, body });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, body: text, headers: Object.fromEntries(res.headers.entries()) };
  },
  rss: async ({ fields, inputs, ctx }) => {
    const url = destination(ctx, inputs.url, fields.url, samePage);
    const text = await (ctx.fetch || fetch)(url).then((r) => r.text());
    const { title, description, items } = parseRss(text);
    return { items, title, description };
  },
  ics: async ({ fields, inputs, ctx }) => {
    const url = destination(ctx, inputs.url, fields.url, samePage);
    const text = await (ctx.fetch || fetch)(url).then((r) => r.text());
    const { title, events } = parseIcs(text);
    return { events, title };
  },
  email: async ({ fields, inputs, ctx }) => {
    const server = String(fields.server || 'http://127.0.0.1:8852').replace(/\/+$/, '');
    const action = fields.action || 'fetch';
    // serve.mjs asks for its key. A browser that was given it sends it by itself (a cookie); a program on that computer gets it from ctx.bridgeToken
    const key = ctx.bridgeToken ? ctx.bridgeToken(server) : '', auth = key ? { authorization: `Bearer ${key}` } : {};
    if (action === 'send') {
      const payload = { to: destination(ctx, inputs.to, fields.to, samePerson), subject: inputs.subject || fields.subject, body: inputs.body || fields.body };
      const r = await (ctx.fetch || fetch)(server + '/mail/send', { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify(payload) });
      if (!r.ok) throw new Error('mail send ' + r.status + (await r.text().catch(() => '')));
      const j = await r.json().catch(() => ({}));
      return { sent: j.sent ?? true };
    }
    const q = '?folder=' + encodeURIComponent(fields.folder || 'INBOX') + '&limit=' + encodeURIComponent(fields.limit || '20');
    const r = await (ctx.fetch || fetch)(server + '/mail/fetch' + q, { headers: auth });
    if (!r.ok) throw new Error('mail fetch ' + r.status + (await r.text().catch(() => '')));
    const j = await r.json();
    return { messages: j.messages || [] };
  },
  file: async ({ fields, inputs, ctx }) => {
    let bytes, name = '', type = '';
    if (inputs.bytes) { bytes = inputs.bytes; }
    else if (inputs.url || fields.url) {
      const url = destination(ctx, inputs.url, fields.url, samePage);
      const r = await (ctx.fetch || fetch)(url); bytes = new Uint8Array(await r.arrayBuffer());
      name = url.split('/').pop().split('?')[0] || ''; type = r.headers.get('content-type') || '';
    } else if (fields.path && ctx.fs && ctx.fs.read) { const r = await ctx.fs.read(fields.path); bytes = r.bytes; name = r.name || fields.path.split('/').pop(); type = r.type || ''; }
    else throw new Error('file node needs a url, bytes input, or a path');
    return { bytes, name, type };
  },
  json: async ({ fields, inputs }) => {
    let v;
    if (inputs.text !== undefined) v = inputs.text; else v = fields.text || '';
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { throw new Error('not valid JSON: ' + e.message); } }
    return { data: v };
  },
  transform: async ({ fields, inputs }) => {
    const { columns, rows } = transform(inputs.data !== undefined ? inputs.data : [], { op: fields.op || 'flatten', arg: fields.arg || '' });
    return { rows, columns };
  },
  // A model on this device if the caller gave one (ctx.askModel); otherwise a device of the space that serves models, asked through the log (infer.mjs).
  // The run's own record (auto-node+) holds the prompt and the answer for every member either way; the second way the request and reply also travel as
  // entries of their own, sealed to the device that runs the model.
  model: async ({ fields, inputs, ctx }) => {
    const prompt = String(inputs.prompt !== undefined ? inputs.prompt : fields.prompt || ''), system = String(inputs.system !== undefined ? inputs.system : fields.system || '');
    if (!prompt) throw new Error('the model node needs something to ask: write it in the node or wire text into it');
    if (ctx.askModel) await (await import('./infer.mjs')).noted('automation', fields.model);
    if (ctx.askModel) return { answer: String(await ctx.askModel(prompt, system, { model: fields.model || '' }) || '').trim(), model: fields.model || '', node: 'this device' };
    if (!ctx.space) throw new Error('the model node needs a space to ask through, or a model on this device');
    const { ask } = await import('./infer.mjs');
    const r = await ask(ctx.space, { door: 'automation', prompt, system, model: String(fields.model || '').trim() });
    return { answer: r.text.trim(), model: r.model, node: r.node };
  },
  store: async ({ fields, inputs, ctx }) => {
    if (!ctx.space || !ctx.space.landTable) throw new Error('store node needs ctx.space.landTable');
    const columns = inputs.columns;
    const rows = inputs.rows || [];
    const name = inputs.name || fields.name || 'Imported';
    const ws = fields.ws || 'w1';
    const key = `store:${ctx.automation || 'auto'}:${ws}:${name}`;
    const r = await ctx.space.landTable({ name, columns, rows, ws, append: !!fields.append, key, by: 'automation' });
    return { tableId: r.tableId, count: r.rows };
  },
  webhook: async ({ ctx }) => ({ data: ctx.triggerData && ctx.triggerData.body !== undefined ? ctx.triggerData.body : (ctx.triggerData || {}) }),
};

Object.assign(RUNNERS, DAFTHUNK_RUNNERS);

/**
 * Where a step sends. In a run nobody is watching (`ctx.unattended`), that is what was typed into the step when it was switched on: what arrives on a wire (a row, a form answer, a model's words) may fill in
 * what is said, and never who it is said to. A run a person starts and watches takes the wire as it comes.
 */
function destination(ctx, wired, set, same) {
  if (wired === undefined || wired === null || wired === '') return set || '';
  if (!ctx.unattended || (set && same(wired, set))) return wired;
  throw new Error(set ? `this runs by itself and is set to send to ${set}, so it will not send to ${String(wired).slice(0, 120)}` : 'this runs by itself, and where it sends would come from its data: type the address into the step');
}
// the path as well as the site: on many sites the path is whose it is (a chat room's webhook, somebody's page). What follows the ? may change.
const samePage = (a, b) => { try { const x = new URL(String(a)), y = new URL(String(b)); return x.origin === y.origin && x.pathname === y.pathname; } catch { return false; } };
const samePerson = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/** run one node. Returns { ok, output, error }. */
export async function runNode(node, inputs, ctx) {
  const type = NODE_TYPES[node.type];
  if (!type) return { ok: false, output: null, error: `unknown node type "${node.type}"` };
  try { return { ok: true, output: await (RUNNERS[node.type] || RUNNERS.text)({ fields: node.fields || {}, inputs, ctx }), error: null }; }
  catch (e) { return { ok: false, output: null, error: String(e && e.message || e) }; }
}

// ---- the runner: topo-sort, resolve inputs from edges, run each once -------------------------------------------
// `job`: something only a device set up for it can do (a program, a signed-in browser). The graph holds a name, never a command; the device that
// runs it supplies ctx.jobs[name] -> { ok, text }. Elsewhere the worker leaves the automation alone.
NODE_TYPES.job = { label: 'Job on a device', in: [], out: ['text'], fields: [['name', 'text', 'its name']] };
RUNNERS.job = async ({ fields, ctx }) => {
  const job = ctx.jobs && ctx.jobs[fields.name];
  if (!job) throw new Error(`no job "${fields.name}" on this device`);
  const r = await job({ space: ctx.space });   // the space: where a job finds what its devices share
  if (r && r.ok === false) throw new Error(r.text || 'the job failed');
  return { text: (r && r.text) || '' };
};

export async function runAutomation(graph, ctx = {}) {
  const nodes = graph.nodes || [];
  const edges = graph.edges || [];
  const results = {}; const order = [];
  // incoming edges per (node, port) -> { from, fromPort }
  const incoming = new Map();
  for (const e of edges) incoming.set(`${e.to}\u0000${e.toPort}`, { from: e.from, fromPort: e.fromPort });

  const pending = new Set(nodes.map((n) => n.id));
  let guard = nodes.length + 1;
  while (pending.size && guard-- > 0) {
    let progressed = false;
    for (const id of [...pending]) {
      const node = nodes.find((n) => n.id === id);
      const inputs = {};
      let ready = true, failed = null;
      for (const port of NODE_TYPES[node.type].in) {
        const src = incoming.get(`${id}\u0000${port}`);
        if (src) { const up = results[src.from]; if (up === undefined) { ready = false; break; } if (!up.ok) failed = src.from; else inputs[port] = up.output[src.fromPort]; }
      }
      if (!ready) continue;
      const r = failed ? { ok: false, output: null, error: `skipped: "${failed}" did not finish` } : await runNode(node, inputs, ctx);
      results[id] = r;
      order.push(id);
      pending.delete(id); progressed = true;
    }
    if (!progressed) break;
  }
  if (pending.size) {
    for (const id of pending) { results[id] = { ok: false, output: null, error: 'unresolved inputs (cycle or missing upstream)' }; order.push(id); }
  }
  const ok = nodes.every((n) => results[n.id] && results[n.id].ok);
  return { results, order, ok };
}

/** the trigger shape a graph may carry (metadata; the host — server or scheduler — acts on it). */
export function triggerOf(graph) {
  const t = graph.trigger || {};
  return { type: t.type || 'manual', cron: t.cron || null, intervalMs: t.intervalMs || null, path: t.path || null, ...t };
}
