// slot-room.mjs: the date-box test on a real page. The page renders each case as a form, reads the wholes back from the
// DOM (label, fieldset legend, heading, button), and this server judges them. node slot-room.mjs, then localhost:8918.
// SPLIT=dev (default) or held. A held run is read ONCE: a second is REUSED.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openReader } from './slot-reader.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SPLIT = process.env.SPLIT === 'held' ? 'held' : 'dev';
const PORT = Number(process.env.PORT || 8918);
const OUT = path.join(HERE, 'failures/2026-12-14/slot-results.jsonl');
const cases = JSON.parse(fs.readFileSync(path.join(HERE, `slot-cases-${SPLIT}.json`), 'utf8'));
const reader = await openReader();
if (reader.gap) { console.error(reader); process.exit(1); }

const send = (res, type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
http.createServer((req, res) => {
  if (req.url === '/') return send(res, 'text/html; charset=utf-8', fs.readFileSync(path.join(HERE, 'slot-room.html')));
  // the page gets the forms, never the gold
  if (req.url === '/cases') return send(res, 'application/json', JSON.stringify({ split: SPLIT, cases: cases.map(({ gold, ...c }) => c) }));
  if (req.method !== 'POST' || req.url !== '/judge') { res.writeHead(404); return res.end(); }
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    const { id, request, form } = JSON.parse(body);
    const gold = cases.find((c) => c.id === id).gold;
    const judged = reader.judgeForm(request, form);
    const mark = (w) => (w === gold ? 'right' : w === 'ask' ? 'needless ask' : 'wrong write');
    const everyBox = form.slots.every((_, i) => i === gold) ? 'right' : 'wrong write';
    const row = { split: SPLIT, id, request, form, gold, ...judged, marks: { strict: mark(judged.strict), oneConfirmed: mark(judged.oneConfirmed), baseline: everyBox }, at: new Date().toISOString() };
    fs.appendFileSync(OUT, `${JSON.stringify(row)}\n`);
    send(res, 'application/json', JSON.stringify(row));
  });
}).listen(PORT, '127.0.0.1', () => console.log(`slot room (${SPLIT}) on http://localhost:${PORT}`));
