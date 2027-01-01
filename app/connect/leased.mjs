// leased.mjs: the door that applies a lease (keys/def-pattern/agent-lease.mjs) to the tools an outside agent calls over MCP, the HTTP API and the command line. callTool (tools.mjs) hands every call here when the connection is on a lease.
// A lease is a JSON-lines file (FOLDBASE_LEASE=path); it is read AGAIN at each call, so ending it (a revocation line, or deleting the file) takes effect on the next one, and a file that is gone or unreadable refuses: the door fails closed.
// What is released leaves as EOT that Gary has read (hyphae/ai-eot.mjs), and in no other shape. No field is opened to an AI as it stands: `open.fields` in an older lease is not looked at.
// Only space_overview and query are released: search, documents and files hold free text, which stays home until the reader is wired to the gate (keys/seg-ground/agent-gate.mjs).
import fs from 'node:fs';
import { Refused, model } from './data.mjs';
import { check, fromLines, LeaseError, makeGate } from '../hyphae/agent.mjs';
import { overviewLines, rowLines, handOver } from '../hyphae/ai-eot.mjs';
import { grant } from '../keys/def-pattern/agent-lease.mjs';

/** An error whose words the gate wrote: they name no real thing. It is the only kind of error an outside agent is told. Anything else that goes wrong while serving one (a folder path, a file-system message, a library's text: connect/session.mjs
 *  says "the copy in /home/<person>/... is sealed") is the OWNER's to read, so it becomes one fixed sentence, keeps its status class, and travels in `cause` for the owner's own log (mcp.mjs writes it to stderr, which is not the agent's channel).
 *  Found by test/gate-falsify-wire.test.mjs: the first run returned the owner's folder path to a leased agent. */
export class Said extends Refused { constructor(message, status = 400, cause) { super(message, status); if (cause) this.cause = cause; } }
const said = (e) => (e instanceof Said ? e : new Said('the door could not answer that. The reason is shown to the owner, not to an outside agent', e && e.status >= 400 && e.status < 600 ? e.status : 500, e));
const WHY_NOT = 'a lease releases space_overview and query only: the rest holds free text, and the reader that could say where a name is in a sentence is not given to this door';

/** read the lease file now: the lease and who ended it */
export function current(file) {
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch { throw new LeaseError('NO_LEASE', 'the lease file is gone or unreadable, so the lease is treated as ended'); }
  return fromLines(text);
}

/** one row of the audit (hyphae/ai-journal.mjs). A door with a journal answers only what it could write down first. */
const note = async (session, row) => { (session.audit ||= []).push(row); await session.o.onAudit?.(row); };

export const gateOf = (session, lease) => {
  if (!session.gate || session.gate.leaseId !== lease.id) { session.gate = makeGate(lease, { referentsOf: session.o.referentsOf, wall: session.o.wall, audit: (row) => note(session, row) }); session.gate.leaseId = lease.id; }
  return session.gate;
};

const released = (gate, lines, more = {}) => ({ mode: gate.mode, eot: handOver(lines), ...more });

function overview(m, gate) {
  const of = (kind) => m.docs.filter((d) => d.kind === kind).length;
  return released(gate, overviewLines(gate, m.tables, { notes: of('note'), documents: of('doc'), spreadsheets: of('sheet'), files: m.files.length, forms: m.forms.length }));
}

async function query(m, gate, a) {
  if (a.sql) throw new Said('a SELECT names the real tables and fields, and the gate cannot rewrite it: read a table by its handle', 403);
  const at = gate.resolve(a.table);
  if (!at || at.table !== undefined) throw new Said('there is no table with that handle: call space_overview first and use the handle it gives', 404);
  const t = m.tables.find((x) => x.ws === at.ws && x.name === at.name);
  if (!t) throw new Said('that table is no longer there', 404);
  const limit = Math.min(200, Math.max(1, Number(a.limit) || 50)), offset = Math.max(0, Number(a.offset) || 0), total = t.rows.length, page = t.rows.slice(offset, offset + limit);
  const lines = await rowLines(gate, t, page);
  return released(gate, lines.length ? lines : overviewLines(gate, [t]), gate.mode === 'sealed' ? {} : { total, ...(offset + limit < total ? { next_offset: offset + limit } : {}) });
}

/** no lease file, and the assistant's model is off this device (ai-doors.mjs): gated, the two tools the gate knows how to release, for as long as this process runs */
const gatedByDefault = (session) => ({ revoked: [], lease: (session.defaultLease ||= grant({ agent: 'assistant', purpose: 'no lease was written', mode: 'gated', tools: [] }, { expires: Date.now() + 366 * 86_400_000 })) });

export async function leasedCall(session, tool, validate, raw) {
  try { return await serve(session, tool, validate, raw); } catch (e) { throw said(e); }   // the one place an outside agent's error is decided
}
async function serve(session, tool, validate, raw) {
  let rec; try { rec = session.o.leaseNow ? session.o.leaseNow() : session.o.leaseFile ? current(session.o.leaseFile) : gatedByDefault(session); check(rec.lease, tool.name, { revoked: rec.revoked }); }
  catch (e) { if (e instanceof LeaseError) throw new Said(e.code === 'TOOL' ? `${e.message}. ${WHY_NOT}` : e.message, 403); throw e; }
  let args; try { args = validate(raw); } catch (e) { throw e instanceof Refused ? new Said(e.message, e.status) : e; }   // schema words and the agent's own keys: nothing from the space
  const gate = gateOf(session, rec.lease);
  return gate.run(tool.name, () => session.one(async () => { const m = model(await session.fresh()); return tool.name === 'space_overview' ? overview(m, gate) : query(m, gate, args); }));
}
