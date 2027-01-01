// box-plan.mjs: what a store's app needs in order to run in containers, read from its own files. Nothing is run here: the page and the computer that runs it (box-run.mjs) read the same plan.
//
// WHAT IS TAKEN. Every image named by what it is (a sha256), its own folder, its own private network, one page to show. WHAT IS NOT, and is said: an app that wants the computer's own network, devices, files,
// other programs or Docker itself, one that needs a second app, or one whose store runs scripts of its own beside it. Anything in the file that is not known here is a no, never passed over.
import yaml from './vendor/js-yaml/js-yaml.mjs';

const KEEP = new Set(['image', 'environment', 'command', 'entrypoint', 'user', 'volumes', 'healthcheck', 'init', 'shm_size', 'working_dir', 'tmpfs', 'hostname', 'stop_signal', 'stop_grace_period', 'read_only', 'cap_drop', 'depends_on']);
const PASS = new Set(['restart', 'container_name', 'logging', 'labels', 'expose', 'platform', 'pull_policy', 'mem_limit', 'cpu_shares', 'tty', 'stdin_open', 'security_opt', 'ulimits']);   // ours instead, or of no weight here
const SAYS = { ports: 'it opens ports to the network', network_mode: 'it wants this computer\u2019s own network', networks: 'it joins other networks', privileged: 'it wants full rights over this computer', cap_add: 'it wants extra rights over this computer',
  devices: 'it wants this computer\u2019s devices', device_cgroup_rules: 'it wants this computer\u2019s devices', extra_hosts: 'it wants to reach this computer', sysctls: 'it changes this computer\u2019s settings' };
export const ID = /^[a-z0-9][a-z0-9-]{0,40}$/, SERVICE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,60}$/, IMAGE = /^[a-z0-9][a-z0-9._\/:-]*@sha256:[0-9a-f]{64}$/i;   // regex-ok: names and image addresses, formats
const no = (why) => { throw new Error(why); };

/** ${NAME}, ${NAME:-else}, $NAME and $$, as compose reads them. A name nobody here knows is a no */
export function fill(s, vars) {
  return String(s).replace(/\$(?:\$|\{([A-Za-z_]\w*)(?:(:?-)([^}]*))?\}|([A-Za-z_]\w*))/g, (all, a, dash, other, b) => {   // regex-ok: compose's own notation
    if (all === '$$') return '$'; const k = a || b, v = vars[k]; if (v !== undefined && !(dash === ':-' && v === '')) return v; if (dash) return other; return no('it needs \u201C' + k + '\u201D from its store');
  });
}
/** a command line as its words, as a shell would cut it, with nothing else of a shell */
export function words(s) {
  const out = []; let w = null, q = ''; const t = String(s);
  for (let i = 0; i < t.length; i++) { const c = t[i];
    if (q) { if (c === q) q = ''; else if (c === '\\' && q === '"' && '"\\$`'.includes(t[i + 1] || '')) w += t[++i]; else w += c; }
    else if (c === '"' || c === "'") { q = c; w ??= ''; } else if (c === '\\' && i + 1 < t.length) w = (w ?? '') + t[++i]; else if (/\s/.test(c)) { if (w !== null) out.push(w); w = null; } else w = (w ?? '') + c; }   // regex-ok: white space between words of a command
  if (q) no('its command cannot be read'); if (w !== null) out.push(w); return out;
}
const listOf = (x, vars) => (x == null ? null : Array.isArray(x) ? x.map((y) => fill(y, vars)) : words(fill(x, vars)));
const envOf = (e, vars) => (Array.isArray(e) ? e.map((x) => fill(x, vars)) : Object.entries(e || {}).filter(([, v]) => v !== null).map(([k, v]) => k + '=' + fill(v, vars))).map((x) => (x.includes('=') ? x : no('it needs \u201C' + x + '\u201D from its store')));
const secs = (v) => { const t = String(v); let n = 0, m; const re = /(\d+(?:\.\d+)?)(ms|us|h|m|s)/g; while ((m = re.exec(t))) n += Number(m[1]) * { h: 3600, m: 60, s: 1, ms: 0.001, us: 1e-6 }[m[2]]; return n || Number(t) || 0; };   // regex-ok: compose's way to write a length of time

/** a folder of the app's own, as a path inside its folder; anything else is a no */
function ownFolder(src) {
  const at = '${APP_DATA_DIR}', s = src.startsWith('$APP_DATA_DIR') ? at + src.slice(13) : src; if (!s.startsWith(at)) no(s.includes('docker.sock') ? 'it wants to control Docker' : 'it wants files outside its own folder');
  const p = s.slice(at.length).replace(/^\/+|\/+$/g, '').split('/').filter((x) => x && x !== '.'); if (p.includes('..') || p.some((x) => x.includes('$') || x.includes(',') || x.includes('\n'))) no('it wants files outside its own folder'); return p.join('/');   // regex-ok: a path
}
function volume(v) {
  if (v && typeof v === 'object') { if (v.type !== 'bind') no('it keeps files in a way not known here'); return { from: ownFolder(String(v.source)), to: String(v.target), ro: !!v.read_only }; }
  const t = String(v), end = t.indexOf('}:') >= 0 && !t.includes('}/') ? t.indexOf('}:') + 1 : t.indexOf(':', t.indexOf('}') + 1); if (end < 0) no('it keeps files in a way not known here');
  const [to, mode = ''] = t.slice(end + 1).split(':'); if (!to.startsWith('/') || to.includes(',')) no('it keeps files in a way not known here'); return { from: ownFolder(t.slice(0, end)), to, ro: mode.split(',').includes('ro') };
}
/** in the order they are started: each after what it waits for */
function ordered(S) {
  const out = [], on = new Set(), go = (s) => { if (out.includes(s)) return; if (on.has(s)) no('its parts wait for each other'); on.add(s); for (const d of s.after) { const x = S.find((y) => y.name === d.name); if (!x) no('a part of it is missing'); go(x); } out.push(s); };
  S.forEach(go); return out;
}
export const SAMPLE = { APP_DATA_DIR: '/d', APP_SEED: 's', APP_PASSWORD: 'p', DEVICE_DOMAIN_NAME: 'app.localhost', DEVICE_HOSTNAME: 'app', TZ: 'UTC' };

