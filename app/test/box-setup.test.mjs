// A store's own scripts for an app: which may be tried, how they are shut in, what is taken back, and what a hostile one can reach. Docker is a stand-in here; the same scripts in a real one are app/e2e/box-setup-live.mjs.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import crypto from 'node:crypto';
import { canPlan } from '../box-plan.mjs'; import { makeBox } from '../box-run.mjs'; import { setArgs, setter, readMade, readEnv, SETTER, MOST } from '../box-setup.mjs'; import { reader } from '../stores.mjs';

const IMG = 'ghcr.io/x/pics:1.2@sha256:' + 'a'.repeat(64), about = 'id: pics\nname: Pics\nversion: "1.2"\nport: 0\npath: ""\n', compose = (more = '') => `services:\n  app_proxy:\n    environment:\n      APP_HOST: pics_web_1\n      APP_PORT: \${APP_PICS_PORT}\n  web:\n    image: ${IMG}\n    environment:\n      KEY: \${APP_PICS_KEY}\n      V: \${APP_VERSION}\n    volumes:\n      - \${APP_DATA_DIR}/data:/data\n${more}`;
const exp = 'export APP_PICS_PORT="81"\nexport APP_PICS_KEY="$(derive_entropy "${app_entropy_identifier}-key")"\n', S = (o) => ({ beside: ['docker-compose.yml', 'umbrel-app.yml', ...Object.keys(o)], scripts: Object.fromEntries(Object.entries(o).map(([k, t]) => [k, { text: t, sha: 'x' }])) }), why = (o) => canPlan('pics', compose(), about, S({ 'exports.sh': exp, ...o })).why;

test('which scripts may be tried is read from them, and one that wants more is refused with the reason', () => {
  const { plan } = canPlan('pics', compose(), about, S({ 'exports.sh': exp, 'hooks/pre-start': '#!/bin/bash\n# docker run is not used\nmkdir -p "${APP_DATA_DIR}/data/docker"\n', 'hooks/post-update': 'docker ps' })); assert.equal(plan.door.port, 81); assert.ok(plan.services[0].env.includes('V=1.2'));
  for (const [t, says] of [['x=$(docker ps)', /control Docker/], ['"${UMBREL_ROOT}/scripts/app" compose a up', /control Docker/], ['subprocess.run(["docker", "ps"])', /control Docker/], ['if curl -s http://x; then :; fi', /the network/], ['systemctl restart x', /the network/], ['echo $GATEWAY_IP', /address/], ['v=$(yq .a b.yml)', /program that is not there/]]) assert.match(why({ 'hooks/pre-start': t }), says, t);
  const old = (sha) => canPlan('pics', compose(), about, { beside: ['hooks/pre-start', 'exports.sh'], scripts: { 'exports.sh': { text: exp, sha: 'x' }, 'hooks/pre-start': { text: 'docker ps', sha } } }); assert.ok(old('fce76a053e67be440d7b33e6b6692008a53115db').plan, 'one that was run here and never came to Docker'); assert.match(old('fce76a053e67be440d7b33e6b6692008a53115dc').why, /control Docker/, 'and not once it has changed');
  assert.match(why({ 'hooks/post-start': 'true' }), /after each start/); assert.match(why({ 'hooks/other': 'true' }), /scripts of its own/); assert.match(canPlan('pics', compose(), about, { beside: ['exports.sh'] }).why, /scripts of its own/, 'a script that was not handed over is not passed over');
  for (const [more, says] of [['    ports:\n      - 1:1\n', /opens ports/], ['    privileged: true\n', /full rights/], ['    env_file:\n      - ${APP_DATA_DIR}/../x.env\n', /outside its own folder/], ['    env_file: /etc/passwd\n', /outside its own folder/]]) assert.match(canPlan('pics', compose(more), about, S({ 'exports.sh': exp })).why, says);
  const made = canPlan('pics', compose(), about, { ...S({ 'exports.sh': exp }), made: { APP_PICS_PORT: '82', APP_PICS_KEY: 'k', APP_VERSION: 'not its own' } }).plan; assert.equal(made.door.port, 82); assert.ok(made.services[0].env.includes('KEY=k') && made.services[0].env.includes('V=1.2'), 'what Foldbase says is not said over by a script');
});

