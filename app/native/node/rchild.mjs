// a process is a worker that runs the same file, with the same arguments and environment, and lines in and out
import { S, newPid } from './sys.mjs';
import { Emitter } from './events.mjs';
/** a program that is none of the parts' own: done here where tools.mjs can, else it is not on this machine, as Node says it */
function program(name, args) {
  const c = new Emitter(), held = []; c.pid = newPid(); c.stdout = new Emitter(); c.stderr = new Emitter(); c.stdin = new Emitter(); c.kill = () => {}; c.unref = c.ref = () => c;
  const gone = () => { const e = new Error(`spawn ${name} ENOENT`); e.code = 'ENOENT'; c.emit('error', e); };
  c.stdin.write = (b) => (held.push(typeof b === 'string' ? Buffer.from(b) : b), true);
  c.stdin.end = (b) => { if (b) c.stdin.write(b); import('./tools.mjs').then(async ({ TOOLS }) => { if (!TOOLS[name]) return gone(); let code = 0; try { c.stdout.emit('data', Buffer.from(await TOOLS[name](args, Buffer.concat(held)))); } catch (e) { c.stderr.emit('data', String(e.message ?? e)); code = 1; } c.emit('exit', code, null); c.emit('close', code, null); }); };
  return c;
}
export function spawn(_node, args, opts = {}) {
  if (_node !== process.execPath) return program(String(_node), args);
  const at = args.findIndex((a) => !String(a).startsWith('--')), file = String(args[at]), c = new Emitter(), ch = new MessageChannel(); c.pid = newPid();
  const w = new Worker(new URL('../boot.mjs', import.meta.url), { type: 'module' });
  S.port.postMessage({ op: 'port', port: ch.port1, pid: c.pid }, [ch.port1]);
  w.postMessage({ port: ch.port2, pid: c.pid, env: { ...(opts.env ?? process.env) }, argv: ['node', file, ...args.slice(at + 1).map(String)], once: !!opts.once }, [ch.port2]);
  c.stdout = new Emitter(); c.stderr = new Emitter(); c.stdin = new Emitter(); let over = false;
  c.stdin.write = (s) => (w.postMessage({ t: 'in', s: String(s) }), true); c.stdin.end = () => w.postMessage({ t: 'eof' });
  const exit = (code) => { if (over) return; over = true; w.terminate(); S.port.postMessage({ op: 'over', pid: c.pid }); c.emit('exit', code, null); c.emit('close', code, null); };
  w.onmessage = ({ data: m }) => { if (m.t === 'out') c.stdout.emit('data', m.s); else if (m.t === 'err') c.stderr.emit('data', m.s); else if (m.t === 'exit') exit(m.code); else if (m.t === 'crash') { c.stderr.emit('data', m.why); exit(1); } };
  w.onerror = (e) => { c.stderr.emit('data', `${file}: ${e.message}`); exit(1); };
  c.kill = () => exit(null); c.unref = c.ref = () => c;
  return c;
}
export const spawnSync = () => ({ status: 1, stdout: '', stderr: 'a browser starts no process and waits for it' });
export function execFile(cmd, args, opts, done) {
  if (typeof args === 'function') { done = args; args = []; opts = {}; } else if (typeof opts === 'function') { done = opts; opts = {}; }
  let out = '', err = ''; const fail = (why) => { const e = new Error(why); e.stderr = err; queueMicrotask(() => done?.(e, out, err)); };
  if (cmd !== process.execPath) { const c = new Emitter(); fail(`${cmd}: a browser starts no program`); return c; }
  const c = spawn(cmd, args, { ...opts, once: true });
  c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.on('exit', (code) => (code ? fail(`exit ${code}: ${err.slice(-200)}`) : done?.(null, out, err)));
  return c;
}
const no = (n) => () => { throw new Error(`${n}: not in a browser`); };
export const execSync = no('execSync'), execFileSync = no('execFileSync'), exec = no('exec'), fork = no('fork');
export default { spawn, spawnSync, execSync, execFileSync, execFile, exec, fork };
