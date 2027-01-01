// live-page.mjs: a page made interactive in the real desktop app, where it stands: its own look kept, what it is for beside it, a click on a word answered, a link still a link. With the real Elinor of this computer.
//
//   node app/e2e/live-page.mjs                         home-made pages, nothing outside this computer reachable
//   PAGES='[{"name":"x","url":"https://..."}]' node app/e2e/live-page.mjs     real ones
//
// Electron is found at ELECTRON or desktop/node_modules, Elinor at ELINOR_HOME or ~/.foldbase/elinor-home; without either it says so and exits 0. SHOTS=<folder> keeps pictures.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.join(here, '..', '..', 'desktop', 'node_modules', 'electron', 'dist');
const ELECTRON = process.env.ELECTRON || [path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron'), path.join(dist, 'electron'), path.join(dist, 'electron.exe')].find((p) => existsSync(p));
let elinor = process.env.ELINOR_HOME || ''; if (!elinor) try { elinor = readFileSync(path.join(homedir(), '.foldbase', 'elinor-home'), 'utf8').trim(); } catch { /* none */ }
if (!ELECTRON || !elinor) { console.log(`skipped: no ${ELECTRON ? 'Elinor' : 'Electron'} found.`); process.exit(0); }
const wrap = (b) => `<!doctype html><meta charset=utf-8><title>Page</title><style>body{background:#fdf3e7;font:18px Georgia;margin:40px;max-width:640px}h1{color:#a33}</style>${b}`;
const talk = '<p>My aunt Rosa Hill lived by the river. She told us stories about the mill, and we listened until it was dark.</p><p>The mill was sold in the spring. Nobody in the village was surprised.</p>'.repeat(1);
const SITE = {
  '/soup': wrap(`<h1>Leek soup</h1><a href="/other">other</a>${talk}<p>Serves 4 people</p><p>Rosa Hill cooked for the whole street in those years, and the street remembers it.</p><div style="height:900px"></div><p><strong>Soup</strong><br>3 leeks, sliced<br>2 potatoes<br>1 litre stock</p><p><strong>For the pot</strong><br>Wash the leeks well.</p><p>Melt the butter in a pot and add the leeks.</p><p>Add the potatoes and the stock.</p><p>Simmer the soup for 20 minutes.</p><p>Blend the soup and serve it with bread.</p><h2>Comments</h2>${['Lovely soup, we had it on Sunday.', 'My son was happy with this.', 'This was the best thing I ate all week.', 'The photographs are beautiful.'].map((t) => `<p>${t}</p><p>Reply</p>`).join('')}`),
  '/shelf': `<!doctype html><meta charset=utf-8><title>Shelf</title><body><nav>Home Shop About</nav><aside>Sign up for our letters</aside><main><h1>A shelf for the hall</h1><aside><h2>What you need</h2><ul><li><div>2 boards</div><div>planed</div></li><li><div>8 screws</div></li><li><div>3 brackets</div></li></ul></aside><article><p>The hall was always full of boots. My brother Karl Brandt laughed about it for years.</p><p>He has a hall of his own now, and it is no better.</p><p>That was the winter the roof leaked.</p><h2>Steps</h2><ol><li>Sand the boards.</li><li>Hold the brackets against the wall and mark the holes.</li><li>Drill the holes.</li><li>Fix the brackets with the screws.</li><li>Lay the boards on the brackets.</li></ol></article><section><h2>Readers say</h2><p>We liked the colour.</p><p>Ours is still up after ten years.</p><p>The photographs are very good.</p></section></main><footer>All rights</footer>`,
  '/other': wrap('<h1>Other</h1><p>Nothing much is here.</p>'),
  '/story': wrap(`<h1>The mill</h1>${talk}<p>See all stories</p><p>The river froze that winter and the children walked on it.</p><p>A man from the city bought the mill and never came back.</p>`) };
const site = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(SITE[q.url] || ''); }); await new Promise((r) => site.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${site.address().port}`;
const LIST = process.env.PAGES || JSON.stringify([{ name: 'soup', url: base + '/soup', still: true, far: true, has: ['3 leeks, sliced', 'Simmer the soup'], not: ['mill', 'Reply', 'Sunday'], word: 'Hill', link: '/other', twice: ['6 leeks', '4 potatoes', '2 litre', '20 minutes'], fault: 'Nobody in the village', base: ['Serves 4', '6', '4 1/2 leeks', '20 minutes'] }, { name: 'soup again', url: base + '/soup', has: ['3 leeks, sliced', 'Simmer the soup'], layout: 'Kitchen' }, { name: 'shelf', url: base + '/shelf', still: true, has: ['2 boards planed', '8 screws', 'Drill the holes'], not: ['letters', 'Karl', 'roof', 'colour'] }, { name: 'story', url: base + '/story', still: true, none: true, word: 'river' }]);
const port = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }), data = await mkdtemp(path.join(tmpdir(), 'e2e-live-'));
if (process.env.SHOTS) await mkdir(process.env.SHOTS, { recursive: true });
const app = spawn(ELECTRON, [path.join(here, 'live-page-app.cjs')], { env: { ...process.env, HOME: data, E2E_DATA: data, LIST, ELINOR_HOME: elinor, FOLDBASE_PORT: String(port), FOLDBASE_CALLBACK_PORT: String(port), FOLDBASE_QUIET: '1', EODB_BRIDGE_TOKEN: 'e2e-bridge-token' } });
let out = ''; for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { out += d; }); const timer = setTimeout(() => app.kill(), 540000);
const code = await new Promise((r) => app.on('exit', r)); clearTimeout(timer); site.close();
console.log(out.split('\n').filter((l) => /^(PASS|FAIL|SEEN|all passed|\d+ failed)/.test(l)).join('\n')); if (code !== 0 && !/^FAIL/m.test(out)) console.log('the app did not finish:\n' + out.slice(-2000));
await rm(data, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); process.exit(code === 0 ? 0 : 1);
