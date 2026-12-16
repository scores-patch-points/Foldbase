// ask-room.mjs: type a request in any language. The learner presses when it is sure and asks you when it is not, and
// learns from your answer. It has had exam 1's training (100,000 MASSIVE train lessons); "sure" is unsure.mjs's rule.
// What you tell it is kept in ~/.foldbase/exams/runs/asked-answers.jsonl, corrections of sure presses included.
//
//   node app/schoolyard/ask-room.mjs [port]     then open the address it prints
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { HOME, DATA, LABELS, rng, shuffle, locales } from './massive-items.mjs';
import { createLearner } from './traces.mjs';
import { cutFor, decide } from './unsure.mjs';

const PORT = Number(process.argv[2]) || 8913, ALL = Object.values(LABELS);
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const ANSWERS = `${HOME}/.foldbase/exams/runs/asked-answers.jsonl`;
fs.mkdirSync(`${HOME}/.foldbase/exams/runs`, { recursive: true });
const plain = (text) => String(text).normalize('NFKC').toLowerCase().split(' ').filter(Boolean).join(' ');

let ready = false, learner, cut, samples = [], english = new Map();
const told = new Map();   // a request you have answered before is simply remembered
const counts = { pressed: 0, asked: 0, told: 0, corrected: 0 };

async function load() {
  const train = [];
  for (const locale of locales()) {
    for (const line of fs.readFileSync(`${DATA}/${locale}.jsonl`, 'utf8').split('\n')) {
      if (!line) continue;
      const x = JSON.parse(line);
      if (!LABELS[x.intent]) continue;
      if (x.partition === 'train') train.push([x.utt, LABELS[x.intent]]);
      else if (x.partition === 'dev') { samples.push({ locale, id: x.id, utt: x.utt, want: LABELS[x.intent] }); if (locale === 'en-US') english.set(x.id, x.utt); }
    }
    await new Promise((r) => setImmediate(r));
  }
  const order = shuffle(train, rng(20261215));
  learner = createLearner();
  for (let i = 0; i < 100000; i++) { learner.learn(order[i][0], order[i][1]); if (i % 2000 === 0) await new Promise((r) => setImmediate(r)); }
  cut = cutFor(order.slice(101500, 104500).map(([utt, right]) => { const j = learner.judge(utt); return { margin: j.margin, right: j.order[0] === right }; }));
  try { for (const l of fs.readFileSync(ANSWERS, 'utf8').split('\n').filter(Boolean)) { const x = JSON.parse(l); if (x.button) { told.set(plain(x.text), x.button); learner.learn(x.text, x.button); } } } catch { /* nothing told yet */ }
  ready = true;
  console.log('ready');
}

const server = http.createServer((req, res) => {
  const send = (status, type, text) => { res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' }); res.end(text); };
  const json = (x) => send(200, 'application/json', JSON.stringify(x));
  const path = String(req.url || '/').split('?')[0];
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(403, 'text/plain', 'not here');
  if (req.method === 'GET' && path === '/') return send(200, 'text/html', fs.readFileSync(here('ask-room.html'), 'utf8'));
  if (req.method === 'GET' && path === '/state') return json({ ready, buttons: [...ALL].sort(), counts });
  if (!ready) return send(503, 'text/plain', 'still learning its lessons');
  if (req.method === 'GET' && path === '/sample') { const x = samples[Math.floor(Math.random() * samples.length)]; return json({ ...x, english: english.get(x.id) }); }
  if (req.method !== 'POST' || req.headers['x-room'] !== '1') return send(404, 'text/plain', 'nothing here');
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > 10000) req.destroy(); });
  req.on('end', () => {
    try {
      const x = JSON.parse(body), text = String(x.text || '').trim();
      if (!text) return send(400, 'text/plain', 'no request');
      if (path === '/read') {
        const remembered = told.get(plain(text));
        if (remembered) { counts.pressed++; return json({ ask: false, got: remembered, remembered: true }); }
        const d = decide(learner, cut, text, ALL);
        counts[d.ask ? 'asked' : 'pressed']++;
        return json(d);
      }
      if (path === '/answer') {
        const button = ALL.includes(x.button) ? x.button : null;
        fs.appendFileSync(ANSWERS, JSON.stringify({ text, button, was: x.was, means: x.means || null, offered: x.offered || null, at: new Date().toISOString() }) + '\n');
        counts.told++;
        if (x.was === 'pressed' && button !== x.means) counts.corrected++;
        if (button) { told.set(plain(text), button); learner.learn(text, button); }
        return json({ ok: true, counts });
      }
      return send(404, 'text/plain', 'nothing here');
    } catch (e) { return send(500, 'text/plain', String((e && e.message) || e)); }
  });
});
server.listen(PORT, '127.0.0.1', () => { console.log(`the asking room is at http://127.0.0.1:${PORT}/ (learning its lessons first)`); load(); });
