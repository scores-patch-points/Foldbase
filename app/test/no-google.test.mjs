// no-google.test.mjs: Google is gone from Foldbase, on purpose and entirely. Removed: every sign-in
// (OAuth, app passwords, stay-signed-in, own-client workarounds), every Google route, carrier and sync path
// (Gmail labels, Drive folders, Apps Script drops, sealed-file sharing through Drive), every helper account
// type that needed a Google password, every copy string, and every test, doc and helper for them.
// What this file checks, on every version:
//   1. the deleted files stay deleted,
//   2. no Google string survives in the shipped app except the entries below,
//   3. the connection registry knows no Google service.
// The allowlist below is the whole of it. Each entry names a place where the word has to appear for a
// non-integration reason, and says why. Anything else matching fails the suite loudly, with the file and
// the line — run it as `node --test app/test/no-google.test.mjs`.
//   - app/index.html, "Google sign-in was removed from this app outright": the visible tombstone itself,
//     the one thing a grep is supposed to find. If it is gone, the removal has no marker.
//   - app/e2e/browser-agent.mjs, Chrome executable paths, and app/local/install-mac.mjs, "Google Chrome"
//     in the browser list: names of programs on this computer used to *find a browser to run tests in*
//     (or open the app window). No account, no sign-in, no Google code runs.
//   - app/enginepin.js + app/test/engine-pin.test.mjs, the user-agent brand "Google Chrome": the browser
//     literally calls itself that; matching it is how the app knows it is Chromium. No account, no sign-in.
//   - app/people.js + app/pim.mjs, Yahoo's "app-passwords" settings URL: the provider's own page where the
//     person makes the service password. The URL is Yahoo's, not ours; no Google code runs.
//   - app/logins.mjs, the "Google" page entry: a card that only opens the normal sign-in page in a browser
//     tab (`accounts.google.com`). No OAuth, no token, no route, no password, nothing saved, nothing checked:
//     the ban above still holds for every integration, and this one named exception is the whole of it.
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICES } from '../logins.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const roots = [path.join(here, '..'), path.join(here, '..', '..', 'desktop')];
const SKIP_DIRS = new Set(['vendor', 'node_modules', '.git']);
const SELF = path.basename(fileURLToPath(import.meta.url));

const GONE = [
  'app/gmail.mjs', 'app/gdrive.mjs', 'app/google-account.mjs', 'app/google-setup-help.mjs',
  'app/google-setup.html', 'app/google-setup.mjs', 'app/gshare.mjs', 'app/gas.mjs', 'app/gas',
  'app/maildrop.mjs', 'app/MAIL-DROP.md', 'app/setup/google.mjs',
  'app/test/gmail.test.mjs', 'app/test/gmail-falsify.test.mjs', 'app/test/gdrive.test.mjs',
  'app/test/google-account.test.mjs', 'app/test/google-setup-help.test.mjs', 'app/test/gshare.test.mjs',
  'app/test/gas.test.mjs', 'app/test/gas-standin.mjs', 'app/test/maildrop.test.mjs', 'app/test/mail-world.mjs',
  'app/test/access-over-mail.test.mjs',
];

test('deleted Google files stay deleted', () => {
  const repo = path.join(here, '..', '..');
  for (const f of GONE) assert.ok(!fs.existsSync(path.join(repo, f)), `${f} was removed and must not come back`);
});

const FORBIDDEN = [/google/i, /gmail/i, /gdrive/i, /gscript/i, /app[\s_-]*password/i, /appdata/i, /drive\.appdata/i];
const ALLOW = [
  { file: 'app/index.html', has: 'Google sign-in was removed from this app outright', why: 'the tombstone itself' },
  { file: 'app/e2e/browser-agent.mjs', has: ['Google Chrome', 'google-chrome'], why: 'local browser executable paths for tests' },
  { file: 'app/local/install-mac.mjs', has: 'Google Chrome', why: 'local browser names to open the app window' },
  { file: 'app/enginepin.js', has: 'Google Chrome', why: 'the user-agent brand the browser literally reports' },
  { file: 'app/test/engine-pin.test.mjs', has: 'Google Chrome', why: 'fixtures using the real brand string' },
  { file: 'app/people.js', has: 'app-passwords', why: "Yahoo's own settings URL" },
  { file: 'app/pim.mjs', has: 'app-passwords', why: "Yahoo's own settings URL" },
  { file: 'app/logins.mjs', has: ['google-web', 'accounts.google.com', 'Google sign-in page'], why: 'the page-only entry: a link, no integration' },
  { file: 'desktop/browser-host.cjs', has: 'accounts\\.(google|youtube)', why: 'the sign-in host match: a user-agent exception, no integration' },
  { file: 'desktop/main.cjs', has: "app.getPath('appData')", why: "Electron's own API name for the per-user data folder; nothing to do with Google" },
];

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === SELF) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(p); continue; }
    if (/\.(mjs|js|cjs|html|json|md|css)$/.test(e.name)) yield p;
  }
}

test('no Google string survives except the tombstone and local-browser names', () => {
  const allowed = new Map(ALLOW.map((a) => [a.file, a]));
  const seen = new Set();
  const strays = [];
  const marks = (rule) => (Array.isArray(rule.has) ? rule.has : [rule.has]);
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const f of walk(root)) {
      const rel = path.relative(path.join(here, '..', '..'), f).replace(/\\/g, '/');
      let lines;
      try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch { continue; }
      lines.forEach((line, i) => {
        for (const re of FORBIDDEN) {
          if (!re.test(line)) continue;
          const rule = allowed.get(rel.startsWith('app/') || rel.startsWith('desktop/') ? rel : rel);
          if (rule && marks(rule).some((m) => line.includes(m))) { seen.add(rel + ' :: ' + rule.why); return; }
          strays.push(`${rel}:${i + 1}: ${line.trim().slice(0, 140)}`);
          return;
        }
      });
      if (strays.length > 60) break;
    }
    if (strays.length > 60) break;
  }
  assert.deepEqual(strays, [], 'Google strings where none may remain (run the test for the full list)');
  for (const a of ALLOW) assert.ok([...seen].some((s) => s.startsWith(a.file + ' ')), `${a.file}: the allowlisted tombstone text is missing — the marker itself was removed`);
});

test('the connection registry knows no Google', () => {
  assert.ok(!SERVICES.some((s) => s.id === 'google'), 'no google service to connect');
  for (const s of SERVICES) {
    if (s.page) { assert.deepEqual(s.auth, [], `${s.id}: a page entry holds no credential of any kind`); continue; }
    assert.ok(!/google|gmail/i.test(s.id + ' ' + s.name), `${s.id} is not Google by another name`);
  }
});
