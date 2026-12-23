'use strict';
// signins.cjs: the sign-ins a person chose to keep, each in a locked jar of its own. No tab ever browses in one: a tab has a jar of its own, in memory (browser-host.cjs), and a kept
// sign-in reaches it only as a COPY of that one site's cookies, when the person says "use my sign-in here" (or said "always" for that site). While a tab uses one, what the site
// changes in it (a renewed session, a sign-out) is written back, one cookie at a time, or the kept copy would go stale within the hour at the sites that renew often.
//
// Only cookies are copied. A site that keeps its sign-in in local storage will show the person signed out, and they sign in again there.
//
// WHERE THEY ARE: the partitions that were "lanes" before (persist:foldbase-lane-<site>), so what was kept there is still kept. A sign-in older than lanes is in the profile all tabs
// once shared; `settle` copies it, once, into a jar of its own, and leaves the old profile as it was (Clear empties both). With "keep history and sign-ins" off the same jars
// live in memory, and nothing is written.
// signins.json holds site names only: which are kept, which are used always. No cookie, no address.
const { laneKeyFor, looksLikeSignIn, lanePartition, cookieAddress, cookieCopy } = require('./browser-rules.cjs');

const SHARED = ['persist:foldbase-browser-direct', 'persist:foldbase-browser'];   // the profiles tabs shared before each had its own: the newer first
const LANE_DIR = 'foldbase-lane-';

