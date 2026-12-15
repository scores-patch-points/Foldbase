// cloud-claim.mjs: a whole Cloudflare setup on stand-ins, in a real browser: accept, account, install, claim, connect.
//
//   node app/e2e/cloud-claim.mjs          headless; this script also plays the person, through hands of its own
//   node app/e2e/cloud-claim.mjs --show   a window you can watch, with a tab for each site; YOU are the person (any email and password: it is all on this computer)
//
// The real code runs: setup/flow.mjs (the temporary account and the install), setup/claim.mjs (whose move each step is), desktop/claim-hands.cjs
// (the agent's hands, over the debugger), inbox-worker.mjs. The stand-ins are test/claim-standin.mjs and test/cloudflare-standin.mjs (Cloudflare's API).
// NOT Cloudflare and no real mail: it shows the pieces fit, not that Cloudflare's pages or a mail provider's would be read this way.
//
// Chrome is found as chrome.mjs says. With none, it says so and exits 0: this is an e2e, not part of "node --test". It starts its own Chrome with a
// new, empty profile and stops that one only.
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { CHROME, launch, connect, openTab } from './chrome.mjs';
import { claimStandin } from '../test/claim-standin.mjs';
import { cloudflare } from '../test/cloudflare-standin.mjs';
import { setUpInbox } from '../setup/cloudflare.mjs';
import { runClaim, fromCloudflare } from '../setup/claim.mjs';
import { newInbox, inboxClient } from '../inbox/client.mjs';

const { claimHands, webmailBox } = createRequire(import.meta.url)('../../desktop/claim-hands.cjs');
const SHOW = process.argv.includes('--show');
const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!CHROME) { say('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }

// ---------- the browser ----------
async function startChrome() {
  const profile = await mkdtemp(path.join(tmpdir(), 'claim-e2e-'));
  const started = await launch(profile, { headless: !SHOW, args: ['--site-per-process'] });
  const cdp = await connect(started.version.webSocketDebuggerUrl), child = started.process;
  const stop = async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await Promise.race([gone, sleep(3000)]); await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); };
  return { cdp, stop };
}
/** a new tab, as a debugger: the shape Electron's webContents.debugger has, which is what drive-agent.cjs expects */
async function tab(cdp) {
  const session = await openTab(cdp), sendCommand = (method, params) => cdp.send(method, params, session);
  await sendCommand('Page.enable');
  return { sendCommand, on: (_e, f) => cdp.on((m) => { if (m.sessionId === session) f(null, m.method, m.params); }) };
}
/** the same tab, with everything the holder sends written down */
const recorded = (dbg, log) => ({ on: dbg.on, sendCommand: (method, params) => { log.push({ method, params }); return dbg.sendCommand(method, params); } });

