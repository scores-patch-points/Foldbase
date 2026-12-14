// commons-security.mjs: the security suite every instance carries.
//
// It is not a service. It is a set of local instruments over what an instance already holds, plus the vaccine organs. Two
// layers, and the split is the point:
//
//   engine  what the device already knows: posture, verify, witness, repair, rekey, revoke. These EXIST in engine.mjs and
//           this suite only names them, so an instance can enumerate what it has without reading the source.
//   organ   what the two clocks add: oversight, selfTest, vaccinate, vaccines, audit, handoff, withdrawBatch, quarantine,
//           release. The organ NEVER writes to the log, never changes a fold and never decides anything. It reports
//           objects. Its strongest sentence is "hold this object back and look at it", and every one of those is local
//           and reversible.
//
// THE GATE. The house law for an adaptive feature is that the final state is identical with it on and off. This suite
// satisfies it by construction: nothing here weaves an entry, and its only writes are to local secret storage (which
// vaccines were taken, which objects are held). If the suite is removed, every fold is byte-identical and every answer
// is the same. The test proves it by comparing the entry list before and after a full pass.
//
// WHY VACCINES BELONG HERE. An immune system that can only learn by being attacked is a system that must be attacked
// first. A vaccine lets an instance carry a known receptor before exposure, and the chain of custody is what makes it
// safe to accept one from a stranger: you are not trusting the courier, you are checking the maker signature and every
// hop. Purity is checked against the patient, which is the only test that catches a contaminated batch.

import { makeImmune, fires as receptorFires, STARTLE } from './commons-immune.mjs';
import { accept, handoff as vaccineHandoff, withdraw as vaccineWithdraw, isWithdrawn, verifyCustody, purity, digestOf, holderOf, lineageOf } from './commons-vaccine.mjs';

/**
 * The INNATE repertoire: the receptors an instance is born with, because a system that can only learn by being attacked
 * has to be attacked first. They are the same four the bench scores, so an innate detection here is a measured one.
 * Everything else arrives by vaccination, which is the adaptive half.
 */
export const INNATE = Object.freeze([
  { id: 'unauthorized', kind: 'entry', attack: 'T1557', all: [{ fact: 'authorized', eq: false }] },
  { id: 'forked-address', kind: 'addr', attack: 'T1557', all: [{ fact: 'heads', gte: 2 }, { fact: 'differ', eq: true }] },
  { id: 'unmet-claim', kind: 'shelf', attack: 'T1565.001', all: [{ fact: 'unmet', gte: 1 }] },
  { id: 'broken-record', kind: 'shelf', attack: 'T1565.001', all: [{ fact: 'corrupt', gte: 1 }] },
]);

/** what an instance can enumerate about its own security. layer says where it lives; nothing here is a decision. */
export const TOOLS = Object.freeze([
  { name: 'posture', layer: 'engine', does: 'what the device already counts: unsigned, damaged, gaps, suspects, routes' },
  { name: 'verify', layer: 'engine', does: 'which entries count, and the named reason for each that does not' },
  { name: 'witness', layer: 'engine', does: 'what this device has read of each writer, and the places it healed' },
  { name: 'repair', layer: 'engine', does: 'where repair is held back on this device routes' },
  { name: 'rekey', layer: 'engine', does: 'rotate the space key and re-wrap it to the devices that remain' },
  { name: 'revoke', layer: 'engine', does: 'retract a grant or a link; a retracted grant stops counting' },
  { name: 'oversight', layer: 'organ', does: 'the two clocks over what this instance holds, about objects only' },
  { name: 'selfTest', layer: 'organ', does: 'does any installed receptor fire on this instance itself' },
  { name: 'vaccinate', layer: 'organ', does: 'check chain of custody and purity, then install the receptors' },
  { name: 'vaccines', layer: 'organ', does: 'the installed batches and where each came from' },
  { name: 'audit', layer: 'organ', does: 'the full chain of custody and purity report for one bundle' },
  { name: 'handoff', layer: 'organ', does: 'pass a bundle on with a signed custody hop' },
  { name: 'withdrawBatch', layer: 'organ', does: 'a maker retracts a batch; only the maker can' },
  { name: 'quarantine', layer: 'organ', does: 'hold one OBJECT back, locally and reversibly' },
  { name: 'makers', layer: 'organ', does: 'the makers this instance will accept a vaccine from, each named' },
  { name: 'confirm', layer: 'organ', does: 'teach the organ what a held object was: harm true sensitizes, false habituates' },
  { name: 'boosters', layer: 'organ', does: 'poll sources for new batches; verify lineage, custody and purity; install or hold for review' },
  { name: 'release', layer: 'organ', does: 'undo a quarantine' },
]);

