// The old MCP door is closed: with any key, every call gets one sentence and nothing is read.   node --test facade/test-mcp.mjs
import { test } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

test('mcp: an assistant still set up with it is told what to do, and the server is never asked', async (t) => {
  let asked = 0; const s = http.createServer((q, r) => { asked++; r.end('[]'); }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => s.close());
  const p = spawn(process.execPath, [fileURLToPath(new URL('./mcp.mjs', import.meta.url)), `--url=http://127.0.0.1:${s.address().port}`, '--key=eok_made-up'], { stdio: ['pipe', 'pipe', 'inherit'] }); t.after(() => p.kill());
  const got = new Map(); let buf = '', n = 0; p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); got.get(m.id)(m); } });
  const call = (method, params) => new Promise((r) => { got.set(++n, r); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  assert.equal((await call('initialize', {})).result.serverInfo.name, 'eodb');
  for (const name of ['query', 'say', 'who', 'share', 'closed']) {
    const { result } = await call('tools/call', { name, arguments: { query: 'SEG(sources)' } });
    assert.equal(result.isError, true); assert.match(result.content[0].text, /^This connection is closed: .*foldbase-mcp.*foldbase lease.*\.$/);
  }
  assert.equal(asked, 0);
});
