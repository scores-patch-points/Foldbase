// vaccine-makers.mjs: REAL vaccines, from givers that can be checked.
//
// A vaccine is only as good as its giver, and a giver is only as good as their key. This module names the givers
// that exist today and builds what each one can honestly vouch. Two givers, two bundles, no invented keys:
//
//   1. THE SPACE ROOT signs the starter: the bench-proven repertoire (the same four receptors immune-bench scores:
//      8 of 8 detected, 0 off-target, clone army refused). The root is trusted by definition on its own instance,
//      and by pinning on any other. The payload is fixed and public, so signing it is not an oracle: it reveals nothing.
//   2. A PINNED MAKER signs the dependency audit: what OSV.dev (https://api.osv.dev/v1/query) knew about exactly the
//      vendored versions, at an exact time. Today that is a negative result (0 records, 2026-12-11) and the bundle says
//      so; when a record appears, the next batch names the versions. The giver is whoever holds the maker key, and the
//      provenance (feed URL, query time, record ids) is inside the bundle where custody cannot separate it from the claim.
//
// What each bundle can and cannot do is stated on the bundle (note) and checked here (tests), not promised in prose.
// Future givers with the same shape: CISA KEV for the runtime, a relay-allowlist publisher, the pharos upstream release
// key. None is claimed until its key is pinned and its records are inside.

import * as V from './commons-vaccine.mjs';
import { INNATE } from './commons-security.mjs';

/** exactly what this app holds, and where each version is written down. Versions come from the vendor READMEs that name
 *  the tarball they were fetched from, not from package.json (which carries no version for these copies). */
export const DEPS = Object.freeze([
  { name: '@noble/curves', version: '2.4.0', via: 'pharos vendor, partial (README: noble 2.4.0 parts for ed25519)' },
  { name: '@noble/hashes', version: '2.4.0', via: 'pharos vendor, partial (README: noble 2.4.0 parts for ed25519)' },
  { name: '@noble/curves', version: '2.5.0', via: 'noble-secp256k1, partial (README: curves-2.5.0.tgz, registry hash checked)' },
  { name: '@noble/hashes', version: '2.5.0', via: 'noble-secp256k1, partial (README: hashes-2.5.0.tgz, registry hash checked)' },
  { name: '@noble/post-quantum', version: '0.8.0', via: 'pharos/vendor/noble-pq (README: post-quantum-0.8.0.tgz)' },
]);

export const OSV_URL = 'https://api.osv.dev/v1/query';

/** the starter: the bench-proven repertoire, signed by whoever vouches it (normally the space root via space.starterVaccine). */
export function starterBundle({ maker, batch = 'innate-1', issued = null, supersedes = null } = {}) {
  return V.makeVaccine({ supersedes: supersedes || undefined,
    maker, batch, issued: issued || new Date().toISOString().slice(0, 10),
    note: 'bench-proven repertoire: 8/8 families detected, 0 off-target, clone army refused (immune-bench), clean corpus silent',
    receptors: INNATE.map((r) => ({ ...r })),
  });
}

