// doer-room.mjs: exam 5, watched. The doer (doer.mjs) works a page (doer-app.html) with the real agent's driver, in the
// browser you look at; the model is asked on this computer. Every outcome is written down.
//   node app/schoolyard/doer-room.mjs [port]     then open the address it prints
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.argv[2]) || 8914;
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const read = (p) => fs.readFileSync(here(p), 'utf8');
const agentScript = () => `(() => { const module = { exports: {} };\n${read('../../desktop/drive-agent.cjs')}\nwindow.DriveAgent = module.exports; })();`;

const server = http.createServer((req, res) => {
  const send = (status, type, text) => { res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' }); res.end(text); };
  const path = String(req.url || '/').split('?')[0];
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(403, 'text/plain', 'not here');
  if (req.method === 'GET') {
    if (path === '/') return send(200, 'text/html', read('doer-room.html'));
    if (path === '/app') return send(200, 'text/html', read('doer-app.html'));
    if (path === '/agent.js') return send(200, 'text/javascript', agentScript());
    if (path === '/doer.mjs' || path === '/doer-score.mjs') return send(200, 'text/javascript', read(`.${path}`));
    if (path === '/tasks') return send(200, 'application/json', read('doer-tasks.json'));
    return send(404, 'text/plain', 'nothing here');
  }
  if (req.headers['x-room'] !== '1') return send(403, 'text/plain', 'not from the room');
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > 100000) req.destroy(); });
  req.on('end', async () => {
    try {
      const x = JSON.parse(body);
      if (path === '/ask') {
        const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: ['gemma2:2b', 'qwen2.5-coder:1.5b', 'smollm2:1.7b'].includes(x.model) ? x.model : 'gemma2:2b', prompt: x.prompt, format: x.schema, stream: false, options: { temperature: 0, num_predict: 250 } }), signal: AbortSignal.timeout(120000) });
        let out = {};
        try { out = JSON.parse((await r.json()).response); } catch { /* an answer cut short is no answer */ }
        return send(200, 'application/json', JSON.stringify(out));
      }
      if (path === '/result') { fs.appendFileSync(here('failures/2026-12-14/doer-results.jsonl'), JSON.stringify({ ...x, at: new Date().toISOString() }) + '\n'); return send(200, 'application/json', '{"ok":true}'); }
      return send(404, 'text/plain', 'nothing here');
    } catch (e) { return send(500, 'text/plain', String((e && e.message) || e)); }
  });
});
server.listen(PORT, '127.0.0.1', () => console.log(`the doing room is at http://127.0.0.1:${PORT}/`));
