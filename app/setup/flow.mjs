// setup/flow.mjs: the steps that give a person an inbox in a Cloudflare account of their own, using Cloudflare's temporary accounts: make one, put the
// inbox in it, and hand the person a link that makes it theirs. They have an hour to claim it, or Cloudflare deletes it. The account's key stays in
// this function and is dropped when it returns. The same steps run on a computer (setup/cloudflare.mjs) and in a web page (cloud-setup.mjs).
//   https://developers.cloudflare.com/workers/platform/claim-deployments/
const te = new TextEncoder();
const fromB64u = (s) => Uint8Array.from(atob(String(s).replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const toB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const SOURCE = 'https://api.github.com/repos/scores-patch-points/Foldbase/commits/main';
/** the published version a person's own copy is fixed to */
export async function latestApp(fetcher = (...a) => fetch(...a)) {
  const r = await fetcher(SOURCE, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'foldbase-setup' } });
  const sha = r.ok ? (await r.json()).sha : null;
  if (!/^[0-9a-f]{40}$/.test(sha || '')) throw new Error('The latest Foldbase version could not be found on GitHub.');
  return sha;
}
/** what the app needs to connect, as one thing to hand over */
export const connectionCode = (server, token) => btoa(JSON.stringify({ server, token })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const ENTRY = 'inbox-worker.mjs';
// every file the Worker program needs, found by following its own imports, so a new import is never left behind
export async function programFiles(read) {
  const files = [], todo = [ENTRY];
  while (todo.length) {
    const name = todo.shift();
    if (files.some((f) => f.name === name)) continue;
    const text = await read(name);
    files.push({ name, text });
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^'";]*?from\s+['"](\.[^'"]+)['"]|^\s*import\s+['"](\.[^'"]+)['"]/gm)) todo.push(new URL(m[1] || m[2], `file:///${name}`).pathname.slice(1));   // regex-ok: import path
  }
  return files;
}

export const API = 'https://api.cloudflare.com/client/v4';
export const TERMS = 'https://www.cloudflare.com/terms/';
export const PRIVACY = 'https://www.cloudflare.com/privacypolicy/';
const MAX_HASHES = 64_000_000;

/** Cloudflare's puzzle: k+1 checkpoints of a SHA-256 chain, g hashes apart, starting from the seed's hash. `sha256` must be synchronous. */
export async function solve({ seed, k, g }, sha256) {
  const start = fromB64u(seed);
  if (start.length !== 32 || !Number.isInteger(k) || !Number.isInteger(g) || k < 1 || g < 1 || k * g > MAX_HASHES) throw new Error('Cloudflare sent a puzzle this version does not understand.');
  let h = sha256(start);
  const checkpoints = new Uint8Array(32 * (k + 1));
  checkpoints.set(h);
  for (let segment = 0; segment < k; segment++) {
    for (let i = 0; i < g; i++) h = sha256(h);
    checkpoints.set(h, 32 * (segment + 1));
    if (segment % 100 === 99) await new Promise((r) => setTimeout(r, 0));   // the page keeps answering meanwhile
  }
  return toB64(checkpoints);
}

