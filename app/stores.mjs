// stores.mjs: app stores other people keep, read where they are kept, and where each app in them works.
//
// Nothing of a store is copied into Foldbase: a list is fetched by this device from GitHub when its store is opened (Umbrel's app list has no licence and
// Runtipi's is GPL-3.0; both may be read, neither is ours to pass on). Nothing is fetched before that.
//
// Where an app works is said with the evidence for it, never guessed:
//   checked   the files its latest release offers, a web app manifest on its own site, or being in a store whose every app runs on a server
//   said      its author's own GitHub topics: anybody may write any topic, so this is shown as said, not as so
//   (none)    not known
//
// GitHub answers a device that is not signed in 60 times an hour, and 10 searches a minute; raw files are not counted in that. So a list costs one
// call, an app's own details one more, and only when it is opened.

export const PLACES = [
  { id: 'browser', name: 'Browser' }, { id: 'android', name: 'Android' }, { id: 'iphone', name: 'iPhone' },
  { id: 'mac', name: 'Mac' }, { id: 'windows', name: 'Windows' }, { id: 'linux', name: 'Linux' }, { id: 'server', name: 'Needs a computer' },
  { id: 'desktop', name: 'Needs the desktop app' }, { id: 'none', name: 'Not in Foldbase yet' },
];
export const placeName = (id) => (PLACES.find((p) => p.id === id) || {}).name || id;

const RAW = 'https://raw.githubusercontent.com/', API = 'https://api.github.com/';
/** kind: `list` a folder of apps in one repo; `search` repos with a topic; `tools` named here one by one */
export const STORES = [
  { id: 'here', name: 'Runs here', icon: 'play', kind: 'tools', site: '' },
  { id: 'web', name: 'Web apps', icon: 'globe', kind: 'search', topic: 'pwa', site: 'https://github.com/topics/pwa' },
  { id: 'komi', name: 'Komi', icon: 'device-mobile', kind: 'search', topic: '', places: true, site: 'https://www.komistore.app' },
  { id: 'umbrel', name: 'Umbrel', icon: 'cloud', kind: 'list', repo: 'getumbrel/umbrel-apps', branch: 'master', site: 'https://apps.umbrel.com' },
  { id: 'casaos', name: 'CasaOS', icon: 'house', kind: 'list', repo: 'IceWhaleTech/CasaOS-AppStore', branch: 'main', site: 'https://casaos.zimaspace.com' },
  { id: 'runtipi', name: 'Runtipi', icon: 'hard-drives', kind: 'list', repo: 'runtipi/runtipi-appstore', branch: 'master', site: 'https://runtipi.io/docs/apps-available' },
  { id: 'pinokio', name: 'Pinokio', icon: 'sparkle', kind: 'search', topic: 'pinokio', site: 'https://pinokio.co' },
  { id: 'run', name: 'Run a repo', icon: 'code', kind: 'tools', site: '' },
];
export const storeOf = (id) => STORES.find((s) => s.id === id) || null;

const on = (place, sure, why) => ({ place, sure, why });
const ON_A_SERVER = (store) => [on('server', true, 'Every app in ' + store + ' runs in Docker on a computer that stays on')];

// ---- the stores' own files ----
/** the value of a key at one depth of a YAML file: what these two stores' files need of YAML, and no more. A block or a nested value reads as '' */
export function yamlValue(text, key, depth = 0) {
  const lead = ' '.repeat(depth) + key + ':';
  for (const line of String(text).split('\n')) {
    if (!line.startsWith(lead)) continue;
    let v = line.slice(lead.length).trim(); const q = v[0];
    if (q === '"' || q === "'") { const end = v.indexOf(q, 1); return end > 0 ? v.slice(1, end) : v.slice(1); }
    const note = v.indexOf(' #'); if (note >= 0) v = v.slice(0, note).trim();
    return v[0] === '|' || v[0] === '>' ? '' : v;
  }
  return '';
}
/** the lines under a key, as they stand */
function yamlUnder(text, key, depth = 0) {
  const L = String(text).split('\n'), i = L.findIndex((l) => l.startsWith(' '.repeat(depth) + key + ':')); if (i < 0) return '';
  const out = []; for (const l of L.slice(i + 1)) { if (l.trim() && l.length - l.trimStart().length <= depth) break; out.push(l); }
  return out.join('\n');
}
const web = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : ''; } catch { return ''; } };