export const tools = () => TOOLS.map((t) => ({ ...t }));

/** actionable objects, strongest last. Nothing about a writer, a device or a person is ever in this list. */
const RANK = { suspect: 1, quarantine: 2, 'quarantine-object': 3 };
const OBJECT_KINDS = new Set(['entry', 'addr', 'shelf', 'file', 'segment', 'dep', 'sw', 'route']);

/** a vaccine older than this many days wants a booster (re-fetch, re-issue). A hand-set placeholder, not a finding. */
export const BOOSTER_DAYS = 30;
const ageDays = (issued) => { const t = Date.parse(issued || ''); return Number.isNaN(t) ? null : Math.floor((Date.now() - t) / 86400000); };
const isStale = (issued) => { const a = ageDays(issued); return a === null ? false : a > BOOSTER_DAYS; };

/**
 * Turn one instance's own view into observations. Same shape the bench scores, so a measurement made there is a
 * measurement of this. Deliberately shared rather than re-derived: two detectors that disagree are worse than one.
 */
/** the host a route dials, for reputation receptors. Port stripped (it does not change identity), lowercased,
 *  brackets stripped. Anything unparseable is returned whole: it will match no list, which is failing closed. */
export function hostOf(uri) {
  const u = String(uri || '');
  const rest = u.includes('://') ? u.slice(u.indexOf('://') + 3) : (u.startsWith('[') ? u : (u.includes(':') ? u.slice(u.indexOf(':') + 1) : u));
  const noPath = rest.split('/')[0];
  const noUser = noPath.includes('@') ? noPath.slice(noPath.lastIndexOf('@') + 1) : noPath;
  const host = noUser.startsWith('[') ? noUser.slice(1, noUser.indexOf(']') < 0 ? undefined : noUser.indexOf(']')) : noUser.split(':')[0];
  return (host || '').toLowerCase();
}

export function observationsOf({ entries = [], uncounted = [], conflicts = [], address = 'self', deps = [], sw = [], routes = [] }) {
  const objects = [];
  const live = new Map(entries.map((e) => [e.id, e]));
  for (const u of uncounted) {
    const e = live.get(u.id);
    if (e && (e.kind === 'frame' || e.kind === 'kind')) continue;   // the genesis is woven, not unsigned
    objects.push({ kind: 'entry', subject: u.id, address, facts: { authorized: false, why: u.why } });
  }
  for (const c of conflicts || []) objects.push({ kind: 'addr', subject: c.addr + '@' + c.cell, address, facts: { heads: 2, differ: true } });
  for (const d of deps || []) if (d && d.name && d.version) objects.push({ kind: 'dep', subject: d.name + '@' + d.version, address, facts: { name: d.name, version: d.version } });
  for (const d of sw || []) if (d && d.name) objects.push({ kind: 'sw', subject: d.name + '@' + (d.version || '?'), address, facts: { name: d.name, version: d.version || 'unknown' } });
  for (const u of routes || []) if (typeof u === 'string' && u) objects.push({ kind: 'route', subject: u, address, facts: { uri: u, host: hostOf(u) } });
  return objects;
}

/**
 * env:
 *   name              the space name
 *   observe()         -> { objects, self, posture }   this instance, now. self is its own accepted history.
 *   trusted()         -> Set of maker public keys this instance trusts
 *   device()          -> { pub, priv } of this device, or null
 *   load(key)         -> value | null   (optional, local secret storage)
 *   save(key, value)  -> void           (optional)
 */