// ---- semver, the small honest subset ---------------------------------------------------------------
// OSV ranges are event lists: [{introduced}, {fixed}] or [{introduced}, {last_affected}]. A version is affected when it
// sits inside any pair. Only numeric cores compare (pre-releases sort before release, which is enough to not claim
// something affected that is not). Anything fancier is out of scope and is refused rather than guessed.
const num = (v) => String(v).split('-')[0].split('.').map((x) => parseInt(x, 10));
export function cmpVer(a, b) {
  const pa = num(a), pb = num(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (!Number.isInteger(x) || !Number.isInteger(y)) throw new Error('not semver: ' + a + ' vs ' + b);
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
const gte = (a, b) => cmpVer(a, b) >= 0;
const lt = (a, b) => cmpVer(a, b) < 0;
const lte = (a, b) => cmpVer(a, b) <= 0;

/** is `version` inside any introduced/fixed (or introduced/last_affected) pair of these OSV events? */
export function affectedBy(version, events = []) {
  let from = null;
  for (const e of events) {
    if (e.introduced !== undefined) from = e.introduced === '0' ? null : e.introduced;
    if (e.fixed !== undefined && from !== undefined) {
      if ((from === null || gte(version, from)) && lt(version, e.fixed)) return true;
      from = null;
    }
    if (e.last_affected !== undefined && from !== undefined) {
      if ((from === null || gte(version, from)) && lte(version, e.last_affected)) return true;
      from = null;
    }
  }
  return false;
}

/**
 * results: [{ name, version, vulns: [{ id, summary, fixed, events }] }], one per vendored copy.
 * A receptor names the package and the installed versions known-affected; with zero vulns the bad set is empty and the
 * receptor cannot fire, which is the honest form of a negative result: the check is recorded, nothing is claimed.
 * Exemplars carry the records (or the empty audit), so a reviewer sees what the maker saw.
 */
export function osvBundle({ maker, batch = null, issued = null, results = [], supersedes = null } = {}) {
  const at = issued || new Date().toISOString().slice(0, 10);
  const receptors = [];
  const exemplars = [];
  let hits = 0;
  for (const r of results) {
    const bad = [];
    for (const v of r.vulns || []) {
      const fixed = [];
      for (const ev of v.events || []) { if (ev.fixed) fixed.push(ev.fixed); if (ev.last_affected) fixed.push('<=' + ev.last_affected); }
      const hit = affectedBy(r.version, v.events || []);
      if (hit) { hits++; if (!bad.includes(r.version)) bad.push(r.version); }
      exemplars.push({ osv: v.id, package: r.name + '@' + r.version, summary: (v.summary || '').slice(0, 200), fixed: [...new Set(fixed)], installedAffected: hit });
    }
    receptors.push({ id: 'osv-' + r.name.replace(/^@noble\//, 'noble-') + '-' + r.version, kind: 'dep', attack: 'T1195.002', all: [{ fact: 'name', eq: r.name }, { fact: 'version', in: bad }] });
  }
  const total = results.reduce((a, r) => a + (r.vulns || []).length, 0);
  return V.makeVaccine({ supersedes: supersedes || undefined,
    maker, batch: batch || ('osv-' + at), issued: at,
    note: 'OSV audit ' + at + ': ' + total + ' records across ' + results.length + ' vendored copies, ' + hits + ' touching an installed version. Source ' + OSV_URL + '. A new record needs a new batch.',
    receptors, exemplars,
  });
}

/** fetch the audit over the wire and sign it. The wire result is returned alongside, so the provenance is inspectable. */
export async function fetchOSV({ copies = DEPS, fetchImpl = fetch } = {}) {
  const results = [];
  for (const c of copies) {
    const res = await fetchImpl(OSV_URL, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ package: { name: c.name, ecosystem: 'npm' } }),
    });
    const j = await res.json();
    results.push({
      name: c.name, version: c.version,
      vulns: (j.vulns || []).map((v) => ({
        id: v.id, summary: v.summary || '',
        events: (v.affected || []).flatMap((a) => (a.ranges || []).flatMap((r) => r.events || [])),
      })),
    });
  }
  return { at: new Date().toISOString().slice(0, 10), url: OSV_URL, results };
}

// ---- CISA KEV: known-exploited vulnerabilities, presence-based ----------------------------------------------
// KEV ships no version ranges (its rows name a product, not an interval), so these receptors fire on PRESENCE:
// you run the product, the product has a known-exploited hole, go check your version against the CVE. That is a
// startle (buy time), not a verdict, and the bundle says so on itself.
export const KEV_URL = 'https://www.cisa.gov/sites/default/files/csv/known_exploited_vulnerabilities.csv';

/** quote-aware CSV rows. KEV quotes fields that hold commas (products, names); a naive split corrupts them. */
export function parseCSV(text) {
  const rows = [];
  let cur = [''], q = false, field = '';
  const push = () => { cur[cur.length - 1] = field; field = ''; };
  for (const ch of String(text)) {
    if (ch === '"') { q = !q; continue; }
    if (ch === '\n' && !q) { push(); rows.push(cur); cur = ['']; continue; }
    if (ch === ',' && !q) { push(); cur.push(''); continue; }
    field += ch;
  }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

/** keep the rows whose vendor or product names one of the caller tokens (case-insensitive substring). */
export function matchKEV(rows, tokens = []) {
  const low = tokens.map((t) => String(t).toLowerCase());
  const out = [];
  for (const r of rows.slice(1)) {
    const vendor = (r[1] || '').trim(), product = (r[2] || '').trim();
    const hay = (vendor + ' ' + product).toLowerCase();
    const hit = low.filter((t) => t && hay.includes(t));
    if (!hit.length) continue;
    out.push({ cve: (r[0] || '').trim(), vendor, product, name: (r[3] || '').trim(), added: (r[4] || '').trim(), action: (r[6] || '').trim(), due: (r[7] || '').trim(), ransomware: /^known$/i.test((r[8] || '').trim()), tokens: hit });
  }
  return out;
}

export async function fetchKEV({ tokens = [], fetchImpl = fetch } = {}) {
  const res = await fetchImpl(KEV_URL);
  if (!res.ok) throw new Error('KEV fetch failed: ' + res.status);
  return { at: new Date().toISOString().slice(0, 10), url: KEV_URL, tokens, records: matchKEV(parseCSV(await res.text()), tokens) };
}

/** one receptor per matched token; exemplars carry the CVE, the due date and the required action. */
export function kevBundle({ maker, batch = null, issued = null, tokens = [], records = [], supersedes = null } = {}) {
  const at = issued || new Date().toISOString().slice(0, 10);
  const byToken = new Map(tokens.map((t) => [t, []]));
  for (const r of records) for (const t of r.tokens || []) if (byToken.has(t)) byToken.get(t).push(r.cve);
  const receptors = [...byToken.entries()].map(([t, cves]) => ({ id: 'kev-' + t.replace(/[^a-z0-9]+/g, '-'), kind: 'sw', attack: null, all: [{ fact: 'name', in: cves.length ? [t] : [] }] }));
  const exemplars = records.map((r) => ({ cve: r.cve, vendor: r.vendor, product: r.product, added: r.added, due: r.due, ransomware: r.ransomware, action: (r.action || '').slice(0, 200) }));
  return V.makeVaccine({ supersedes: supersedes || undefined,
    maker, batch: batch || ('kev-' + at), issued: at,
    note: 'KEV audit ' + at + ': ' + records.length + ' known-exploited records for ' + tokens.join(', ') + '. Presence-based: KEV ships no version ranges, so check your version against the CVE. Source ' + KEV_URL,
    receptors, exemplars,
  });
}

// ---- abuse.ch Feodo: live botnet C2s, as route reputation ----------------------------------------------------
export const FEODO_URL = 'https://feodotracker.abuse.ch/downloads/ipblocklist.txt';

export async function fetchFeodo({ fetchImpl = fetch } = {}) {
  const res = await fetchImpl(FEODO_URL);
  if (!res.ok) throw new Error('Feodo fetch failed: ' + res.status);
  const ips = (await res.text()).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  return { at: new Date().toISOString().slice(0, 10), url: FEODO_URL, ips };
}

/** a route dialing a listed C2 is worth one startle. Exemplars carry the count and a sample; the list is the receptor. */
export function feodoBundle({ maker, batch = null, issued = null, ips = [], supersedes = null } = {}) {
  const at = issued || new Date().toISOString().slice(0, 10);
  return V.makeVaccine({ supersedes: supersedes || undefined,
    maker, batch: batch || ('feodo-' + at), issued: at,
    note: 'Feodo C2 audit ' + at + ': ' + ips.length + ' listed addresses. A route dialing one is held, locally and reversibly. Source ' + FEODO_URL,
    receptors: [{ id: 'feodo-listed', kind: 'route', attack: 'T1071', all: [{ fact: 'host', in: ips }] }],
    exemplars: [{ listed: ips.length, sample: ips.slice(0, 5) }],
  });
}

// ---- Spamhaus DROP: hijacked and hostile nets, as CIDR reputation -------------------------------------------
export const DROP_URL = 'https://www.spamhaus.org/drop/drop.txt';

export async function fetchDROP({ fetchImpl = fetch } = {}) {
  const res = await fetchImpl(DROP_URL);
  if (!res.ok) throw new Error('DROP fetch failed: ' + res.status);
  const nets = [];
  for (const line of (await res.text()).split('\n')) {
    if (!line || line.startsWith(';')) continue;
    const m = /^([0-9.]+\/[0-9]{1,2})\s*;\s*(.*)$/.exec(line.trim());
    if (m) nets.push({ cidr: m[1], ref: (m[2] || '').trim() });
  }
  return { at: new Date().toISOString().slice(0, 10), url: DROP_URL, nets };
}

/** a route into hostile space is worth one startle. Ranges stay ranges: nothing is expanded, nothing is guessed. */
export function dropBundle({ maker, batch = null, issued = null, nets = [], supersedes = null } = {}) {
  const at = issued || new Date().toISOString().slice(0, 10);
  return V.makeVaccine({ supersedes: supersedes || undefined,
    maker, batch: batch || ('drop-' + at), issued: at,
    note: 'DROP audit ' + at + ': ' + nets.length + ' hostile nets. A route into one is held, locally and reversibly. Source ' + DROP_URL,
    receptors: [{ id: 'drop-listed', kind: 'route', attack: 'T1071', all: [{ fact: 'host', cidr: nets.map((x) => x.cidr) }] }],
    exemplars: [{ nets: nets.length, sample: nets.slice(0, 5) }],
  });
}
