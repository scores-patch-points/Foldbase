// lease.mjs: the command that gives an outside agent a lease and ends it (keys/def-pattern/agent-lease.mjs). Node only.
//   FOLDBASE_LEASE=lease.jsonl foldbase-mcp   then serves that agent under the lease (connect/leased.mjs).
import fs from 'node:fs';
import { grant, revoke, fromLines, LeaseError } from '../keys/def-pattern/agent-lease.mjs';
import { want as asWant } from '../keys/sig-ground/agent-want.mjs';
// `node app/connect/lease.mjs grant --agent NAME --purpose WORDS --mode gated|sealed --for 2h [--open-field Table.Field ...] --out lease.jsonl`
// `node app/connect/lease.mjs revoke --file lease.jsonl [--why WORDS]`
{
  const args = process.argv.slice(3), flag = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; }, all = (n) => args.flatMap((a, i) => (a === `--${n}` ? [args[i + 1]] : []));
  const UNIT = { m: 60e3, h: 3600e3, d: 86400e3 };
  const dur = (s) => { const u = String(s).slice(-1), n = Number(String(s).slice(0, -1)); if (!UNIT[u] || !Number.isFinite(n) || n <= 0) throw new LeaseError('NO_EXPIRY', '--for takes a length such as 30m, 2h or 7d'); return n * UNIT[u]; };
  try {
    if (process.argv[2] === 'grant') {
      const l = grant(asWant({ agent: flag('agent'), purpose: flag('purpose'), mode: flag('mode') || 'gated' }), { expires: Date.now() + dur(flag('for')), open: { fields: all('open-field'), files: all('open-file') } });
      if (!flag('out')) throw new LeaseError('SHAPE', '--out names the lease file');
      fs.appendFileSync(flag('out'), JSON.stringify(l) + '\n'); console.log(`lease ${l.id} for ${l.agent} (${l.mode}) until ${new Date(l.expires).toISOString()}`);
    } else if (process.argv[2] === 'revoke') {
      const { lease } = fromLines(fs.readFileSync(flag('file'), 'utf8')); fs.appendFileSync(flag('file'), JSON.stringify(revoke(lease, { why: flag('why') })) + '\n'); console.log(`lease ${lease.id} ended`);
    } else console.log('usage: agent-lease.mjs grant|revoke (see the top of this file)');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