/** a multipart/form-data body, built by hand so it is the same everywhere */
function multipart(parts) {
  const boundary = `foldbase${randomHex(16)}`;
  const chunks = parts.flatMap((p) => [te.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"; filename="${p.file}"\r\nContent-Type: ${p.type}\r\n\r\n`), te.encode(p.text), te.encode('\r\n')]);
  chunks.push(te.encode(`--${boundary}--\r\n`));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  chunks.reduce((at, c) => { out.set(c, at); return at + c.length; }, 0);
  return { body: out, type: `multipart/form-data; boundary=${boundary}` };
}

export const scriptName = (text) => {
  const clean = String(text || '').toLowerCase().split('').map((c) => ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ? c : '-')).join('').split('-').filter(Boolean).join('-').slice(0, 40);
  return clean || 'foldbase-inbox';
};

export async function setUpInbox({ acceptTerms, name, appCommit = null, sha256, modules, onStep = () => {}, fetcher = (...a) => fetch(...a), reach = fetcher, api = API, urlFor = (script, sub) => `https://${script}.${sub}.workers.dev`, waitMs = 2000 }) {
  if (acceptTerms !== true) throw new Error('Cloudflare’s terms and privacy policy have to be accepted first.');
  if (appCommit !== null && !/^[0-9a-f]{40}$/.test(appCommit)) throw new Error('That is not a Foldbase version.');
  // `what` names the step, so a refusal says which one. A new account's key can be refused for a few seconds before it works, so a refusal of the
  // key is tried again before it is believed.
  const call = async (what, path, { token, method = 'POST', body, form } = {}) => {
    for (let attempt = 0; ; attempt++) {
      let r;
      try { r = await fetcher(api + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(form ? { 'Content-Type': form.type } : {}) }, body: form ? form.body : body ? JSON.stringify(body) : undefined }); }
      catch (e) {
        // "could not connect" means nothing was sent, so trying again cannot do a thing twice
        if (attempt < 3 && /error code 7\b/.test(e.message || '')) { onStep(`Reconnecting (${what})`); await new Promise((ok) => setTimeout(ok, waitMs * (attempt + 1))); continue; }
        throw Object.assign(new Error(`Could not ${what}: ${e.message || e}`), { step: what });
      }
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.success !== false) return d.result;
      const errors = d.errors || [], keyRefused = !!token && (r.status === 401 || r.status === 403 || errors.some((e) => e.code === 10000));
      if (keyRefused && attempt < 3) { onStep(`Waiting for the new account to be ready (${what})`); await new Promise((ok) => setTimeout(ok, waitMs * (attempt + 1))); continue; }
      throw Object.assign(new Error(r.status === 429 ? 'Cloudflare is not taking new accounts from this connection right now. Try again later.' : `Cloudflare refused to ${what}: ${errors.map((e) => `${e.message}${e.code ? ` (code ${e.code})` : ''}`).join('; ') || r.status} [HTTP ${r.status}]`), { status: r.status, step: what });
    }
  };

  onStep('Solving Cloudflare’s sign-up puzzle');
  const challenge = await call('send the sign-up puzzle', '/provisioning/previews/challenge', { body: {} });
  const checkpoints = await solve(challenge, sha256);
  onStep('Creating your temporary account');
  const made = await call('create the account', '/provisioning/previews', { body: { termsOfService: TERMS, privacyPolicy: PRIVACY, acceptTermsOfService: 'yes', challengeToken: challenge.challengeToken, solution: { checkpoints } } });
  const account = made?.account, claim = made?.claim;
  if (!account?.id || !account.apiToken || !claim?.url) throw new Error('Cloudflare did not return an account and a claim link.');

  // from here on the claim link is returned even if a step fails, so the person is never left with an account they cannot reach
  try {
    const token = account.apiToken, base = `/accounts/${account.id}`, script = scriptName(name), operatorToken = randomHex(32);
    onStep('Making the database');
    const db = await call('make the database', `${base}/d1/database`, { token, body: { name: script } });
    onStep('Installing your inbox');
    const metadata = {
      main_module: ENTRY, compatibility_date: '2025-01-01',
      bindings: [{ type: 'd1', name: 'DB', database_id: db.uuid }, { type: 'secret_text', name: 'OPERATOR_TOKEN', text: operatorToken }, ...(appCommit ? [{ type: 'plain_text', name: 'APP_COMMIT', text: appCommit }] : [])],
      observability: { enabled: false, logs: { enabled: false } },   // no request log: the inbox's public /log is the record
    };
    const files = (await programFiles(modules)).map((f) => ({ ...f, file: f.name, type: 'application/javascript+module' }));
    const form = multipart([{ name: 'metadata', file: 'metadata.json', type: 'application/json', text: JSON.stringify(metadata) }, ...files]);
    await call('install the program', `${base}/workers/scripts/${script}`, { token, method: 'PUT', form });
    // switching the web address on may not be allowed to a temporary account's key, and may already be on: carry on and see whether it answers
    const switched = await call('switch on the web address', `${base}/workers/scripts/${script}/subdomain`, { token, body: { enabled: true } }).then(() => true, () => false);
    // a timer for automations that run every so often. A temporary account may not allow one: arrivals still set automations off without it.
    const timers = await call('set a timer', `${base}/workers/scripts/${script}/schedules`, { token, method: 'PUT', body: [{ cron: '*/15 * * * *' }] }).then(() => true, () => false);
    const { subdomain } = await call('look up the web address', `${base}/workers/subdomain`, { token, method: 'GET' });
    const url = urlFor(script, subdomain);

    onStep('Waiting for your inbox to answer');
    let answering = false;
    for (let i = 0; i < 20 && !answering; i++) {
      answering = await reach(`${url}/about`).then((r) => r.ok).catch(() => false);
      if (!answering) await new Promise((r) => setTimeout(r, waitMs));
    }
    return { url, appCommit, answering, switched, timers, operatorToken, claimUrl: claim.url, claimBy: claim.expiresAt };
  } catch (e) {
    throw Object.assign(e, { claimUrl: claim.url, claimBy: claim.expiresAt });
  }
}
