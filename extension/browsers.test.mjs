// one extension, each browser's own manifest: Chromium as written, Firefox made from it, Safari only the part that shows sites inside Foldbase
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { manifestFor, safariFiles, publish, buildExtension, ZIPS } from './package.mjs';

const base = JSON.parse(fs.readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'));

test('Chromium browsers get the manifest as it is', () => { assert.deepEqual(manifestFor('chromium', base), base); });

test('Firefox gets a script for a background, a sidebar for a side panel, and an identity to be signed under', () => {
  const m = manifestFor('firefox', base);
  assert.deepEqual(m.background, { scripts: ['background.js'], type: 'module' });
  assert.ok(!m.permissions.includes('sidePanel') && !m.side_panel && !m.minimum_chrome_version);
  assert.equal(m.sidebar_action.default_panel, 'sidepanel.html');
  assert.equal(m.browser_specific_settings.gecko.id, 'extension@foldbase.org');
  assert.deepEqual(m.browser_specific_settings.gecko.data_collection_permissions.required, ['none']);
  assert.ok(m.permissions.includes('declarativeNetRequestWithHostAccess') && m.permissions.includes('webNavigation'));
  assert.equal(base.background.service_worker, 'background.js', 'the one for Chromium is left alone');
});

test('a published site carries both downloads and one stamp', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-'));
  try {
    const r = publish(dir, { origin: 'https://foldbase.org' });
    for (const f of ['extension.zip', 'extension-firefox.zip']) assert.ok(fs.statSync(path.join(dir, f)).size > 1000, f);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'extension.json'))).stamp, r.stamp);
    const fox = buildExtension(dir, { browser: 'firefox' });
    assert.equal(fox.stamp, r.stamp); assert.equal(path.basename(fox.file), ZIPS.firefox);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Safari gets a plain script that starts, with no side panel, downloads or history asked for', () => {
  const files = Object.fromEntries(safariFiles({ origin: 'https://foldbase.org' }).map((f) => [f.name, f.data.toString()]));
  const m = JSON.parse(files['manifest.json']);
  for (const no of ['sidePanel', 'downloads', 'history']) assert.ok(!m.permissions.includes(no), no);
  assert.equal(m.background.type, undefined);
  const heard = [], event = { addListener: () => heard.push(1) };
  const browser = { declarativeNetRequest: { updateSessionRules() {} }, webNavigation: { onBeforeNavigate: event, onCommitted: event, onErrorOccurred: event, onCompleted: event },
    runtime: { onMessage: event, onInstalled: event }, tabs: { onRemoved: event } };
  vm.runInNewContext(files['background.js'], { browser, URL, console });   // as a plain script, which is how Safari runs it
  assert.equal(heard.length, 8, 'it listens, and does without the events Safari may not have');
});
