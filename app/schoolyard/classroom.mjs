// classroom.mjs: the schoolyard, watched. The same agent (desktop/drive-agent.cjs), the same pages (pages.mjs) and the
// same memory format, but the agent runs inside the page you are looking at, so any browser can show it learning.
// The model is still asked on this computer (Ollama). Its memory is its own file, apart from the agent's, so that
// forgetting everything to watch it learn again costs nothing.
//
//   node app/schoolyard/classroom.mjs [port]      then open the address it prints
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { EXERCISES } from './pages.mjs';
import { sleep } from './sleep.mjs';

const PORT = Number(process.argv[2]) || 8911;
const MEMORY = `${process.env.HOME}/.foldbase/classroom-hints.jsonl`;
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const body = (req) => new Promise((resolve) => { let s = ''; req.on('data', (d) => { s += d; }); req.on('end', () => resolve(s)); });
// the agent is one CommonJS file with no requires: given a module object, a browser runs it as it is
const agentScript = () => `(() => { const module = { exports: {} };\n${read(here('../../desktop/drive-agent.cjs'))}\nwindow.DriveAgent = module.exports; })();`;

const server = http.createServer(async (req, res) => {
  const send = (status, type, text) => { res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' }); res.end(text); };
  const json = (x) => send(200, 'application/json', JSON.stringify(x));
  const path = String(req.url || '/').split('?')[0];
  // only this computer, by its own name; and anything that writes must say it came from the classroom page
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(403, 'text/plain', 'not here');
  if (req.method !== 'GET' && req.headers['x-classroom'] !== '1') return send(403, 'text/plain', 'not from the classroom');
  try {
    if (req.method === 'GET' && path === '/') return send(200, 'text/html', read(here('classroom.html')));
    if (req.method === 'GET' && path === '/agent.js') return send(200, 'text/javascript', agentScript());
    if (req.method === 'GET' && path === '/lessons') return json(EXERCISES.map(({ id, goal, check, why }) => ({ id, goal, check, why })));
    if (req.method === 'GET' && path.startsWith('/x/')) { const ex = EXERCISES.find((x) => x.id === path.slice(3)); return ex ? send(200, 'text/html', ex.html) : send(404, 'text/plain', 'no such lesson'); }
    if (path === '/memory' && req.method === 'GET') return send(200, 'text/plain', read(MEMORY));
    if (path === '/memory' && req.method === 'POST') { fs.appendFileSync(MEMORY, await body(req)); return json({ ok: true }); }
    if (path === '/memory' && req.method === 'DELETE') { fs.rmSync(MEMORY, { force: true }); return json({ ok: true }); }
    if (path === '/sleep' && req.method === 'POST') return json(sleep(MEMORY));
    if (path === '/ask' && req.method === 'POST') {
      const { model, prompt, tokens = 8 } = JSON.parse(await body(req));
      const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0, num_predict: tokens } }) });
      return json({ response: String((await r.json()).response || '').trim() });
    }
    return send(404, 'text/plain', 'nothing here');
  } catch (e) { return send(500, 'text/plain', String((e && e.message) || e)); }
});
fs.mkdirSync(`${process.env.HOME}/.foldbase`, { recursive: true });
server.listen(PORT, '127.0.0.1', () => console.log(`the classroom is at http://127.0.0.1:${PORT}/  (memory: ${MEMORY})`));
