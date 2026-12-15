// whose move each step of a claim is, and which message and link may be acted on (setup/claim.mjs). The pages, mailbox and person are plain objects
// here; app/e2e/cloud-claim.mjs runs the same rules against stand-in pages in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runClaim, checkMessage, safeLink, fromCloudflare, CLOUDFLARE } from '../setup/claim.mjs';

const CLAIM = 'https://dash.cloudflare.com/claim-preview?claimToken=SECRET-CLAIM';
const VERIFY = 'https://dash.cloudflare.com/email-verification?token=SECRET-VERIFY';
const START = 1_000_000_000_000;
const message = (over = {}) => ({ from: 'noreply@notify.cloudflare.com', at: START + 1000, subject: 'Verify your email', signedBy: 'notify.cloudflare.com', links: [VERIFY], ...over });

test('only an https link on Cloudflare’s own host, with no sign-in written into it, may be opened', () => {
  assert.equal(safeLink(VERIFY).host, 'dash.cloudflare.com');
  for (const bad of ['http://dash.cloudflare.com/x', 'https://dash.cloudflare.com.evil.example/x', 'https://evil.example/dash.cloudflare.com', 'https://dash.cloudflare.com@evil.example/x',
    'https://user:pw@dash.cloudflare.com/x', 'https://dash.cloudflare.com:8443/x', 'https://dаsh.cloudflare.com/x', 'https://evildash.cloudflare.com/x', 'javascript:alert(1)', 'not a link', 'http://127.0.0.1/x']) {
    assert.equal(safeLink(bad), null, bad);
  }
});

test('the sender is judged by the address alone', () => {
  for (const good of ['noreply@notify.cloudflare.com', 'no-reply@cloudflare.com', 'x@EM.Cloudflare.com']) assert.equal(fromCloudflare(good), true, good);
  for (const bad of ['noreply@cloudflare.com.account-check.example', 'noreply@evilcloudflare.com', 'cloudflare.com@evil.example', 'a@b@cloudflare.com', '@cloudflare.com', 'noreply@сloudflare.com', 'Cloudflare <x@evil.example>', '']) {
    assert.equal(fromCloudflare(bad), false, bad);
  }
});

test('a message is acted on only if it is new, signed by Cloudflare where that shows, and has one link there', () => {
  const at = { since: START };
  assert.deepEqual(checkMessage(message(), at), { ok: true, link: VERIFY, host: 'dash.cloudflare.com', signed: true });
  assert.equal(checkMessage(message({ signedBy: null }), at).signed, false);
  assert.equal(checkMessage(message({ signedBy: 'mailer.evil.example' }), at).ok, false);
  assert.equal(checkMessage(message({ at: START - 1 }), at).ok, false);
  assert.equal(checkMessage(message({ from: 'noreply@evil.example' }), at).ok, false);
  assert.equal(checkMessage(message({ links: ['https://evil.example/verify'] }), at).ok, false);
  assert.equal(checkMessage(message({ links: [VERIFY, 'https://dash.cloudflare.com/settings'] }), at).ok, false);
  const known = { ...CLOUDFLARE, verifyPath: '/email-verification' };
  assert.equal(checkMessage(message({ links: [VERIFY, 'https://dash.cloudflare.com/settings'] }), { ...at, rules: known }).link, VERIFY);
});

/** a world that moves as the person acts: form -> sent -> (mail) -> verified -> claim page */
function world({ inbox = [message()], says = true, acts = true, start = 'form', stopAfter = Infinity } = {}) {
  const log = [];
  let at = start, ticks = 0, clock = START;
  const PAGES = {
    form: { path: '/claim-preview', password: true, email: true, emailEmpty: true, humanCheck: true },
    sent: { path: '/check-your-email', password: false, email: false, emailEmpty: false, humanCheck: false },
    verified: { path: '/email-verification', password: false, email: false, emailEmpty: false, humanCheck: false },
    claim: { path: '/claim-preview', password: false, email: false, emailEmpty: false, humanCheck: false },
    claimed: { path: '/claimed', password: false, email: false, emailEmpty: false, humanCheck: false },
    emailOnly: { path: '/sign-up', password: false, email: true, emailEmpty: true, humanCheck: false },
  };
  const hands = {
    async open(url) { log.push(['open', url]); if (url === VERIFY) at = 'verified'; else if (url === CLAIM && at === 'verified') at = 'claim'; },
    async look() { return { host: 'dash.cloudflare.com', ...PAGES[at] }; },
    async fillEmail(address) { log.push(['type', address]); return true; },
    async show() {},
  };
  const mailbox = { async signedIn() { return true; }, async find() { log.push(['mail', at]); return at === 'sent' ? inbox : []; }, async show() {} };
  const person = {
    async turn(what) { log.push(['turn', what]); if (!acts) return; if (what === 'sign-up') at = 'sent'; if (what === 'continue') at = 'form'; if (what === 'claim') at = 'claimed'; },
    async confirm(m) { log.push(['ask', m]); return says; },
    claimed: async () => false,
    stopped: () => ticks > stopAfter,
  };
  const events = [];
  const run = (over = {}) => runClaim({ claimUrl: CLAIM, hands, mailbox, person, rules: { ...CLOUDFLARE, claimedPath: '/claimed' }, say: (e) => events.push(e), now: () => clock, sleep: async (ms) => { ticks++; clock += ms; }, ...over });
  return { run, log, events, person, move: (to) => { at = to; } };
}