test('a script runs shut in: nothing but its own folder, which exports.sh only reads', () => {
  const a = setArgs({ id: 'pics', name: 'n', dir: '/apps/pics', vars: { APP_SEED: 's' }, seed: 'z', user: '501:20' }), t = a.join(' '); for (const x of ['--rm', '--network none', '--cap-drop ALL', '--security-opt no-new-privileges', '--read-only', '--memory 256m', '--memory-swap 256m', '--pids-limit 128', '--user 501:20', '--log-driver none', 'type=bind,src=/apps/pics,dst=/umbrel/app-data/pics,readonly']) assert.ok(t.includes(x), x);
  assert.equal(a.filter((x) => x === '--mount').length, 1); assert.ok(!t.includes('docker.sock') && !a.includes('--volume')); assert.match(SETTER, /@sha256:[0-9a-f]{64}$/);   // regex-ok: an image's name
  const h = setArgs({ id: 'pics', name: 'n', dir: '/apps/pics', vars: {}, seed: 'z', hook: 'pre-start' }); assert.ok(!h.some((x) => x.endsWith(',readonly')) && h.at(-1) === 'pre-start' && !h.some((x) => x.startsWith('FOLDBASE_SEED')));
});

test('only plain names and values come back, as many and as long as is allowed', () => {
  assert.deepEqual(readMade('A=1\0B=x=y z\0C=\0', { A: 'mine' }), { B: 'x=y z', C: '' }); assert.deepEqual(readMade(''), {}); assert.equal(Object.getPrototypeOf(readMade('__proto__=x\0')), Object.prototype);
  for (const bad of ['A=1', 'A-B=1\0', '=1\0', 'x\0', 'A=a\nb\0', 'A=\x1b[2J\0', 'A=' + 'v'.repeat(MOST.value + 1) + '\0', Array.from({ length: MOST.names + 1 }, (_, i) => 'A' + i + '=1\0').join('')]) assert.throws(() => readMade(bad), undefined, JSON.stringify(bad.slice(0, 20)));
});

test('a script that fails, never ends or says too much is taken away, and that it failed is said', async () => {
  for (const e of ['timed out', 'stdout maxBuffer length exceeded']) { const asked = []; await assert.rejects(setter(async (a, o) => { asked.push(a); assert.ok(o.ms <= MOST.ms && o.most <= MOST.out); if (a[0] === 'run') assert.equal(o.killSignal, 'SIGKILL'); if (a[0] === 'run') throw new Error(e); return ''; })({ id: 'pics', dir: '/d', vars: {}, seed: 's' }), /setup script did not work/); assert.deepEqual(asked[1], ['rm', '--force', asked[0][asked[0].indexOf('--name') + 1]]); }
});

test('a file of names and values is read as compose reads it, and guessed at never', () => {
  assert.deepEqual(readEnv('# c\n\nA=1\nexport B = "a\\nb" # c\nC=\'$x\'\nD=a#b # c\nE=\n'), ['A=1', 'B=a\nb', 'C=$x', 'D=a#b', 'E=']); for (const bad of ['A', 'A="x', 'A=${B}', 'A=$B', '1A=2']) assert.throws(() => readEnv(bad), /cannot be read/, bad);
});

