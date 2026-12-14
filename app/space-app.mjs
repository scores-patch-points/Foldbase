// space-app.mjs: what Foldbase adds to a space, over the space's own `append`, `view`, `viewAll` and `kept` and nothing else: turn a file into a table, land rows, fold the log into tables, run SQL over them, export, and run and
// record automations, and say which addresses a link narrowed to some databases keeps. None of it is the substrate's (a space does not know what a table is), so none of it is in engine.mjs. The engine applies `withApp` to a space by default; a program with its own kinds
// (`openSpace({ kinds })`) gets none of it, and can pass its own list in `extend`. The code below is moved verbatim from the engine (SEAM.md, third cut).
import * as core from './vendor/pharos/core.mjs';
import * as Tab from './tabular.mjs';
import * as Rel from './relational.mjs';
import * as Automation from './automation.mjs';
import * as Project from './project.mjs';

const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const te = new TextEncoder();

/** add Foldbase's table and automation methods to a space, and give it back */
export function withApp(space) {
  Object.assign(space, {
    /** turn a file's bytes (CSV/TSV/JSON/JSONL) into a table: infer field types and land the rows. Returns { tableId, fields, rows }. */
    importTable({ name, bytes, type = '', ws = 'w1' } = {}) {
      const t = Tab.parse(bytes, name, type);
      return space.landTable({ name, columns: t.columns, rows: t.rows, ws });
    },
    /** land already-shaped rows (name-keyed objects) as a table — the ingest primitive. Creates a table, or appends to one of the same name.
     *  With a `key`, ids are CONTENT-DERIVED (idempotent): two devices ingesting the same source produce the same table/field/row ids, so a
     *  concurrent double-run converges to one canonical table (the fold dedupes by id). */
    landTable({ name = 'Imported', columns, rows = [], ws = 'w1', append = false, key, by } = {}) {
      columns = columns && columns.length ? columns : (rows.length ? Object.keys(rows[0]) : []);
      rows = (rows || []).map((r) => (r && typeof r === 'object' && !Array.isArray(r) ? r : { value: r }));
      if (key) {
        const h12 = (s) => hex(core.sha256(te.encode(s))).slice(0, 12);
        const tbId = `t${h12(key)}`;
        const fieldIds = columns.map((c) => `f${h12(`${key}\u0000${c}`)}`);
        const existing = Rel.materialize(space.view()).tables.find((t) => t.id === tbId);
        if (!existing) {
          space.append('tb+', { id: tbId, ws, name, std: null });
          for (let i = 0; i < columns.length; i++) space.append('fld+', { tb: tbId, id: fieldIds[i], n: columns[i], t: Tab.inferType(rows.map((r) => r[columns[i]])) });
        } else {
          for (let i = 0; i < columns.length; i++) if (!existing.columns.some((c) => c.id === fieldIds[i])) space.append('fld+', { tb: tbId, id: fieldIds[i], n: columns[i], t: Tab.inferType(rows.map((r) => r[columns[i]])) });
        }
        const have = new Set(existing ? existing.rows.map((r) => r.id) : []);
        const rr = rows.map((r) => ({ id: `r${h12(`${key}\u0000${core.canonical(r)}`)}`, v: Object.fromEntries(columns.map((c, i) => [fieldIds[i], r[c]])) })).filter((r) => !have.has(r.id));
        if (rr.length) space.append('rows+', { tb: tbId, rows: rr, src: { name, ...(by ? { by } : {}) } });
        return { tableId: tbId, fields: fieldIds.length, rows: rr.length };
      }
      if (append) {
        const existing = Rel.materialize(space.view()).tables.find((t) => t.ws === ws && t.name === name);
        if (existing) {
          const base = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
          const fieldMap = new Map(existing.columns.map((c) => [c.name, c.id]));
          for (const c of columns) if (!fieldMap.has(c)) { const id = `f${base}${fieldMap.size}`; space.append('fld+', { tb: existing.id, id, n: c, t: Tab.inferType(rows.map((r) => r[c])) }); fieldMap.set(c, id); }
          const rr = rows.map((r, i) => ({ id: `r${base}${i}`, v: Object.fromEntries(columns.map((c) => [fieldMap.get(c), r[c]])) }));
          space.append('rows+', { tb: existing.id, rows: rr, src: { name, ...(by ? { by } : {}) } });
          return { tableId: existing.id, fields: fieldMap.size, rows: rr.length };
        }
      }
      const spec = Tab.tableSpec({ name, columns, rows });
      const base = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const tbId = `t${base}`;
      space.append('tb+', { id: tbId, ws, name: spec.name, std: null });
      const fields = spec.fields.map((f, i) => ({ id: `f${base}${i}`, ...f }));
      for (const f of fields) space.append('fld+', { tb: tbId, id: f.id, n: f.n, t: f.t });
      space.append('rows+', { tb: tbId, rows: spec.rows.map((r, i) => ({ id: `r${base}${i}`, v: Object.fromEntries(fields.map((f) => [f.id, r[f.n]])) })), ...(by ? { src: { name, by } } : {}) });
      return { tableId: tbId, fields: fields.length, rows: spec.rows.length };
    },
    /** fold the log into named tables (the relational view). Everything is derived — a deletable cache. */
    materialize() { return Rel.materialize(space.view()); },
    /** run a SQL query over the materialized tables. */
    sql(q) { return Rel.select(space.materialize(), q); },
    /** convert the log (or one table/workspace) into any projected format; records a `vfile` entry. */
    convert(opts) { return Project.convert(space, opts); },
    /** run an automation graph; ctx may add { fetch, askModel, fs }. The run and every node result become entries (the audit trail). */
    async runAutomation(graph, ctx = {}) {
      const trigger = Automation.triggerOf(graph);
      const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const claimId = ctx.claimId || null;
      space.append('auto-run+', { id: runId, auto: graph.name || null, trigger: trigger.type, triggerId: ctx.triggerId || null, eventId: ctx.eventId || null, claimId, ts: Date.now() }, claimId ? [claimId] : undefined);
      const result = await Automation.runAutomation(graph, { space, ...ctx, automation: graph.name });
      for (const id of result.order) {
        const r = result.results[id];
        const n = (graph.nodes || []).find((x) => x.id === id) || {};
        space.append('auto-node+', { run: runId, node: id, type: n.type || null, ok: r.ok, error: r.error, output: r.output });
      }
      const okCount = result.order.filter((id) => result.results[id] && result.results[id].ok).length;
      space.append('auto-node+', { run: runId, node: '$done', type: null, ok: result.ok, error: null, output: { ok: result.ok, counts: { nodes: result.order.length, ok: okCount } } });
      return { ...result, runId };
    },
    /** register a trigger for an automation — an entry any peer can read. Peers act on it, no one orchestrates it. */
    registerTrigger({ id, auto, type, path, cron, intervalMs, tb, at, from } = {}) {
      const t = { id: id || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, auto: auto || null, type: type || 'manual', path: path || null, cron: cron || null, intervalMs: intervalMs || null, last: null, next: null, ...(tb ? { tb } : {}), ...(at ? { at } : {}), ...(from ? { from } : {}) };
      const entry = space.append('auto-trigger+', t);
      return { ...t, eid: entry.id };
    },
    /** read the audit trail: every automation definition, run, node result, trigger and claim, in order. */
    automationLog() { return space.view().filter((e) => ['auto+', 'auto-run+', 'auto-node+', 'auto-trigger+', 'auto-event+', 'auto-claim+'].includes(e.op)); },
    // what a narrowed link keeps, in Foldbase's parts: a database (a ws+), its tables (tb+, with the addresses of their fields, rows, cells, forms and maps) and its files (file+).
    // The engine asks `normScope` when share() or mirrorLink() is given a scope, and keeps the prefixes it gets back; it knows no database. Moved verbatim from engine.mjs, where 4924e1a had put them.
    keptWhere() {
      var kept = space.kept();
      if (!kept) return 'the whole space';
      var names = {};
      try { for (var e of space.viewAll()) if (e.op === 'ws+' && e.body && e.body.id) names[e.body.id] = e.body.name || e.body.id; } catch (err) {}
      return kept.dbs.map(function (id) { return names[id] || id; }).join(', ');
    },
    normScope(scope) {
      if (scope === undefined || scope === null) return null;
      var raw = Array.isArray(scope.dbs) ? scope.dbs : [];
      var dbs = [];
      for (var i = 0; i < raw.length; i++) { var id = String(raw[i]); if (dbs.indexOf(id) < 0) dbs.push(id); }
      if (!dbs.length) throw new core.PharosError('BAD_SCOPE', 'pick at least one database, or the whole space');
      for (var j = 0; j < dbs.length; j++) { var n = dbs[j]; if (!n || n.length > 200 || n.indexOf(',') >= 0) throw new core.PharosError('BAD_SCOPE', 'a database name cannot hold that'); }
      var known = {};
      for (var e of space.viewAll()) if (e.op === 'ws+' && e.body && e.body.id) known[e.body.id] = true;
      var missing = dbs.filter(function (x) { return !known[x]; });
      if (missing.length) throw new core.PharosError('BAD_SCOPE', 'no such database here: ' + missing.join(', '));
      return { dbs: dbs, prefixes: space.expandScope(dbs) };
    },
    expandScope(dbs) {
      var out = [];
      var seen = {};
      var put = function (p) { if (!seen[p]) { seen[p] = true; out.push(p); } };
      for (var e of space.viewAll()) {
        if (!e.body) continue;
        if (e.op === 'ws+' && dbs.indexOf(e.body.id) >= 0) put('ws:' + e.body.id);
        else if (e.op === 'tb+' && dbs.indexOf(e.body.ws) >= 0 && e.body.id) {
          put('tb:' + e.body.id);
          var ks = ['fld', 'row', 'rows', 'cell', 'form', 'map'];
          for (var k of ks) put(k + ':' + e.body.id + ':');
        }
        else if (e.op === 'file+' && dbs.indexOf(e.body.ws) >= 0 && e.body.hash) put('file:' + e.body.hash + ':');
      }
      return out.sort();
    }
  });
  return space;
}