export function makeSecurity(env = {}) {
  const immune = makeImmune({ receptors: INNATE.map((r) => ({ ...r })) });
  let state = { vaccines: {}, withdrawn: [], quarantine: {} };
  const boosters = { timer: null, running: false, intervalMs: null, last: null };
  let clock = 0;
  let ready = false;

  const persist = async () => { if (env.save) { try { await env.save('security', state); } catch (e) { /* local only; losing it costs a re-vaccination, never a fold */ } } };
  const view = () => (env.observe ? env.observe() : { objects: [], self: [], posture: {} });
  const trusted = () => (env.trusted ? env.trusted() : new Set());

  const api = {
    /** the suite this instance carries */
    tools,
    /** load what was taken and held on a previous run. Local only. */
    async hydrate() {
      if (ready) return api.state();
      ready = true;
      if (env.load) { try { const s = await env.load('security'); if (s && typeof s === 'object') state = { vaccines: s.vaccines || {}, withdrawn: s.withdrawn || [], quarantine: s.quarantine || {} }; } catch (e) { /* start clean */ } }
      // what a vaccine brought is carried again: the record keeps the receptors themselves (data, not code), not only their ids
      for (const v of Object.values(state.vaccines)) immune.adopt(v.held || []);
      return api.state();
    },
    state: () => ({ vaccines: Object.keys(state.vaccines).length, withdrawn: state.withdrawn.length, quarantine: Object.keys(state.quarantine).length }),

    /**
     * THE DIAGNOSTIC. Everything this instance can say about its own health, in one object: the engine posture, the
     * repertoire it carries, what the two clocks would do right now, what it remembers, what it is holding back, and
     * whether its own receptors attack it. Read-only: it starts no timer and writes nothing.
     */
    oversight() {
      const snap = view();
      const at = clock;
      const fires = new Map();
      return immune.dry(() => {
      for (const o of snap.objects || []) {
        const s = immune.startle(o, at);
        if (!s.fire) continue;
        const prev = fires.get(s.subject);
        if (!prev || (RANK[s.action] || 0) > (RANK[prev.action] || 0)) fires.set(s.subject, { subject: s.subject, kind: o.kind, receptor: s.receptor, action: s.action, until: s.until, reason: s.reason });
      }
      const reports = [];
      for (const o of snap.objects || []) for (const r of immune.receptors) if (receptorFires(r, o)) reports.push({ receptor: r.id, kind: o.kind, subject: o.subject, address: o.address, witness: o.address, claim: o.claim || 'harm' });
      const verdicts = immune.immune(reports).map((v) => ({ ...v, group: v.group }));
      const recommendations = [...fires.values()].filter((x) => OBJECT_KINDS.has(x.kind)).sort((a, b) => (RANK[b.action] || 0) - (RANK[a.action] || 0));
      return {
        instance: env.name || 'unnamed',
        at,
        silent: recommendations.length === 0 && verdicts.every((v) => v.verdict !== 'confirmed'),
        posture: snap.posture || {},
        repertoire: immune.receptors.map((r) => r.id),
        memory: immune.memory(),
        quarantine: Object.entries(state.quarantine).map(([subject, q]) => ({ subject, ...q })),
        fires: [...fires.values()],
        verdicts,
        recommendations,
        selfTest: api.selfTest(),
        vaccines: Object.values(state.vaccines).map((v) => ({ batch: v.batch, digest: v.digest, maker: v.maker, hops: v.hops, note: v.note, at: v.at, ageDays: ageDays(v.issued), boosterDue: isStale(v.issued) })),
        makers: api.makers(),
        singleWell: (() => { const hosts = new Set((snap.objects || []).filter((o) => o.kind === 'route').map((o) => o.facts.host)); return hosts.size === 1 ? [...hosts][0] : null; })(),
        tools: TOOLS.map((t) => t.name),
      };
      });
    },

    /** does anything this instance carries fire on itself? The first failure of every immune system, checked cheaply. */
    selfTest() {
      const snap = view();
      const self = snap.self || [];
      const p = purity({ receptors: immune.receptors }, self);
      return { ok: p.pure, contaminated: p.contaminated, tested: p.tested, examples: p.examples };
    },

    /** check a bundle, and install it only if both gates pass. Returns the full reasoning either way. */
    async vaccinate(bundle) {
      const snap = view();
      const verdict = accept(bundle, { trusted: trusted(), self: snap.self || [], withdrawn: state.withdrawn });
      if (!verdict.ok) return verdict;
      const took = immune.adopt(bundle.receptors);
      state.vaccines[verdict.digest] = { batch: bundle.batch, digest: verdict.digest, maker: verdict.maker, holder: verdict.holder, hops: verdict.hops, note: bundle.note || '', issued: bundle.issued || null, receptors: (bundle.receptors || []).map((r) => r.id), held: JSON.parse(JSON.stringify(bundle.receptors || [])), at: Date.now() };
      if (bundle.supersedes && state.vaccines[bundle.supersedes]) api._retireBatch(bundle.supersedes);
      await persist();
      return { ...verdict, installed: took.added, repertoire: took.repertoire };
    },

    /** what has been taken, and where each came from */
    vaccines: () => Object.values(state.vaccines).map((v) => ({ ...v })),

    /** the full report for one bundle without installing it: custody, purity, withdrawal */
    audit(bundle) {
      const snap = view();
      return { custody: verifyCustody(bundle, { trusted: trusted() }), purity: purity(bundle, snap.self || []), withdrawn: isWithdrawn(bundle, state.withdrawn), digest: digestOf(bundle), holder: holderOf(bundle) };
    },

    /** pass a bundle on. Only the holder can, and the hop is signed by this device. */
    handoff(bundle, to) {
      const dev = env.device && env.device();
      if (!dev) throw new Error('this instance has no device key to sign a handoff with');
      return vaccineHandoff(bundle, { from: dev, to, at: new Date().toISOString() });
    },

    /** forget a batch and take its receptors out, unless another installed batch (or the innate set) still needs
     *  them. Withdrawing or superseding uninstalls for real now; duplicates shared with a live batch stay live. */
    _retireBatch(digest) {
      const gone = state.vaccines[digest];
      if (!gone) return { retired: [], uninstalled: 0 };
      delete state.vaccines[digest];
      const innate = new Set(INNATE.map((r) => r.id));
      const live = new Set();
      for (const v of Object.values(state.vaccines)) for (const id of v.receptors || []) live.add(id);
      const drop = (gone.receptors || []).filter((id) => !innate.has(id) && !live.has(id));
      const r = immune.retire(drop);
      return { retired: r.retired, uninstalled: 1 };
    },

    /** a maker takes a batch back. Anyone else is refused, and the refusal is named rather than silent. */
    async withdrawBatch(bundle, why) {
      const dev = env.device && env.device();
      if (!dev || dev.pub !== bundle.maker) return { ok: false, why: 'only the maker can withdraw a batch' };
      const w = vaccineWithdraw(bundle, { maker: dev, why });
      state.withdrawn.push(w);
      const gone = Object.keys(state.vaccines).filter((d) => d === w.digest || state.vaccines[d].batch === w.batch);
      let retired = [];
      for (const d of gone) retired = retired.concat(api._retireBatch(d).retired);
      await persist();
      return { ok: true, withdrawal: w, uninstalled: gone.length, retired };
    },

    /** poll sources for new batches and decide each one: install, or hold for review with the reason named.
     *  Policy: { autoInstall (default false: held, never silent-installed), requireLineage (default true).
     *  A batch installs itself only when custody, trust, withdrawal and purity all pass AND it continues an
     *  installed line (supersedes names a held digest from the same maker). Starting a line needs a human.
     *  Nothing here throws for one bad candidate: failures are collected, not fatal. */
    async checkBoosters(candidates = [], policy = {}) {
      const { autoInstall = false, requireLineage = true } = policy || {};
      const installed = [], held = [], errors = [];
      const installedMap = () => new Map(Object.entries(state.vaccines).map(([d, v]) => [d, { maker: v.maker }]));
      for (const bundle of candidates || []) {
        try {
          const snap = view();
          const verdict = accept(bundle, { trusted: trusted(), self: snap.self || [], withdrawn: state.withdrawn });
          if (!verdict.ok) { held.push({ batch: bundle && bundle.batch, digest: verdict.digest || null, install: false, stage: verdict.stage, why: verdict.why }); continue; }
          const lin = lineageOf(bundle, installedMap());
          if (requireLineage && !lin.ok) { held.push({ batch: bundle.batch, digest: verdict.digest, install: false, stage: 'lineage', why: [lin.why + ': a new line needs a human first install'] }); continue; }
          if (!autoInstall) { held.push({ batch: bundle.batch, digest: verdict.digest, install: false, stage: 'review', why: ['passes every gate; held for review by policy'] }); continue; }
          const done = await api.vaccinate(bundle);
          if (done.ok) installed.push({ batch: bundle.batch, digest: done.digest, installed: done.installed });
          else held.push({ batch: bundle.batch, digest: done.digest || null, install: false, stage: done.stage, why: done.why });
        } catch (e) { errors.push({ batch: bundle && bundle.batch, error: String((e && e.message) || e) }); }
      }
      boosters.last = { at: Date.now(), checked: (candidates || []).length, installed: installed.length, held: held.length, errors: errors.length };
      await persist();
      return { installed, held, errors };
    },

    /** keep the boosters current on a timer. Off until started; one run at a time; a fetch failure is recorded,
     *  never thrown. The timer holds no log, no lock, no copy: stopping it leaves nothing behind. */
    startAutoBoost({ fetch, intervalMs = 24 * 3600 * 1000, policy } = {}) {
      if (typeof fetch !== 'function') throw new Error('auto-boost needs a fetch() returning candidate bundles');
      api.stopAutoBoost();
      let flying = false;
      const run = async () => {
        if (flying) return;
        flying = true;
        try { await api.checkBoosters(await fetch(), policy); }
        catch (e) { boosters.last = { at: Date.now(), checked: 0, installed: 0, held: 0, errors: 1, fetchError: String((e && e.message) || e) }; }
        finally { flying = false; }
      };
      boosters.timer = setInterval(() => { run().catch(() => {}); }, Math.max(50, intervalMs || 0));
      boosters.intervalMs = Math.max(50, intervalMs || 0);
      if (boosters.timer.unref) boosters.timer.unref();
      boosters.running = true;
      run().catch(() => {});
      return api.boosters();
    },

    /** stop the timer. What was installed stays installed; what was held stays held. */
    stopAutoBoost() { if (boosters.timer) { clearInterval(boosters.timer); boosters.timer = null; } boosters.running = false; return api.boosters(); },

    /** the booster clock: running or not, and what the last run decided. */
    boosters() { return { running: boosters.running, intervalMs: boosters.intervalMs, last: boosters.last }; },

    /** hold one object back. Local, reversible, and about the object only. */
    async quarantine(subject, reason) {
      if (!subject) return { ok: false, why: 'a quarantine needs an object' };
      state.quarantine[subject] = { at: Date.now(), reason: String(reason || 'held'), until: null };
      await persist();
      return { ok: true, subject, reason: String(reason || 'held'), local: true, reversible: true };
    },

    /** undo it */
    async release(subject) {
      const had = !!state.quarantine[subject];
      if (had) api.confirm(subject, false);
      delete state.quarantine[subject];
      await persist();
      return { ok: true, subject, released: had };
    },

    /** teach the organ what a held object turned out to be. ONLY a local operator action teaches: nothing the
     *  network says can call this, which is what keeps habituation and memory from being poisoned from afar. */
    confirm(subject, harm = true) {
      if (!subject) return { ok: false, why: 'confirm needs an object' };
      const snap = view();
      const taught = [];
      for (const o of snap.objects || []) {
        if (o.subject !== subject) continue;
        for (const r of immune.receptors) if (receptorFires(r, o) && !taught.includes(r.id)) { immune.learn(r.id, subject, harm ? 'harm' : 'benign'); taught.push(r.id); }
      }
      return { ok: true, subject, harm: !!harm, taught };
    },

    /** what the engine already counts */
    posture: () => view().posture || {},

    /** which entries count, and the named reason for each that does not. Delegates to the engine; never recomputed here. */
    verify() { return env.verify ? env.verify() : { counted: 0, uncounted: [] }; },

    /** what this device has read of each writer, and the places it healed. Delegates to the engine. */
    witness() { return env.witness ? env.witness() : null; },

    /** where repair is held back on this device's routes. Delegates to the engine. */
    repair() { return env.repair ? env.repair() : null; },

    /** rotate the space key and re-wrap it to the devices that remain. This is the real rekey, not a recommendation. */
    async rekey(pubs) { if (!env.rekey) return { ok: false, why: 'this instance cannot rekey' }; return env.rekey(pubs); },

    /** retract a grant or a link entry. This is the real revoke, not a recommendation. */
    async revoke(entryId, reason) { if (!env.revoke) return { ok: false, why: 'this instance cannot revoke' }; return env.revoke(entryId, reason); },

    /** the makers this instance will accept a vaccine from: the space root, then every pinned maker, each named. */
    makers() { return env.makers ? env.makers() : []; },

    /** drop everything local: vaccines taken, batches withdrawn, objects held */
    async forget() {
      state = { vaccines: {}, withdrawn: [], quarantine: {} };
      immune.forget();
      await persist();
      return { ok: true };
    },
  };
  return api;
}
