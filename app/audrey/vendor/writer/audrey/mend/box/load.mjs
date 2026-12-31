// COPIED from exam/lib/load.mjs, 2026-12-25. Changed: loadFiles takes `globals`, set in the code's world before it runs.
// Loads code nobody has checked and gives back call(name, args). Each call has its own copy of the arguments and five
// seconds. Needs node --experimental-vm-modules for files.
import path from 'node:path';
import vm from 'node:vm';

const LIMIT = 5000;
const callIn = (context, has, timeout = LIMIT) => {
  const go = new vm.Script('__f[__n](...JSON.parse(__a))');
  return (name, args) => {
    if (!has(name)) throw new Error(`${name} is not there`);
    context.__n = name; context.__a = JSON.stringify(args);
    return go.runInContext(context, timeout ? { timeout } : {});
  };
};
const world = () => vm.createContext({ console: { log() {}, warn() {}, error() {}, info() {} }, structuredClone, TextEncoder, TextDecoder, URL });

/** limit 0: no time limit. Only for code put together from pieces that always end (a clock for each call costs a thread). */
export function loadSource(source, names, limit = LIMIT) {
  const context = world();
  new vm.Script(`${source}\n;globalThis.__f = { ${names.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`).runInContext(context, { timeout: LIMIT });
  return callIn(context, (n) => typeof context.__f[n] === 'function', limit);
}

export async function loadFiles(files, edit, globals = {}) {
  const context = Object.assign(world(), globals), made = new Map();
  // our real files look at a few things when they load; they are given harmless ones
  Object.assign(context, { process: { env: {}, argv: ['node'], platform: 'darwin', versions: { node: process.versions.node }, cwd: () => '/repo', on() {}, stdout: { write() {} } }, Buffer, btoa, atob, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} });
  const get = async (file) => {
    if (!made.has(file)) made.set(file, new vm.SourceTextModule(files[file], { context, identifier: file, initializeImportMeta: (m) => { m.url = `file:///repo/${file}`; m.dirname = path.dirname(`/repo/${file}`); m.filename = `/repo/${file}`; } }));
    return made.get(file);
  };
  const builtin = async (spec) => {
    if (!made.has(spec)) {
      const real = await import(spec.startsWith('node:') ? spec : `node:${spec}`);
      const names = Object.keys(real);
      made.set(spec, new vm.SyntheticModule(names, function set() { for (const n of names) this.setExport(n, real[n]); }, { context, identifier: spec }));
    }
    return made.get(spec);
  };
  const link = async (spec, from) => {
    if (!spec.startsWith('.')) return builtin(spec);
    const to = path.posix.normalize(path.posix.join(path.posix.dirname(from.identifier), spec));
    if (!(to in files)) throw new Error(`no file ${to}`);
    return get(to);
  };
  const top = await get(edit);
  await top.link(link);
  await top.evaluate({ timeout: LIMIT });
  context.__f = top.namespace;
  return callIn(context, (n) => typeof top.namespace[n] === 'function');
}