/** Docker, as far as an app with scripts needs it: a hook does what `act` says to the folder it is given */
function standIn(tmp, port, act) {
  const log = path.join(tmp, 'asked'), up = path.join(tmp, 'up'), bin = path.join(tmp, 'docker'); fs.mkdirSync(up);
  fs.writeFileSync(bin, `#!${process.execPath}\nconst fs=require('fs'),p=require('path'),all=process.argv.slice(2),a=all.slice(all[0]==='--config'?4:0),n=(k)=>a[a.indexOf(k)+1],up=${JSON.stringify(up)},out=(t)=>process.stdout.write(t),no=(t)=>{process.stderr.write(t+'\\n');process.exit(1)};fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(a)+'\\n');
if(a[0]==='run'&&a.includes(${JSON.stringify(SETTER)})){const dir=n('--mount').split('src=')[1].split(',dst=')[0],hook=a.at(-1)==='foldbase'?'':a.at(-1);if(hook)(${act})(fs,p,dir,hook);else out('APP_PICS_PORT=81\\0APP_PICS_KEY=k'+(fs.existsSync(p.join(dir,'data/made'))?'2':'1')+'\\0APP_SEED=taken\\0')}
else if(a[0]==='run'||a[0]==='create'&&a.includes('--name')){fs.writeFileSync(p.join(up,n('--name')),'');out('id')}else if(a[0]==='inspect'){fs.existsSync(p.join(up,a[3]))?out('running  0'):no('none')}else if(a[0]==='network'&&a[1]==='inspect')no('none');else if(a[0]==='port')out('127.0.0.1:${port}');else if(a[0]==='ps')out(a.includes('--quiet')?fs.readdirSync(up).join('\\n'):fs.readdirSync(up).length?'pics':'');else if(a[0]==='rm')for(const x of a.slice(1))fs.rmSync(p.join(up,x),{force:true});else out('x');`, { mode: 0o755 });
  return { bin, asked: () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) };
}
async function scene(t, act, blobs = {}) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fb-set-'))); t.after(() => fs.rmSync(tmp, { recursive: true, force: true })); const app = http.createServer((q, r) => r.end('hello')); await new Promise((r) => app.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const all = { 'pics/docker-compose.yml': compose('    env_file:\n      - ${APP_DATA_DIR}/settings.env\n'), 'pics/umbrel-app.yml': about, 'pics/exports.sh': exp, 'pics/hooks/pre-start': 'touch "$APP_DATA_DIR/data/made"', 'pics/hooks/post-install': 'true', 'pics/settings.env': 'FROM_FILE=yes\n', ...blobs }, sha = (b) => crypto.createHash('sha1').update('blob ' + Buffer.byteLength(b) + '\0').update(b).digest('hex');
  const get = async (u) => { const json = (o) => ({ ok: true, status: 200, json: async () => o }); if (u.endsWith('/commits/HEAD')) return json({ sha: 'c0', commit: { tree: { sha: 't0' } } }); if (u.includes('/git/trees/')) return json({ tree: [{ type: 'tree', path: 'pics/data' }, ...Object.entries(all).map(([p, b]) => ({ type: 'blob', path: p, sha: sha(b) }))] }); const b = all[u.split(/\/(?:c0|master)\//)[1]]; return { ok: true, status: 200, text: async () => b, arrayBuffer: async () => Buffer.from(b) }; };   // regex-ok: an address of this test
  const D = standIn(tmp, app.address().port, act), dir = path.join(tmp, 'apps'), B = makeBox({ dir, get, bin: D.bin }); t.after(() => B.close()); return { tmp, dir, B, D, get, run: async () => { const j = B.run('umbrel', 'pics'); while (!j.done) await new Promise((r) => setTimeout(r, 20)); return j; } };
}
const sets = (D) => D.asked().filter((a) => a[0] === 'run' && a.includes(SETTER)).map((a) => (a.at(-1) === 'foldbase' ? 'names' : a.at(-1)));

test('an app with scripts: names, first files, names again; later only what is for each start; page and computer agree', async (t) => {
  const X = await scene(t, '(fs,p,d,h)=>{if(h==="pre-start")fs.writeFileSync(p.join(d,"data/made"),"")}'), page = await reader(X.get, { plan: canPlan }).app('umbrel', 'pics'); assert.equal(page.box, true); const j = await X.run(); assert.equal(j.error, ''); assert.deepEqual(sets(X.D), ['names', 'pre-start', 'names', 'post-install']);
  const app = X.D.asked().find((a) => a[0] === 'run' && !a.includes(SETTER)), env = app.filter((x, i) => app[i - 1] === '--env'); assert.deepEqual(env, ['FROM_FILE=yes', 'KEY=k2', 'V=1.2']); const hook = X.D.asked().find((a) => a.at(-1) === 'pre-start'), seed = hook.find((x) => x.startsWith('APP_SEED=')); assert.ok(hook.includes('APP_PICS_KEY=k1') && seed !== 'APP_SEED=taken');
  await X.B.stop('pics'); assert.equal((await X.run()).error, ''); assert.deepEqual(sets(X.D), ['names', 'pre-start', 'names', 'post-install', 'pre-start']); assert.equal((await X.run()).error, ''); assert.equal(sets(X.D).length, 5, 'one that runs is not set up under its feet');
});

test('a link a script leaves in the app\u2019s folder is never followed out of it, and what Foldbase keeps about the app is not there to change', async (t) => {
  const out = path.join(os.tmpdir(), 'fb-set-out-' + crypto.randomBytes(4).toString('hex')); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'key'), 'K=secret\n'); t.after(() => fs.rmSync(out, { recursive: true, force: true })); const o = JSON.stringify(out);
  for (const act of [`(fs,p,d)=>{fs.rmSync(p.join(d,"data"),{recursive:true,force:true});fs.symlinkSync(${o},p.join(d,"data"))}`, `(fs,p,d)=>{fs.rmSync(p.join(d,"settings.env"));fs.symlinkSync(${o}+"/key",p.join(d,"settings.env"))}`, '(fs,p,d)=>{fs.rmSync(p.join(d,"data"),{recursive:true,force:true});fs.symlinkSync("/nowhere/at/all",p.join(d,"data"))}'])
    await t.test(act.slice(0, 60), async (u) => { const X = await scene(u, act); assert.match((await X.run()).error, /leads out of it/); assert.ok(!X.D.asked().some((a) => a[0] === 'run' && !a.includes(SETTER)), 'no part of it was started'); });
  const X = await scene(t, '(fs,p,d)=>{for(const f of ["internet","ran","plan.json"])fs.writeFileSync(p.join(d,f),"{}")}'); assert.equal((await X.run()).error, ''); assert.deepEqual((await X.B.list()).map((a) => [a.name, a.internet]), [['Pics', false]], 'a script cannot let its app on the internet');
  const Y = await scene(t, '(fs,p,d)=>{fs.rmSync(p.join(d,"settings.env"));fs.symlinkSync("data",p.join(d,"near"))}'); assert.match((await Y.run()).error, /settings file is missing/);
});
