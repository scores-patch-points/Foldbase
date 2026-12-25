// old-google-code.test.mjs: the FIRST Google integration (sign-in, app passwords, Gmail and Drive as carriers, Apps Script drops) was stripped out on
// 2026-12-13 because it had become messy, to start fresh. GOOGLE IS NOT BANNED: the owner, 2026-12-14, "google isnt banned we just had it real messy before
// so we stripped it to start fresh". On 2026-12-25 the owner asked for the app password as the default way to connect Gmail (gmail-imap.mjs, written new). New Google features are welcome. This only keeps the OLD code from drifting back, say by merging a branch cut before then.
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICES } from '../logins.mjs';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// the files of the old integration. A name here is about the old file, not the subject: writing something new that deserves one of these names? Take it off the list.
const OLD = [
  'app/gmail.mjs', 'app/google-account.mjs', 'app/google-setup-help.mjs',   // gdrive.mjs and its test left this list on 2026-12-15: they were written again, new, on the own-app OAuth route
  'app/google-setup.html', 'app/google-setup.mjs', 'app/gshare.mjs', 'app/gas.mjs', 'app/gas',
  'app/maildrop.mjs', 'app/MAIL-DROP.md', 'app/setup/google.mjs',
  'app/test/gmail.test.mjs', 'app/test/gmail-falsify.test.mjs',
  'app/test/google-account.test.mjs', 'app/test/google-setup-help.test.mjs', 'app/test/gshare.test.mjs',
  'app/test/gas.test.mjs', 'app/test/gas-standin.mjs', 'app/test/maildrop.test.mjs', 'app/test/mail-world.mjs',
  'app/test/access-over-mail.test.mjs',
];

test('the old Google integration\'s files do not come back by accident', () => {
  for (const f of OLD) assert.ok(!fs.existsSync(path.join(repo, f)), `${f} is a file of the old Google integration (see the top of this test)`);
});

test('the old Gmail login, an app password typed into Foldbase, does not come back', () => {
  for (const s of SERVICES) if (/google|gmail/i.test(`${s.id} ${s.name}`)) assert.ok(!(s.auth || []).includes('app_password'), s.id);   // regex-ok: a service id, not language
});