export const READ = {
  umbrel: { path: (p) => { const [a, f, more] = p.split('/'); return f === 'umbrel-app.yml' && !more ? a : null; }, file: (id) => id + '/umbrel-app.yml', compose: (id) => id + '/docker-compose.yml',
    app: (id, t) => ({ id, name: yamlValue(t, 'name') || id, line: yamlValue(t, 'tagline'), icon: 'https://getumbrel.github.io/umbrel-apps-gallery/' + encodeURIComponent(id) + '/icon.svg',
      site: web(yamlValue(t, 'website')), source: web(yamlValue(t, 'repo')), version: yamlValue(t, 'version'), page: 'https://apps.umbrel.com/app/' + encodeURIComponent(id), runs: ON_A_SERVER('Umbrel') }) },
  casaos: { path: (p) => { const [a, id, f, more] = p.split('/'); return a === 'Apps' && f === 'docker-compose.yml' && !more ? id : null; }, file: (id) => 'Apps/' + id + '/docker-compose.yml',
    app: (id, t) => { const x = yamlUnder(t, 'x-casaos'), words = (k) => yamlValue(yamlUnder(x, k, 2), 'en_US', 4) || yamlValue(yamlUnder(x, k, 2), 'en_us', 4);
      return { id, name: words('title') || id, line: words('tagline'), icon: web(yamlValue(x, 'icon', 2)), site: web(yamlValue(x, 'website', 2)), source: web(yamlValue(x, 'repo', 2)), version: yamlValue(x, 'version', 2), page: '', runs: ON_A_SERVER('CasaOS') }; } },
  runtipi: { path: (p) => { const [a, id, f, more] = p.split('/'); return a === 'apps' && f === 'config.json' && !more ? id : null; }, file: (id) => 'apps/' + id + '/config.json',
    app: (id, t) => { let c = {}; try { c = JSON.parse(t) || {}; } catch { /* named by its folder */ }
      return { id, name: String(c.name || id), line: String(c.short_desc || ''), icon: RAW + 'runtipi/runtipi-appstore/master/apps/' + encodeURIComponent(id) + '/metadata/logo.jpg', site: web(c.website), source: web(c.source), version: String(c.version || ''), page: '',
        gone: c.available === false || !!c.deprecated, runs: ON_A_SERVER('Runtipi') }; } },
};