test('the person signs up and takes the account; the agent only opens the two checked links', async () => {
  const w = world();
  assert.deepEqual(await w.run(), { done: true, how: 'Cloudflare says so' });
  assert.deepEqual(w.log.filter((x) => x[0] === 'open').map((x) => x[1]), [CLAIM, VERIFY, CLAIM]);
  assert.deepEqual(w.log.filter((x) => x[0] === 'turn').map((x) => x[1]), ['sign-up', 'claim']);
  assert.equal(w.log.filter((x) => x[0] === 'type').length, 0, 'nothing is typed unless an address is passed in');
  assert.ok(w.log.filter((x) => x[0] === 'mail').every((x) => x[1] !== 'form'), 'mail is not looked at before the form is sent');
  assert.ok(w.log.findIndex((x) => x[0] === 'ask') < w.log.findIndex((x) => x[1] === VERIFY), 'asked before opening');
  assert.ok(!JSON.stringify(w.events).includes('SECRET'), 'no key in what is said');
});

test('the email address is typed only when it is passed in', async () => {
  const w = world();
  await w.run({ email: 'me@example.test' });
  assert.deepEqual(w.log.filter((x) => x[0] === 'type'), [['type', 'me@example.test']]);
});

test('a page that asks for the address alone hands over to the person', async () => {
  const w = world({ start: 'emailOnly' });
  assert.equal((await w.run()).done, true);
  assert.deepEqual(w.log.filter((x) => x[0] === 'turn').map((x) => x[1]), ['continue', 'sign-up', 'claim']);
});

test('saying no leaves the link unopened, and hands the rest to the person without reading more mail', async () => {
  const w = world({ says: false, stopAfter: 6 });
  assert.deepEqual(await w.run(), { done: false, why: 'stopped' });
  assert.ok(!w.log.some((x) => x[1] === VERIFY));
  assert.equal(w.log.filter((x) => x[0] === 'ask').length, 1);
  assert.equal(w.log.filter((x) => x[0] === 'mail').length, 1);
  assert.deepEqual(w.log.filter((x) => x[0] === 'turn').map((x) => x[1]), ['sign-up', 'open-it-yourself']);
});

test('a page that will not load does not end the claim', async () => {
  const w = world({ acts: false, stopAfter: 2 });
  const out = await w.run({ hands: { async open() { throw new Error('ERR_INTERNET_DISCONNECTED'); }, async look() { return null; }, async fillEmail() { return false; }, async show() {} } });
  assert.deepEqual(out, { done: false, why: 'stopped' });
  assert.deepEqual(w.events.map((e) => e.what), ['could not open the page']);
});

test('a message that does not pass is left alone and the person is told', async () => {
  const w = world({ inbox: [message({ links: ['https://click.evil.example/x'] })] });
  const out = await w.run({ claimBy: new Date(START + 60_000).toISOString() });
  assert.deepEqual(out, { done: false, why: 'the hour to claim the account ran out' });
  assert.equal(w.log.filter((x) => x[0] === 'ask').length, 0);
  assert.equal(w.log.filter((x) => x[0] === 'turn' && x[1] === 'open-it-yourself').length, 1, 'told once, not every look');
});

test('a mail page that fails once does not end the claim', async () => {
  const w = world();
  let tries = 0;
  const out = await w.run({ mailbox: { async signedIn() { return true; }, async find() { if (!tries++) throw new Error('the page could not be opened'); return [message()]; }, async show() {} } });
  assert.equal(out.done, true);
  assert.equal(w.events.filter((e) => e.what === 'could not look in your mail yet').length, 1);
});

test('a mail page that is never understood is not a wall: the person opens the message, and nothing is read', async () => {
  const w = world({ acts: false });
  const did = (what) => w.log.some((x) => x[0] === 'turn' && x[1] === what);
  w.person.ownMail = async () => did('mail-sign-in');   // asked for their mail, they pass
  w.person.claimed = async () => did('sign-up');        // and finish by hand once the form is up
  let read = false;
  const out = await w.run({ mailbox: { async signedIn() { return false; }, async find() { read = true; return []; }, async show() {} } });
  assert.deepEqual(out, { done: true, how: 'you said so' });
  assert.deepEqual(w.log.filter((x) => x[0] === 'open').map((x) => x[1]), [CLAIM]);
  assert.equal(read, false);
});

test('the person can stop, or say it is done', async () => {
  assert.deepEqual(await world({ acts: false, stopAfter: 3 }).run(), { done: false, why: 'stopped' });
  const w = world({ acts: false });
  w.person.claimed = async () => w.log.some((x) => x[0] === 'turn');
  assert.deepEqual(await w.run(), { done: true, how: 'you said so' });
});

test('a claim link that is not Cloudflare’s is refused before anything is opened', async () => {
  const w = world();
  await assert.rejects(w.run({ claimUrl: 'https://dash.cloudflare.com.evil.example/claim' }), /not a Cloudflare claim link/);   // regex-ok: our own error text
  assert.equal(w.log.length, 0);
});

test('the agent’s hands on a page have no way to press anything', () => {
  const { claimHands } = createRequire(import.meta.url)('../../desktop/claim-hands.cjs');
  const hands = claimHands({ sendCommand: async () => ({}), on() {} }, { checkHosts: CLOUDFLARE.checkHosts });
  assert.deepEqual(Object.keys(hands).sort(), ['fillEmail', 'look', 'open', 'show']);
});