function createSignins({ session, fs, path, dir, keyOf = laneKeyFor }) {
  const file = path.join(dir, 'signins.json'), partitions = path.join(dir, 'Partitions');
  const read = () => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return { moved: !!j.moved, always: Array.isArray(j.always) ? j.always.map(String) : [], kept: Array.isArray(j.kept) ? j.kept.map(String) : [] }; } catch { return { moved: false, always: [], kept: [] }; } };
  const disk = read(), memory = { always: [], kept: [] };
  const write = () => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(disk, null, 2), { mode: 0o600 }); } catch { /* the choice lasts until the app closes */ } };
  const book = (keep) => (keep ? disk : memory);
  const mark = (keep, list, key, on) => { const b = book(keep); b[list] = b[list].filter((k) => k !== key); if (on) b[list].push(key); if (keep) write(); };
  // a partition that is only asked about is a folder on disk named after the site, so a site is looked up only where something was kept: what is there at the start, and what is added
  const known = { true: new Set(), false: new Set() };
  const decoded = (name) => { let s = name; try { for (let i = 0; i < 2; i++) s = decodeURIComponent(s); } catch { /* as it is */ } return s; };   // named by us (encodeURIComponent), then by Electron (escaped as a path)
  const folders = () => { try { return fs.readdirSync(partitions); } catch { return []; } };
  for (const name of folders()) if (name.startsWith(LANE_DIR)) known.true.add(decoded(name.slice(LANE_DIR.length)));

  const jarOf = (key, keep) => { known[!!keep].add(key); return session.fromPartition(keep ? lanePartition(key) : lanePartition(key).slice('persist:'.length)); };
  const cookiesOf = async (part, key) => { const out = []; for (const c of await part.cookies.get({})) if ((await keyOf(c.domain)) === key) out.push(c); return out; };
  const put = (part, c) => part.cookies.set(cookieCopy(c)).then(() => true, () => false);
  const drop = (part, c) => part.cookies.remove(cookieAddress(c), c.name).catch(() => {});
  const same = (a, b) => a.name === b.name && a.domain === b.domain && a.path === b.path;
  /** one site's cookies, all of them, from one jar to another, taking the place of what that site had there; how many went over */
  async function copy(from, to, key) {
    const mine = await cookiesOf(from, key); if (!mine.length) return 0;
    for (const c of await cookiesOf(to, key)) if (!mine.some((m) => same(m, c))) await drop(to, c);
    let n = 0; for (const c of mine) if (await put(to, c)) n++;
    return n;
  }
  const signedIn = (cookies) => cookies.some(looksLikeSignIn);

  /** once: a sign-in kept in the shared profile of an earlier version gets a jar of its own, unless that site has one with a sign-in in it already. Nothing is taken away from the old profile. */
  async function settle() {
    if (disk.moved) return;
    const there = folders();
    for (const name of SHARED) {
      if (!there.includes(name.slice('persist:'.length))) continue;
      const part = session.fromPartition(name), sites = new Map();
      for (const c of await part.cookies.get({})) { const key = await keyOf(c.domain); if (key) sites.set(key, [...(sites.get(key) || []), c]); }
      for (const [key, cookies] of sites) { if (!signedIn(cookies) || await has(key, true)) continue; const to = jarOf(key, true); for (const c of cookies) await put(to, c); await to.cookies.flushStore().catch(() => {}); }
    }
    disk.moved = true; write();
  }

  /** is a sign-in kept for this site? */
  async function has(key, keep) { return !!key && known[!!keep].has(key) && signedIn(await cookiesOf(jarOf(key, keep), key)); }
  const ready = keyOf('localhost').then(settle).catch(() => {});

  // one change at a time, in the order asked for: what a tab is still writing back can never land after "forget"
  let last = ready;
  const inTurn = (f) => (...a) => { const p = last.then(() => f(...a)); last = p.catch(() => {}); return p; };

  return {
    ready, has, keyOf,
    jarOf,
    /** one was kept, and there is nothing of it left: it ended at the site, or lasted only until the app closed */
    async ended(key, keep) { return book(keep).kept.includes(key) && !(await has(key, keep)); },
    always: (key, keep) => book(keep).always.includes(key),
    setAlways: (key, on, keep) => mark(keep, 'always', key, on),
    /** this site's kept sign-in, copied into a tab's jar */
    lend: inTurn((key, to, keep) => copy(jarOf(key, keep), to, key)),
    /** what this site has in a tab's jar becomes the kept sign-in, in place of any before it */
    keep: inTurn(async (key, from, keep) => { const to = jarOf(key, keep), n = await copy(from, to, key); if (n) { mark(keep, 'kept', key, true); await to.cookies.flushStore().catch(() => {}); } return n; }),
    /** one cookie of a site changed in a jar that is using its kept sign-in: the kept one becomes what the jar has now (gone, if it is gone there) */
    follow: inTurn(async (key, from, cookie, keep) => {
      const to = jarOf(key, keep), now = (await from.cookies.get({ name: cookie.name })).find((c) => same(c, cookie));
      if (now) await put(to, now); else await drop(to, cookie);
      if (!(await has(key, keep))) mark(keep, 'kept', key, false);   // signed out at the site: nothing "ended" by itself
    }),
    /** take a site's cookies out of one jar */
    async empty(key, part) { for (const c of await cookiesOf(part, key)) await drop(part, c); },
    /** every site with a kept sign-in */
    async list(keep) { const out = []; for (const key of [...known[!!keep]].sort()) if (await has(key, keep)) out.push({ key, always: book(keep).always.includes(key) }); return out; },
    /** forget one: its jar, and what an earlier version may still hold for it */
    forget: inTurn(async (key, keep) => {
      await jarOf(key, keep).clearStorageData().catch(() => {}); mark(keep, 'kept', key, false); mark(keep, 'always', key, false);
      if (keep) for (const name of SHARED) if (folders().includes(name.slice('persist:'.length))) { const part = session.fromPartition(name); for (const c of await cookiesOf(part, key)) await drop(part, c); }
    }),
    /** forget them all, and the shared profile of an earlier version */
    clear: inTurn(async ({ cookies, cache }) => {
      const parts = [true, false].flatMap((keep) => [...known[keep]].map((key) => jarOf(key, keep)));
      for (const name of SHARED) if (folders().includes(name.slice('persist:'.length))) parts.push(session.fromPartition(name));
      for (const part of parts) { if (cookies) await part.clearStorageData().catch(() => {}); if (cache) await part.clearCache().catch(() => {}); }
      if (cookies) { for (const b of [disk, memory]) { b.kept = []; b.always = []; } write(); }
    }),
  };
}

module.exports = { createSignins };