// ---- where an app works ----
const ENDINGS = [['.apk', 'android'], ['.ipa', 'iphone'], ['.dmg', 'mac'], ['.pkg', 'mac'], ['.exe', 'windows'], ['.msi', 'windows'], ['.msix', 'windows'], ['.appimage', 'linux'], ['.deb', 'linux'], ['.rpm', 'linux'], ['.flatpak', 'linux'], ['.snap', 'linux']];
/** what a release's files install on: by their endings only. An archive (.zip, .tar.gz) may be anything, so it says nothing. */
export function runsByFiles(names) {
  const out = []; for (const n of names || []) { const e = ENDINGS.find(([x]) => String(n).toLowerCase().endsWith(x)); if (e && !out.some((r) => r.place === e[1])) out.push(on(e[1], true, n)); }
  return out;
}
const TOPICS = { pwa: 'browser', 'progressive-web-app': 'browser', android: 'android', 'android-app': 'android', ios: 'iphone', 'ios-app': 'iphone', macos: 'mac', 'macos-app': 'mac', windows: 'windows', 'windows-app': 'windows', linux: 'linux', 'linux-app': 'linux', 'self-hosted': 'server', selfhosted: 'server' };
/** the topic most authors use for each place */
const SAID_BY = { browser: 'pwa', android: 'android', iphone: 'ios', mac: 'macos', windows: 'windows', linux: 'linux' };
export function runsByTopics(topics) {
  const out = []; for (const t of topics || []) { const p = TOPICS[t]; if (p && !out.some((r) => r.place === p)) out.push(on(p, false, 'Its author says so')); }
  return out;
}
/** two readings as one: what was checked stands over what was only said */
export function joinRuns(...all) {
  const m = new Map(); for (const r of all.flat()) { const had = m.get(r.place); if (!had || (r.sure && !had.sure)) m.set(r.place, r); }
  return PLACES.map((p) => m.get(p.id)).filter(Boolean);
}
/** does a page say it can be installed from the browser: a <link rel="manifest"> in it */
export function hasManifest(html) {
  for (const m of String(html).matchAll(/<link\b[^>]*>/gi)) if (/\brel\s*=\s*["']?manifest\b/i.test(m[0])) return true;   // regex-ok: markup, not language
  return false;
}
/** this device: which place it is. An iPad says it is a Mac, and is told apart by its touch screen. */
export function thisPlace({ userAgent = '', maxTouchPoints = 0 } = {}) {
  const has = (x) => userAgent.includes(x);
  return has('Android') ? 'android' : has('iPhone') || has('iPad') || (has('Macintosh') && maxTouchPoints > 1) ? 'iphone' : has('Macintosh') ? 'mac' : has('Windows') ? 'windows' : has('Linux') ? 'linux' : '';
}
/** can it be used on this device: 'yes', 'said', 'server' (from here, once a server runs it), 'no' (it works elsewhere only), or '' (not known) */
export function worksHere(runs, here) {
  const mine = (runs || []).filter((r) => r.place === here || r.place === 'browser');
  if (mine.some((r) => r.sure)) return 'yes'; if (mine.length) return 'said'; if ((runs || []).some((r) => r.place === 'server')) return 'server';
  return (runs || []).some((r) => r.sure) ? 'no' : '';
}

export function fromRepo(r) {
  return { id: r.full_name, name: r.name, line: r.description || '', icon: (r.owner && web(r.owner.avatar_url)) || '', site: web(r.homepage), source: web(r.html_url), page: '', stars: r.stargazers_count || 0,
    licence: r.license && r.license.spdx_id !== 'NOASSERTION' ? r.license.spdx_id : '', repo: r.full_name, runs: runsByTopics(r.topics) };
}

/** programs that take any repo and run it: each runs on a computer, by its own instructions */
const computer = (why) => ['mac', 'windows', 'linux'].map((p) => on(p, true, why));
export const TOOLS = [
  { id: 'reporun2', name: 'RepoRun2', line: 'Builds and starts a GitHub repo in Docker', source: 'https://github.com/Shikhar-2005/RepoRun2', site: '', licence: '', runs: computer('Its README asks for Docker Desktop and Node.js 20') },
  { id: 'executionagent', name: 'ExecutionAgent', line: 'Sets a repo up in Docker and runs its tests', source: 'https://github.com/sola-st/ExecutionAgent', site: '', licence: '', runs: computer('Its README asks for Docker, Python and a model key') },
];

/** apps that were run inside Foldbase (apprun.mjs) in a real browser and drew themselves with no error. Only what was seen to run is put here */
const here = (repo, name, line, licence) => ({ id: repo, repo, name, line, licence, icon: '', site: '', page: '', source: 'https://github.com/' + repo, runs: [on('browser', true, 'Runs inside Foldbase')] });
export const HERE = [here('gabrielecirulli/2048', '2048', 'Join the numbers', 'MIT'), here('Hextris/hextris', 'Hextris', 'Catch the falling blocks', 'GPL-3.0'), here('jakearchibald/svgomg', 'SVGOMG', 'Make SVG pictures smaller', 'MIT'), here('piskelapp/piskel', 'Piskel', 'Draw pixel pictures', 'Apache-2.0')];
export const LISTS = { run: TOOLS, here: HERE };

// ---- fetching ----
/** `get` is fetch, handed in. A refusal says what to do about it. */
export function reader(get, { now = Date.now, plan = null } = {}) {
  const kept = new Map();
  const ask = async (url, as) => {
    if (kept.has(url)) return kept.get(url);
    const p = (async () => {
      const r = await get(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (r.status === 403 || r.status === 429) { const at = Number(r.headers.get('x-ratelimit-reset')) * 1000, m = at > now() ? Math.ceil((at - now()) / 60000) : 0; throw new Error('GitHub is busy. Try again ' + (m ? 'in ' + m + (m === 1 ? ' minute.' : ' minutes.') : 'later.')); }
      if (r.status === 404) return null; if (!r.ok) throw new Error('No answer (' + r.status + ').');
      return as === 'json' ? r.json() : r.text();
    })();
    kept.set(url, p); p.catch(() => kept.delete(url)); return p;   // a failure is not kept: the next look asks again
  };
  const api = {
    /** the ids in a store of kind `list` */
    async ids(store) { const s = storeOf(store), t = await ask(API + 'repos/' + s.repo + '/git/trees/' + s.branch + '?recursive=1', 'json'); return ((t && t.tree) || []).map((x) => READ[store].path(x.path)).filter(Boolean); },
    async app(store, id) { const s = storeOf(store), R = READ[store], file = (f) => ask(RAW + s.repo + '/' + s.branch + '/' + f.split('/').map(encodeURIComponent).join('/'), 'text'), [t, c] = await Promise.all([file(R.file(id)), R.compose ? file(R.compose(id)) : null]); if (t == null) return null;
      const a = { store, ...R.app(id, t) }; if (!c || !plan) return a; const tree = await ask(API + 'repos/' + s.repo + '/git/trees/' + s.branch + '?recursive=1', 'json'), own = ((tree && tree.tree) || []).filter((x) => x.type !== 'tree' && x.path.startsWith(id + '/')).map((x) => ({ name: x.path.slice(id.length + 1), sha: x.sha })), scripts = {};
      await Promise.all(own.filter((x) => (plan.reads || []).includes(x.name)).map(async (x) => { const text = await file(id + '/' + x.name); if (text != null) scripts[x.name] = { text, sha: x.sha }; })); const r = plan(id, c, t, { beside: own.map((x) => x.name), scripts });
      return r.plan ? { ...a, box: true, runs: [on('desktop', true, 'Foldbase on a computer sets it up and runs it, shut in')] } : { ...a, runs: [on('none', true, 'Foldbase cannot run it: ' + r.why)] }; },
    async search(store, words = '', place = '') {
      const s = storeOf(store), q = [words.trim(), s.topic && 'topic:' + s.topic, s.places && 'topic:' + (SAID_BY[place] || 'android'), 'archived:false'].filter(Boolean).join(' ');
      const r = await ask(API + 'search/repositories?per_page=50&sort=stars&q=' + encodeURIComponent(q), 'json'); return ((r && r.items) || []).map((x) => ({ store, ...fromRepo(x) }));
    },
    /** what is checked only when an app is opened: its latest release's files, and its own site where that lets a page read it */
    async look(app) {
      if (!app.repo) return app;
      const [rel, page] = await Promise.all([ask(API + 'repos/' + app.repo + '/releases/latest', 'json'), app.site ? ask(app.site, 'text').catch(() => null) : null]);
      const files = ((rel && rel.assets) || []).map((a) => ({ name: a.name, url: web(a.browser_download_url), size: a.size }));
      return { ...app, version: (rel && rel.tag_name) || '', files, runs: joinRuns(app.runs, runsByFiles(files.map((f) => f.name)), page && hasManifest(page) ? [on('browser', true, 'Its site can be installed from the browser')] : []) };
    },
  };
  return api;
}
