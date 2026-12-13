// matrix-servers.mjs: help a person pick a few Matrix homeservers, frictionless
// first. Reads prinny.app's merged directory (not a recommendation — it says so
// itself), ranks open-registration servers, and returns a shortlist with the
// reason for each pick. Pure over the JSON: fetch it, pass it in, get picks.
// Tested against a stand-in directory (test/matrix-servers.test.mjs).
//
// Tiers, in order: known frictionless (no email, no captcha) first; unknown
// gates (the big crawl says only "open") second; known gates last. Inside a
// tier: published rules first, then a recent version, then a recent check.
// The final shortlist spreads jurisdictions where known, so one country's
// knock does not take every shelf.
export const PRINNY_URL = 'https://prinny.app/api/servers.json';

const verParts = (v) => String(v || '').split('.').map((x) => parseInt(x, 10) || 0);
const verNewer = (a, b) => {
  const x = verParts(a), y = verParts(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
const daysSince = (iso, now = Date.now()) => {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? (now - t) / 864e5 : Infinity;
};

function friction(s) {
  const r = s.registration || {};
  if (r.email_required === false && r.captcha === false && r.recaptcha === false && r.hcaptcha === false) return 0;  // known frictionless
  if (r.email_required === true || r.captcha === true || r.recaptcha === true || r.hcaptcha === true) return 2;      // known gates
  return 1;                                                                                                          // unknown
}

function reasonsFor(s, now) {
  const r = s.registration || {}, out = [];
  if (r.email_required === false) out.push('no email needed');
  if (r.captcha === false && r.recaptcha === false && r.hcaptcha === false) out.push('no captcha');
  if (s.info && (s.info.rules || s.info.privacy_policy)) out.push('publishes its rules');
  if (s.software === 'Synapse' && s.version) out.push('Synapse ' + s.version);
  if (daysSince(s.last_check, now) < 30) out.push('checked recently');
  return out;
}

/** rank open-registration servers; returns [{ name, host, reasons, tier }]. */
export function rankServers(data, { count = 3, now = Date.now() } = {}) {
  const list = (data && Array.isArray(data.servers) ? data.servers : []).filter((s) => s && s.registration && s.registration.open !== false && s.name);
  const scored = list.map((s) => {
    const tier = friction(s);
    const details = s.info && (s.info.rules || s.info.privacy_policy) ? 0 : 1;
    return { s, tier, details, version: s.version || '0', checked: daysSince(s.last_check, now) };
  });
  scored.sort((a, b) => a.tier - b.tier || a.details - b.details ||
    (verNewer(a.version, b.version) ? -1 : verNewer(b.version, a.version) ? 1 : 0) || a.checked - b.checked);
  // jurisdictional spread: prefer a jurisdiction not already picked (where known).
  const picked = [], used = new Set();
  for (const c of scored) {
    if (picked.length >= count) break;
    const j = c.s.info && c.s.info.jurisdiction;
    if (j && used.has(j) && scored.some((o) => !(o.s.info && o.s.info.jurisdiction && used.has(o.s.info.jurisdiction)) && !picked.includes(o))) continue;
    picked.push(c);
    if (j) used.add(j);
  }
  for (const c of scored) {
    if (picked.length >= count) break;
    if (!picked.includes(c)) picked.push(c);
  }
  return picked.slice(0, count).map(({ s, tier }) => ({
    name: s.name,
    host: s.client_domain || s.name,
    tier,
    reasons: reasonsFor(s, now),
    rules: (s.info && (s.info.rules || s.info.homepage)) || null,
    jurisdiction: (s.info && s.info.jurisdiction) || null,
  }));
}

/** fetch the directory (daily-refreshing third-party data: cache it, never trust it blind). */
export async function fetchServers(fetcher = (...a) => globalThis.fetch(...a)) {
  const r = await fetcher(PRINNY_URL, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('the server directory did not answer (' + r.status + ')');
  return r.json();
}
