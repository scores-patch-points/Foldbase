// search-bridge.mjs: web search for the results page, asked by this computer's server, so that what needs a key or a private address never reaches the page.
//
// A search engine that returns Google's or Bing's results is not something a page can ask: Startpage, DuckDuckGo and Google refuse to be shown in a frame and send nothing a page may read, and the public
// SearXNG servers answer a program with a bot check. Two ways exist that a program may use, and both are set by the person who runs this server, by NAME in its environment (nothing is hand-set here):
//   BRAVE_API_KEY  Brave's own Search API (its own index, not a re-sale of Google's). The key stays here; it is never sent to the page, and never printed.
//   SEARXNG_URL    the address of a SearXNG the person runs or trusts, e.g. http://localhost:8080. SearXNG itself asks Google, Startpage, Brave, DuckDuckGo and others and merges them, and says which answered.
// Startpage has no interface for programs. It is the Browser's default engine (opened as a page in a real Chromium), and stays out of this bridge rather than being scraped.
//
// Not set up is an answer, not a quiet fallback: /search/state says which are, and the page says so and what to set. Nothing is kept here (the page keeps its own copy); no cookie and no referrer go out.
// A search goes out only when the page asks for one, as the one request: the words, to the one engine named by /search/state, and the answer is drawn the same as every other source.

export const ENGINES = {
  brave: {
    name: 'Brave Search', needs: 'BRAVE_API_KEY',
    site: () => 'api.search.brave.com',
    request: (q, env, n) => ({ url: 'https://api.search.brave.com/res/v1/web/search?count=' + n + '&q=' + encodeURIComponent(q), headers: { accept: 'application/json', 'x-subscription-token': env.BRAVE_API_KEY } }),
    rows: (d) => ((d && d.web && d.web.results) || []).map((r) => ({ title: r.title, url: r.url, description: r.description })),
  },
  searxng: {
    name: 'your SearXNG', needs: 'SEARXNG_URL',
    site: (env) => { try { return new URL(env.SEARXNG_URL).host; } catch (e) { return ''; } },
    request: (q, env, n) => ({ url: env.SEARXNG_URL.replace(/\/+$/, '') + '/search?format=json&q=' + encodeURIComponent(q), headers: { accept: 'application/json' } }),   // regex-ok: trailing slashes of an address
    rows: (d) => ((d && d.results) || []).map((r) => ({ title: r.title, url: r.url, description: r.content, engines: Array.isArray(r.engines) ? r.engines.map(String) : [] })),   // `engines`: who answered, as SearXNG names them; it is read for the page's line of sources and not passed on per result
  },
};

const MAX_QUERY = 400;   // typed gap: a hand-set length of words one search may carry
const COUNT = 10;        // typed gap: a hand-set number of results asked for (the page asks for the same number of every source)
const WAIT_MS = 10000;   // typed gap: a hand-set time one search may take before it is given up

const usable = (id, env) => { const e = ENGINES[id], v = env[e.needs]; if (typeof v !== 'string' || !v.trim()) return false; if (id === 'searxng') { try { return /^https?:$/.test(new URL(v).protocol); } catch (x) { return false; } } return true; };   // regex-ok: the scheme of an address

/** the bridge, over `env` (by NAME) and a `fetcher`; both are the real ones unless a test hands in others */
export function makeSearch({ env = process.env, fetcher = (u, i) => fetch(u, i), timeout = WAIT_MS } = {}) {
  const configured = () => Object.keys(ENGINES).filter((id) => usable(id, env));
  return {
    /** which engines this server can ask, never the key or the address itself; `active` is the one a search goes to (the first set, in the order above) */
    status() { const on = configured(); return { engines: Object.entries(ENGINES).map(([id, e]) => ({ id, name: e.name, site: usable(id, env) ? e.site(env) : '', configured: on.includes(id), needs: e.needs })), active: on[0] || null }; },
    async ask(q, id) {
      const text = String(q || '').trim();
      if (!text) throw Object.assign(new Error('nothing to search for'), { code: 'EMPTY' });
      if (text.length > MAX_QUERY) throw Object.assign(new Error('too long to search for'), { code: 'TOO_LONG' });
      const use = id || configured()[0];
      if (!use || !ENGINES[use] || !usable(use, env)) throw Object.assign(new Error('no search engine is set up on this server: set ' + Object.values(ENGINES).map((e) => e.needs).join(' or ')), { code: 'NOT_SET_UP', missing: Object.values(ENGINES).map((e) => e.needs) });
      const e = ENGINES[use], r = e.request(text, env, COUNT), ctl = new AbortController(); let timer;
      try {
        const res = await Promise.race([fetcher(r.url, { headers: { ...r.headers, 'user-agent': 'Foldbase' }, redirect: 'follow', referrerPolicy: 'no-referrer', signal: ctl.signal }), new Promise((_, no) => { timer = setTimeout(() => { ctl.abort(); no(Object.assign(new Error(e.name + ' did not answer within ' + Math.round(timeout / 1000) + ' seconds'), { code: 'UPSTREAM' })); }, timeout); })]);
        if (!res.ok) throw Object.assign(new Error(e.name + ' answered ' + res.status + (res.status === 401 || res.status === 403 ? ' (the key or the address was refused)' : res.status === 429 ? ' (too many searches)' : '')), { code: 'UPSTREAM' });
        let data; try { data = JSON.parse(await res.text()); } catch (x) { throw Object.assign(new Error(e.name + ' did not answer with search results (a SearXNG must allow format=json)'), { code: 'UPSTREAM' }); }
        const rows = e.rows(data).filter((x) => x && typeof x.url === 'string' && /^https?:\/\//i.test(x.url)).slice(0, COUNT);   // regex-ok: the scheme of an address
        return { engine: { id: use, name: e.name, site: e.site(env) }, via: [...new Set(rows.flatMap((x) => x.engines || []))].slice(0, 8), results: rows.map(({ engines, ...x }) => x) };   // who answered is read from the results that are kept
      } catch (x) { throw x.code ? x : Object.assign(new Error(e.name + ' could not be reached: ' + String(x && x.message || x)), { code: 'UPSTREAM' }); }
      finally { clearTimeout(timer); }
    },
  };
}

/** /search/state and /search/web?q=: `say(res, code, body)` is the server's own JSON writer. True when the address was this bridge's. */
export async function searchRoute(req, res, u, search, say) {
  if (u.pathname === '/search/state' && req.method === 'GET') { say(res, 200, search.status()); return true; }
  if (u.pathname !== '/search/web') return false;
  if (req.method !== 'GET') { say(res, 405, { error: 'method' }); return true; }
  try { say(res, 200, await search.ask(u.searchParams.get('q'), u.searchParams.get('engine') || undefined)); }
  catch (e) { say(res, { NOT_SET_UP: 501, EMPTY: 400, TOO_LONG: 413 }[e.code] || 502, { error: String(e.message), ...(e.missing ? { missing: e.missing } : {}) }); }
  return true;
}
