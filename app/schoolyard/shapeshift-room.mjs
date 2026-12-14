// shapeshift-room.mjs: exam 6, watched: the same job on the owner's calendar page as it redesigns itself.
//   node app/schoolyard/shapeshift-room.mjs [port]     then open the address it prints
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.argv[2]) || 8916;
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const read = (p) => fs.readFileSync(here(p), 'utf8');
// the owner's page is kept outside the repo (its wording trips the repo's word scan); its sha is in shapeshift-STAMP.txt
const APP = process.env.SHAPESHIFT_APP || `${process.env.HOME}/.foldbase/exams/shapeshift-app.html`;
const agentScript = () => `(() => { const module = { exports: {} };\n${read('../../desktop/drive-agent.cjs')}\nwindow.DriveAgent = module.exports; })();`;
const FILES = { '/': ['text/html', 'shapeshift-room.html'], '/app': ['text/html', APP], '/doer.mjs': ['text/javascript', 'doer.mjs'], '/tasks': ['application/json', 'shapeshift-tasks.json'] };

const server = http.createServer((req, res) => {
  const send = (status, type, text) => { res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' }); res.end(text); };
  const path = String(req.url || '/').split('?')[0];
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(403, 'text/plain', 'not here');
  if (req.method === 'GET') {
    if (path === '/agent.js') return send(200, 'text/javascript', agentScript());
    return FILES[path] ? send(200, FILES[path][0], (FILES[path][1] === APP ? fs.readFileSync(APP, 'utf8') : read(FILES[path][1]))) : send(404, 'text/plain', 'nothing here');
  }
  if (req.headers['x-room'] !== '1') return send(403, 'text/plain', 'not from the room');
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > 100000) req.destroy(); });
  req.on('end', async () => {
    try {
      const x = JSON.parse(body);
      if (path === '/ask') {
        const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt: x.prompt, format: x.schema, stream: false, options: { temperature: 0, num_predict: 120 } }), signal: AbortSignal.timeout(180000) });
        let out = {};
        try { out = JSON.parse((await r.json()).response); } catch { /* an answer cut short is no answer */ }
        return send(200, 'application/json', JSON.stringify(out));
      }
      if (path === '/result') { fs.appendFileSync(here('failures/2026-12-14/shapeshift-results.jsonl'), JSON.stringify({ ...x, at: new Date().toISOString() }) + '\n'); return send(200, 'application/json', '{"ok":true}'); }
      return send(404, 'text/plain', 'nothing here');
    } catch (e) { return send(500, 'text/plain', String((e && e.message) || e)); }
  });
});
server.listen(PORT, '127.0.0.1', () => console.log(`the shapeshifting room is at http://127.0.0.1:${PORT}/`));
