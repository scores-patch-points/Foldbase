// source-rest.mjs: any service that lists records as JSON, described in a few lines, as a source for ingest.mjs.
//
//   {
//     "name": "My CRM", "base": "https://api.example.com/v1",
//     "headers": { "authorization": "Bearer ${MYCRM_TOKEN}" },          // ${NAME} is read from the environment, never from this file
//     "datasets": [ { "name": "Contacts", "path": "/contacts?limit=100",
//                     "records": "data.items",        // where the list is in the answer ("" if the answer is the list)
//                     "id": "id", "primary": "name",
//                     "next": "meta.next",            // where the next page's address or cursor is; nothing there ends the list
//                     "param": "cursor" } ]           // the query name to send a cursor under; leave out if `next` is a whole address
//   }
const at = (obj, path) => (path ? String(path).split('.').reduce((v, k) => (v === null || v === undefined ? v : v[k]), obj) : obj);

export function rest(describe, { env = process.env, fetcher = (...a) => fetch(...a), everyMs = 0, waitMs = 10_000, tries = 5 } = {}) {
  const base = new URL(describe.base);
  const filled = (v) => String(v).split('${').map((part, i) => {
    if (!i) return part;
    const end = part.indexOf('}'), name = part.slice(0, end);
    if (end < 0 || env[name] === undefined) throw new Error(`set ${name} in the environment`);
    return env[name] + part.slice(end + 1);
  }).join('');
  const headers = Object.fromEntries(Object.entries(describe.headers || {}).map(([k, v]) => [k, filled(v)]));
  async function call(url) {
    if (url.origin !== base.origin) throw new Error(`the service pointed somewhere else (${url.origin}): not followed, so the key is not sent there`);
    for (let n = 1; ; n++) {
      if (everyMs) await new Promise((r) => setTimeout(r, everyMs));
      const r = await fetcher(url.href, { headers });
      if (r.ok) return r.text();
      if ((r.status === 429 || r.status >= 500) && n < tries) { await new Promise((res) => setTimeout(res, waitMs)); continue; }
      throw new Error(`${describe.name}: error ${r.status}`);
    }
  }
  return {
    kind: 'rest', id: describe.name.toLowerCase().split(' ').join('-'), name: describe.name,
    async datasets() {
      const out = [];
      for (const d of describe.datasets) {
        const raw = [], records = new Map(), types = new Map(), visited = new Set();
        let url = new URL(describe.base.replace(/\/+$/, '') + d.path);   // regex-ok: trailing slashes of an address
        while (url) {
          if (visited.has(url.href)) throw new Error(`${d.name}: the same page was given twice`);
          visited.add(url.href);
          const text = await call(url), answer = JSON.parse(text), list = at(answer, d.records);
          if (!Array.isArray(list)) throw new Error(`${d.name}: there is no list at "${d.records}"`);
          raw.push(text);
          for (const r of list) {
            const id = String(at(r, d.id || 'id') ?? '');
            if (!id) throw new Error(`${d.name}: a record has no "${d.id || 'id'}"`);
            records.set(id, { id, values: r });
            for (const [k, v] of Object.entries(r)) {
              if (v === null) continue;
              const t = typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'checkbox' : typeof v === 'string' ? 'text' : 'json';
              types.set(k, types.has(k) && types.get(k) !== t ? 'json' : t);
            }
          }
          const next = d.next ? at(answer, d.next) : null;
          if (!next || !list.length) url = null;
          else if (d.param) { url = new URL(url); url.searchParams.set(d.param, next); }
          else url = new URL(next, url);
        }
        out.push({ id: d.name.toLowerCase().split(' ').join('-'), name: d.name, primary: d.primary || d.id || 'id', fields: [...types].map(([id, type]) => ({ id, name: id, type })), records: [...records.values()], raw });
      }
      return out;
    },
    async download() { throw new Error('this description has no files'); },
  };
}
