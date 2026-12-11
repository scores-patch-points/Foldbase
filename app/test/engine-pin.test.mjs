// enginepin.js: one rule for the browser engine, the same on every surface. Reading what the browser says and judging it are run without a page; the first number (what the code needs) is DERIVED here from the
// code itself, so it cannot fall behind it; the page's use of it is read from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), appDir = path.join(here, '..');
const read = (f) => fs.readFileSync(path.join(appDir, f), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
function load(extra = {}) {
  const snacks = [], ctx = vm.createContext({ Math, Number, String, parseInt, Object, JSON, Promise, snack: (...a) => snacks.push(a), U: {}, render() {}, ic: (n) => `[${n}]`, esc: (s) => String(s), ...extra });
  vm.runInContext(read('enginepin.js') + '\n;globalThis.api = { ENGINE_PIN, engineRead, enginePinCheck, engineCheckStart, engineCardHtml, get now() { return ENGINE_NOW; } };', ctx);
  return { api: ctx.api, snacks, ctx };
}
const UA = {
  brave: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
  electron: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Foldbase/1.0.0 Chrome/150.0.7000.0 Electron/44.4.5 Safari/537.36',
  firefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1',
  old: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36',
};

test('what the browser says it is is read from its own brand list first, then its user-agent string, and named by what it says', () => {
  const { api } = load();
  assert.deepEqual(plain(api.engineRead({ ua: UA.brave, brands: [{ brand: 'Not A Brand', version: '99' }, { brand: 'Chromium', version: '158' }, { brand: 'Brave', version: '158' }], brave: true })), { engine: 'chromium', name: 'Brave', major: 158 });
  assert.equal(api.engineRead({ ua: '', brands: [{ brand: 'Chromium', version: '157' }, { brand: 'Google Chrome', version: '157' }] }).name, 'Chrome');
  assert.equal(api.engineRead({ ua: '', brands: [{ brand: 'Chromium', version: '157' }, { brand: 'Microsoft Edge', version: '157' }] }).name, 'Edge');
  assert.deepEqual(plain(api.engineRead({ ua: UA.electron })), { engine: 'chromium', name: 'Electron', major: 150 });
  assert.deepEqual(plain(api.engineRead({ ua: UA.old })), { engine: 'chromium', name: 'Chromium', major: 110 }, 'a browser with no brand list is read from its string');
  assert.deepEqual(plain(api.engineRead({ ua: UA.firefox })), { engine: 'gecko', name: 'Firefox', major: null }); assert.deepEqual(plain(api.engineRead({ ua: UA.iphone })), { engine: 'webkit', name: 'Safari', major: null });
  assert.equal(api.engineRead({}).engine, 'unknown'); assert.equal(api.engineRead({ ua: 'curl/8' }).engine, 'unknown');
});

test('against the pin an engine is up to date, out of date (it runs), too old (the code does not), or not Chromium (named, not held to a version)', () => {
  const { api } = load(), pin = { needs: 120, floor: 155 }, check = (r) => api.enginePinCheck(r, pin);
  assert.equal(check({ engine: 'chromium', name: 'Brave', major: 158 }).state, 'ok'); assert.equal(check({ engine: 'chromium', name: 'Brave', major: 155 }).state, 'ok', 'the floor itself is fine');
  const old = check({ engine: 'chromium', name: 'Chrome', major: 154 }); assert.equal(old.state, 'old'); assert.match(old.text, /Chrome on Chromium 154\. This is out of date: Chromium 155 or later is asked for/);
  const gone = check({ engine: 'chromium', name: 'Chrome', major: 119 }); assert.equal(gone.state, 'too-old'); assert.match(gone.text, /needs Chromium 120 or later and may not work/);
  assert.equal(check({ engine: 'chromium', name: 'Chrome', major: 120 }).state, 'old', 'enough to run, not enough to be current');
  const iphone = check({ engine: 'webkit', name: 'Safari', major: null }); assert.equal(iphone.state, 'other'); assert.match(iphone.text, /not Chromium.*cannot be held to a version/);
  assert.match(check({ engine: 'unknown', name: 'This browser', major: null }).text, /could not tell/);
  for (const t of Object.values(plain(api.ENGINE_PIN))) assert.ok(Number.isInteger(t) && t > 0, 'both numbers are whole milestones');
  assert.ok(api.ENGINE_PIN.floor >= api.ENGINE_PIN.needs, 'the floor is not below what the code needs');
});

test('the first number is what the code needs: the newest web feature the app\'s own code uses sets it, and the test fails when the code outgrows it', () => {
  // [how it appears in code, the Chromium milestone that introduced it]. Add a line here when the code starts using something that is not on it.
  const FEATURES = [['URL.canParse', 120], ['Promise.withResolvers', 119], ['Object.groupBy', 117], ['Map.groupBy', 117], ['Array.fromAsync', 121], ['.toSorted(', 110], ['.toSpliced(', 110], ['.toReversed(', 110], ['AbortSignal.any', 116],
    ['structuredClone', 98], ['color-mix(', 111], [':has(', 105], ['.findLast(', 97], ['AbortSignal.timeout', 103], ['.isWellFormed(', 111], ['Intl.Segmenter', 87], ['navigator.userAgentData', 90]];
  const files = []; for (const d of fs.readdirSync(appDir)) { const f = path.join(appDir, d); if (fs.statSync(f).isFile() && /\.(m?js|html)$/.test(d)) files.push(f); }   // regex-ok: file names
  const source = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n'), used = FEATURES.filter(([name]) => source.includes(name));
  assert.ok(used.some(([n]) => n === 'URL.canParse'), 'the scan finds what the app uses, so it can be trusted to find what it does not');
  const need = Math.max(...used.map(([, since]) => since)), { api } = load();
  assert.ok(api.ENGINE_PIN.needs >= need, `the code uses ${used.filter(([, s]) => s === need).map(([n]) => n).join(', ')}, which needs Chromium ${need}, and the pin says ${api.ENGINE_PIN.needs}: raise needs in enginepin.js`);
  assert.equal(api.ENGINE_PIN.needs, need, 'and the pin is not above what the code needs: that is what the floor is for');
});

test('at start the page reads the engine once, says so only when it is out of date, and the Settings card says where it stands', async () => {
  const ok = load({ navigator: { userAgent: UA.brave, userAgentData: { brands: [{ brand: 'Chromium', version: '158' }] }, brave: { isBrave: async () => true } } });
  const s = await ok.api.engineCheckStart(); assert.deepEqual([s.state, s.name, s.major], ['ok', 'Brave', 158]); assert.deepEqual(ok.snacks, [], 'quiet when all is well');
  assert.match(ok.api.engineCardHtml(), /BROWSER VERSION.*Brave · Chromium 158.*Up to date/s);
  const old = load({ navigator: { userAgent: UA.old, userAgentData: undefined } }); await old.api.engineCheckStart();
  assert.equal(old.snacks.length, 1); assert.match(old.snacks[0][0], /Chromium 110/); assert.equal(old.snacks[0][1], 'Details'); old.snacks[0][2](); assert.deepEqual(plain(old.ctx.U), { sel: 'profile', setsec: 'security' }, 'Details goes to Settings');
  assert.match(old.api.engineCardHtml(), /Too old/);
  const ph = load({ navigator: { userAgent: UA.iphone } }); await ph.api.engineCheckStart(); assert.deepEqual(ph.snacks, [], 'an engine that cannot be pinned is named, not nagged about'); assert.match(ph.api.engineCardHtml(), /Not pinned/);
  const none = load({}); assert.equal(await none.api.engineCheckStart(), null); assert.equal(none.api.engineCardHtml(), '', 'no card when nothing was read');
});

test('the page loads it, reads it at boot, and carries the card in Settings > Security', () => {
  const page = read('index.html');
  assert.match(page, /<script src="\.\/enginepin\.js"><\/script>/);
  const boot = page.slice(page.indexOf("if(typeof presenceTick==='function')presenceTick();"), page.indexOf('ENGINE.onChange(()=>{refreshLog()'));
  assert.ok(boot.includes("if(typeof engineCheckStart==='function')engineCheckStart();"), 'read once the engine is up, and a page without the script is not broken by it');
  assert.ok(page.includes("security:(typeof engineCardHtml==='function'?engineCardHtml():'')+vBrowser()+"), 'the card sits first in Security');
  assert.ok(read('installs.mjs').includes("'app/enginepin.js'"));
});
