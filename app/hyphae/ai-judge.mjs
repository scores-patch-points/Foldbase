// ai-judge.mjs: runs ai-judge.py as a child of this process and talks to it over its own pipes: no port another program could stand in for. Node only.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function startJudge({ python, model = 'en_core_web_lg', script = new URL('./ai-judge.py', import.meta.url), timeoutMs = 60_000, log = () => {} }) {   // typed gap: the wait
  const child = spawn(python, ['-I', '-X', 'utf8', fileURLToPath(script), model], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  const waiting = []; let buffer = '', gone = null;
  const end = (why) => { gone ||= new Error(why); for (const w of waiting.splice(0)) w.reject(gone); };
  child.on('error', (e) => end(`the judge did not start: ${e.message}`)); child.on('exit', () => end('the judge stopped'));
  child.stdin.on('error', () => {}); child.stderr.on('data', () => {});   // its own words may hold the text: not kept
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => { buffer += d; let at; while ((at = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, at); buffer = buffer.slice(at + 1); const w = waiting.shift(); if (w) try { w.resolve(JSON.parse(line)); } catch (e) { w.reject(e); } } });
  const next = () => new Promise((resolve, reject) => {
    if (gone) return reject(gone);
    const t = setTimeout(() => { child.kill(); end('the judge took too long'); }, timeoutMs), done = (f) => (v) => { clearTimeout(t); f(v); };
    waiting.push({ resolve: done(resolve), reject: done(reject) });
  });
  const ready = next(); ready.catch((e) => log(e.message));
  const judge = async (texts) => { await ready; const answer = next(); if (!gone) child.stdin.write(`${JSON.stringify(texts)}\n`); return answer; };
  judge.ready = ready; judge.close = () => { end('the judge was closed'); child.kill(); };
  return judge;
}
