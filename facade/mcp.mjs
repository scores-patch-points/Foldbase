#!/usr/bin/env node
// mcp.mjs: closed. It gave an AI the whole log, unsealed and unrecorded. An assistant still set up with it is told what to do instead, whatever key it holds.
export const CLOSED = 'This connection is closed: in the assistant\'s settings, replace it with foldbase-mcp and a lease from `foldbase lease` (see "Use Foldbase from an AI assistant" in the README).';

const respond = (id, more) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...more })}\n`);
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (!m || m.id === undefined) continue;
    if (m.method === 'initialize') respond(m.id, { result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'eodb', version: '2.0.0' }, instructions: CLOSED } });
    else if (m.method === 'ping') respond(m.id, { result: {} });
    else if (m.method === 'tools/list') respond(m.id, { result: { tools: [{ name: 'closed', description: CLOSED, inputSchema: { type: 'object', properties: {} } }] } });
    else if (m.method === 'tools/call') respond(m.id, { result: { content: [{ type: 'text', text: CLOSED }], isError: true } });
    else respond(m.id, { error: { code: -32601, message: CLOSED } });
  }
});