/**
 * An Umbrel app. compose, about: its two files as text. beside: the names of the other files and folders it comes with.
 * -> { id, name, version, door: { host, port }, port, path, services: [{ name, image, env, cmd, entry, user, mounts, ... }] }, or it throws with the reason in plain words
 */
export function umbrelPlan(id, compose, about, { beside = [], vars = SAMPLE } = {}) {
  if (!ID.test(id)) no('its name cannot be used'); let d, m; try { d = yaml.load(compose); m = yaml.load(about); } catch { no('its files cannot be read'); }
  if (!d || typeof d.services !== 'object' || !m || typeof m !== 'object') no('its files cannot be read');
  vars = { APP_PROXY_PORT: String(m.port || ''), APP_DOMAIN: vars.DEVICE_DOMAIN_NAME, ...vars };
  if (Array.isArray(m.dependencies) && m.dependencies.length) no('it needs another app: ' + m.dependencies.map((x) => (typeof x === 'string' ? x : x && x.id) || '?').join(', '));
  if (beside.includes('exports.sh') || beside.includes('hooks')) no('its store runs scripts of its own beside it');
  for (const k of Object.keys(d)) if (!['version', 'services', 'name'].includes(k) && !(k === 'volumes' && !d.volumes) && !k.startsWith('x-')) no(k === 'networks' ? SAYS.networks : 'it asks for \u201C' + k + '\u201D, not known here');
  const proxy = d.services.app_proxy, door = proxy && envOf(proxy.environment, vars).reduce((o, x) => { const i = x.indexOf('='); o[x.slice(0, i)] = x.slice(i + 1); return o; }, {});
  const port = door && Number(door.APP_PORT); if (!door || !door.APP_HOST || !Number.isInteger(port) || port < 1 || port > 65535) no('it has no page of its own to show');
  const services = Object.entries(d.services).filter(([k]) => k !== 'app_proxy').map(([name, s]) => {
    if (!SERVICE.test(name) || !s || typeof s !== 'object') no('its files cannot be read'); for (const k of Object.keys(s)) if (!KEEP.has(k) && !PASS.has(k)) no(SAYS[k] || 'it asks for \u201C' + k + '\u201D, not known here');
    const image = fill(s.image || '', vars); if (!IMAGE.test(image)) no('its image is not named by what it is (sha256)');
    const h = s.healthcheck, test = h && !h.disable ? h.test : null, w = s.depends_on;
    return { name, image, aliases: [name, id + '_' + name + '_1'], env: envOf(s.environment, vars), cmd: listOf(s.command, vars), entry: listOf(s.entrypoint, vars), user: s.user == null ? '' : fill(s.user, vars), mounts: (s.volumes || []).map(volume),
      tmpfs: [].concat(s.tmpfs || []).map(String), dir: s.working_dir ? String(s.working_dir) : '', hostname: s.hostname ? fill(s.hostname, vars) : '', init: !!s.init, shm: s.shm_size ? String(s.shm_size) : '', readOnly: !!s.read_only, drop: (s.cap_drop || []).map(String),
      signal: s.stop_signal ? String(s.stop_signal) : '', grace: s.stop_grace_period ? Math.ceil(secs(s.stop_grace_period)) : 10,
      health: test ? { test: Array.isArray(test) ? test.map((x) => fill(x, vars)) : ['CMD-SHELL', fill(test, vars)], interval: h.interval && secs(h.interval), timeout: h.timeout && secs(h.timeout), retries: h.retries, start: h.start_period && secs(h.start_period) } : null,
      after: Array.isArray(w) ? w.map((x) => ({ name: x, healthy: false })) : Object.entries(w || {}).map(([x, c]) => ({ name: x, healthy: !!c && c.condition === 'service_healthy', done: !!c && c.condition === 'service_completed_successfully' })) };
  });
  const host = door.APP_HOST, at = services.find((s) => s.aliases.includes(host)); if (!at) no('it has no page of its own to show');
  const open = Number(m.port); return { id, store: 'umbrel', name: String(m.name || id), version: String(m.version || ''), door: { host, port }, port: Number.isInteger(open) && open > 1023 && open < 65536 ? open : 0, path: typeof m.path === 'string' && m.path.startsWith('/') ? m.path : m.path ? '/' + m.path : '/', login: { user: String(m.defaultUsername || ''), password: String(m.defaultPassword || ''), made: !!m.deterministicPassword }, services: ordered(services) };
}
/** can it run, and if not why, in one line */
export const canPlan = (...a) => { try { return { plan: umbrelPlan(...a) }; } catch (e) { return { why: e.message }; } };