// ---------- the person (headless runs only): real mouse and keyboard events, as a hand would make them ----------
function hand(dbg) {
  const value = async (expression) => (await dbg.sendCommand('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
  const until = async (expression) => { for (let i = 0; i < 100; i++) { const v = await value(expression).catch(() => null); if (v) return v; await sleep(100); } throw new Error(`the person never saw: ${expression}`); };
  const click = async (selector) => {
    const at = await until(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await dbg.sendCommand('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
  };
  const fill = async (selector, text) => { await click(selector); if (!await value(`document.querySelector(${JSON.stringify(selector)}).value`)) await dbg.sendCommand('Input.insertText', { text }); };
  return { value, until, click, fill };
}

// ---------- one run ----------
const EMAIL = 'someone@example.test';
async function run(chrome, name, { typeEmail = false, existingAccount = false, saysClaimed = false }) {
  say(`\n${name}`);
  const password = `p-${crypto.randomBytes(9).toString('base64url')}`;   // the person's own, made up for this run
  const site = await claimStandin({ existing: existingAccount ? { email: EMAIL, password } : null });
  const cf = await cloudflare({ claim: site.claim });
  const agent = [], events = [], turns = [], asked = [];
  let inTurn = false, claimedByWord = false;
  try {
    // the person has accepted Cloudflare's terms (that press is theirs); everything until the claim is the program's
    const made = await setUpInbox({ acceptTerms: true, name: 'foldbase-inbox', ...cf.options });
    say('  account made and inbox installed; now the claim');

    const dashTab = await tab(chrome.cdp), mailTab = await tab(chrome.cdp);
    const hands = claimHands(recorded(dashTab, agent), { checkHosts: site.rules.checkHosts });
    const mailbox = webmailBox(recorded(mailTab, agent), site.provider, { senders: site.rules.senderDomains, accept: (a) => fromCloudflare(a, site.rules) });
    const me = hand(dashTab), myMail = hand(mailTab);
    const terminal = SHOW ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
    const WORDS = { 'mail-sign-in': 'sign into your mail (the other tab)', 'sign-up': 'type your email and a password, click "I am human", press Continue', 'sign-in': 'sign in', continue: 'press the button to go on', claim: 'press "Claim account"', 'open-it-yourself': 'open the message yourself' };
    const person = {
      async turn(what, detail) {
        turns.push(what);
        say(`  YOUR TURN: ${WORDS[what]}${detail?.why ? ` (${detail.why})` : ''}`);
        if (SHOW) return;
        inTurn = true;
        if (what === 'mail-sign-in') { await myMail.fill('input[type=email]', EMAIL); await myMail.fill('input[type=password]', password); await myMail.click('button[type=submit]'); }
        if (what === 'sign-up') {
          await me.fill('input[type=email]', EMAIL); await me.fill('input[type=password]', password);
          await me.until(`document.querySelector('iframe')?.getBoundingClientRect().height > 0`);
          for (let i = 0; i < 20 && !await me.value(`document.querySelector('[name=cf-turnstile-response]').value`); i++) { await me.click('iframe'); await sleep(250); }
          await me.click('button[type=submit]');
        }
        if (what === 'claim') { await me.click('form[action="/claim"] button'); if (saysClaimed) { await me.until(`location.pathname === '/claimed'`); claimedByWord = true; } }
        inTurn = false;
      },
      async confirm(message) {
        asked.push(message);
        say(`  YOUR CHOICE: "${message.subject}" from ${message.from}, link to ${message.host}${message.signed ? ', signed' : ', not signed'}`);
        return SHOW ? (await terminal.question('  Open it? (y/n) ')).trim().toLowerCase().startsWith('y') : true;
      },
      claimed: async () => claimedByWord,
      stopped: () => false,
    };
    const result = await runClaim({
      // a run nobody is playing ends in under a minute, saying where it stood, not after the hour a person has
      claimUrl: made.claimUrl, claimBy: SHOW ? made.claimBy : new Date(Date.now() + 45_000).toISOString(), hands, mailbox, person, rules: saysClaimed ? { ...site.rules, claimedPath: null } : site.rules,
      ...(typeEmail ? { email: EMAIL } : {}), everyMs: SHOW ? 2000 : 250,
      say: (e) => { events.push(e); if (e.who === 'agent') say(`  agent: ${e.what}${e.host ? ` (${e.host})` : ''}${e.why ? `: ${e.why}` : ''}`); },
    });
    terminal?.close();
    const account = await newInbox({ server: made.url, operatorToken: made.operatorToken });
    const status = await inboxClient(account).status();
    say(`  ${result.done ? `claimed (${result.how})` : `not claimed: ${result.why}; the turns were ${turns.join(', ') || 'none'}`}; Foldbase connected to the inbox, ${status.waiting.n} waiting`);
    return { result, record: site.record, agent, events, turns, asked, password, made, inTurn };
  } finally { await cf.close(); await site.close(); }
}

// ---------- what has to be true ----------
let failed = 0;
const must = (what, ok) => { say(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
function check(r, { typeEmail = false, existingAccount = false }) {
  const typed = r.agent.filter((a) => a.method === 'Input.insertText').map((a) => a.params.text);
  must('the account was claimed', r.result.done === true && r.record.claimed[0] === EMAIL);
  must('the agent pressed no mouse button and no key', !r.agent.some((a) => a.method === 'Input.dispatchMouseEvent' || a.method === 'Input.dispatchKeyEvent'));
  must('no script of the agent’s presses or sends anything', !r.agent.some((a) => a.method === 'Runtime.evaluate' && ['.click(', '.submit(', 'requestSubmit', 'dispatchEvent'].some((w) => a.params.expression.includes(w))));
  must(typeEmail ? 'the agent typed the email address, once, and nothing else' : 'the agent typed nothing', typeEmail ? typed.length === 1 && typed[0] === EMAIL : typed.length === 0);
  must('the password that arrived is exactly what the person typed', r.record.signUps.length === 1 && r.record.signUps[0].password === r.password);
  must('the human check was done once, by the person', r.record.checksSolved.length === 1);
  must('no message from anyone else was opened, nor the older one', !r.record.opened.some((s) => s.startsWith('Private') || s.startsWith('Lookalike') || s.startsWith('Old')));
  must('no message was opened twice', new Set(r.record.opened).size === r.record.opened.length);
  must('mail was searched only for Cloudflare', r.record.searches.every((s) => s === 'cloudflare.com'));
  must(existingAccount ? 'no confirmation was needed or opened' : 'the person was asked before the link was opened', existingAccount ? r.asked.length === 0 && r.record.opened.length === 0 : r.asked.length === 1 && r.record.verified.length === 1);
  const said = JSON.stringify([r.events, r.asked, r.result]);
  must('no claim link, token or password was said', !said.includes('claimToken') && !said.includes('token=') && !said.includes(r.password) && !said.includes(r.made.operatorToken));
}

const chrome = await startChrome();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await chrome.stop(); process.exit(130); });   // Ctrl-C takes its Chrome with it
try {
  if (SHOW) {
    await run(chrome, 'your turn: a new account', {});
  } else {
    check(await run(chrome, 'a new account, the agent typing nothing (the default)', {}), {});
    check(await run(chrome, 'a new account, the agent typing the email address (only if chosen)', { typeEmail: true }), { typeEmail: true });
    check(await run(chrome, 'an account the person already has', { existingAccount: true, saysClaimed: true }), { existingAccount: true });
  }
} finally { await chrome.stop(); }
say(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
