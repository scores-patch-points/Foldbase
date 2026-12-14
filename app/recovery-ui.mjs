// recovery-ui.mjs: the words and the screens for a recovery phrase: making one, being shown it once, ending it, and using it on a new device when every device is lost. Plain HTML builders (no page,
// no engine), so each can be tested; the page supplies `esc` and `ic` and the actions behind the buttons, as network-ui.mjs's do. Nothing here is shown until a person asks for a recovery phrase.
//
// THE RULE FOR THE WORDS (network-ui.mjs): say what a person can DO, in plain words; none of JARGON; "locked" is the word for protected. And, said here because it is a promise to a person about the one
// thing that can take their account: nothing says the phrase or the account is safe, secure or anonymous. What it says is what a test holds true: who can use the phrase, that it is shown once, and where
// it is not kept. Every sentence a person reads is in COPY (and the errors account-recovery.mjs throws), so a test can lint the whole of it.
//
// The page hook (index.html is not touched here): see the report of this piece, or the end of this file.

export const COPY = {
  recovery: {
    title: 'Recovery phrase',
    intro: 'If you ever lose every one of your devices, a recovery phrase lets a new device take your account back. You write it down once and keep it somewhere of your own.',
    power: 'Whoever has this phrase can lock out all of your devices and take your account over.',
    once: 'It is shown once. Foldbase does not keep it on this device, on any other device or in any place, so it cannot be shown again. If you lose it, end it here and make a new one.',
    make: 'Make a recovery phrase', making: 'Making it…', failed: 'The recovery phrase was not made',
    have: 'A recovery phrase is set up for your devices.',
    haveHelp: 'Ending it means nobody can use it to get into your account again, you included. Whoever still has the phrase could still look at the list of your devices, but could not change who is in your account.',
    end: 'End it', ended: 'Ended. Nobody can use that phrase to get into your account now.',
    endAsk: 'End this recovery phrase? Nobody can use it to get into your account after this, you included. You can make a new one.',
    thisDevice: 'Make it on the device where you first linked your devices. Only that device can.',
    sheetTitle: 'Your recovery phrase',
    sheetHelp: 'Write it down, with its dashes, or save it as a file. Then read it back once to check it. Keep it somewhere of your own.',
    copy: 'Copy', copied: 'Copied.', save: 'Save as a file', kept: 'I have kept it', close: 'Close',
    use: {
      title: 'I lost all my devices',
      line: 'Type your recovery phrase. This device will take your account back, and every device that was in it before is locked out.',
      placeholder: 'FBRK-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX', go: 'Take my account back', working: 'Working…',
      aria: 'Recovery phrase',
    },
    back: (n) => `Your account is back on this device. ${n === 0 ? 'No other device was in it.' : n === 1 ? '1 earlier device is locked out.' : `${n} earlier devices are locked out.`}`,
    backNext: 'The phrase you used still works until you end it. When you can, end it and make a new one.',
    others: (n) => (n === 1 ? '1 more space was kept under this phrase. It is on your list of spaces.' : `${n} more spaces were kept under this phrase. They are on your list of spaces.`),
    errors: {
      BAD_PHRASE: 'That is not a recovery phrase. It starts with FBRK and has eight groups of four letters and numbers.',
      NOT_FOUND: 'Nothing was found for that phrase. Check it, and check that this device can reach the place you set it up.',
      ENDED: 'That recovery phrase was ended, so it cannot be used. If you made a newer one, use that.',
      NOT_REACHED: 'The phrase is right, but your devices could not be reached yet. Check the connection and try again.',
      REVOKED_DEVICE: 'This device was locked out of your account before, and a device that was locked out cannot come back. Use a different device.',
      NO_ACCOUNT: 'There are no linked devices here to make a recovery phrase for. Link your devices first.',
      NOT_ACTIVE: 'This device is not one of your linked devices.',
      NOT_FOUNDER: 'Make it on the device where you first linked your devices. Only that device can.',
      HAS_RECOVERY: 'A recovery phrase is already set up. End it first to make a new one.',
      PHRASE_USED: 'That phrase was used before and ended, and an ended phrase cannot be used again. Make a new one.',
    },
    file: {
      title: 'Foldbase recovery phrase',
      line: 'What it is for: if you lose every one of your devices, this phrase lets a new device take your account back.',
      power: 'Whoever has this phrase can lock out all of your devices and take your account over. Keep this file where only you can reach it, or print it and put it away.',
      how: 'On a new device choose “I lost all my devices” and type the phrase.',
      once: 'Foldbase did not keep a copy. If you lose this, it cannot be shown again.',
    },
  },
};

/** every sentence a person can read here, for the lint (a function is called with a sample) */
export function allWords() {
  const out = [];
  const walk = (v) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); else if (typeof v === 'function') { for (const n of [0, 1, 3]) out.push(v(n)); } };
  walk(COPY);
  out.push(phraseFile('FBRK-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX', new Date(0)));
  return out;
}

const plain = { esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: () => '' };
const H = (h) => ({ ...plain, ...(h || {}) });

/**
 * the card on the Devices screen. view: { have: a recovery phrase is set up, canMake: this device may make one, busy, error }.
 * It is built from what is set up and never from the phrase: it has nowhere to put one, and a view that carries one shows nothing of it.
 * The page supplies recoveryMake() and recoveryEnd().
 */
export function recoveryCardHtml(view, h) {
  const { esc } = H(h), C = COPY.recovery, v = view || {};
  let out = `<div class="gt">${esc(C.title.toUpperCase())}</div>`;
  if (v.error) out += `<div class="note" style="color:var(--bad,#c0392b)">${esc(C.failed)}: ${esc(v.error)}</div>`;
  if (v.have) return out + `<div class="note" style="margin-bottom:8px">${esc(C.have)}</div><div class="note" style="margin-bottom:8px">${esc(C.haveHelp)}</div><button class="b" onclick="recoveryEnd()">${esc(C.end)}</button>`;
  out += `<div class="note" style="margin-bottom:8px">${esc(C.intro)}</div><div class="note" style="margin-bottom:8px">${esc(C.power)}</div>`;
  if (v.busy) return out + `<div class="note">${esc(C.making)}</div>`;
  if (!v.canMake) return out + `<div class="note">${esc(C.thisDevice)}</div>`;
  return out + `<button class="b nadd" onclick="recoveryMake()">${esc(C.make)}</button>`;
}

/** the sheet that shows the phrase, once. It is the only place the phrase is drawn, and the only builder that is given it. The page supplies recoveryCopy(), recoverySave() and recoveryKept(). */
export function phraseSheetHtml(phrase, h) {
  const { esc } = H(h), C = COPY.recovery;
  return `<div class="gt">${esc(C.sheetTitle)}</div><div class="note" style="margin-bottom:8px">${esc(C.power)}</div><div class="note" style="margin-bottom:8px">${esc(C.once)}</div>`
    + `<div class="note" style="margin-bottom:8px">${esc(C.sheetHelp)}</div>`
    + `<textarea readonly rows="3" style="width:100%;font-family:monospace;font-size:1.1em" onclick="this.select()" aria-label="${esc(C.sheetTitle)}">${esc(phrase)}</textarea>`
    + `<div style="margin-top:8px"><button class="b" onclick="recoveryCopy()">${esc(C.copy)}</button> <button class="b" onclick="recoverySave()">${esc(C.save)}</button> <button class="b nadd" onclick="recoveryKept()">${esc(C.kept)}</button></div>`;
}

/** the file a person saves: the phrase, and what it is for */
export function phraseFile(phrase, when = new Date()) {
  const F = COPY.recovery.file;
  return [F.title, '', `Made: ${when.toISOString().slice(0, 10)}`, '', `RECOVERY PHRASE: ${phrase}`, '', F.line, F.power, F.how, F.once, ''].join('\n');
}

/** the form on a new device: view { busy, error }. The page supplies recoveryGo() and reads #recoverPhrase. */
export function recoverFormHtml(view, h) {
  const { esc } = H(h), U = COPY.recovery.use, v = view || {};
  let out = `<div class="gt">${esc(U.title.toUpperCase())}</div><div class="note" style="margin-bottom:8px">${esc(U.line)}</div>`;
  if (v.error) out += `<div class="note" style="color:var(--bad,#c0392b);margin-bottom:8px">${esc(v.error)}</div>`;
  return out + `<input id="recoverPhrase" type="text" autocomplete="off" spellcheck="false" style="width:100%;font-family:monospace" placeholder="${esc(U.placeholder)}" aria-label="${esc(U.aria)}"> `
    + (v.busy ? `<div class="note">${esc(U.working)}</div>` : `<button class="b nadd" onclick="recoveryGo()">${esc(U.go)}</button>`);
}

/** what the new device says when it is done: result { retired: [device], others: [kept space] } */
export function recoveredHtml(result, h) {
  const { esc } = H(h), C = COPY.recovery, r = result || {}, n = (r.retired || []).length, more = (r.others || []).length;
  return `<div class="note" style="margin-bottom:8px">${esc(C.back(n))}</div>` + (more ? `<div class="note" style="margin-bottom:8px">${esc(C.others(more))}</div>` : '') + `<div class="note">${esc(C.backNext)}</div>`;
}

/*
 * The page hook (index.html and network-ui.mjs are not edited by this piece). In index.html:
 *   import * as RecoveryUI from './recovery-ui.mjs'; import * as AcctRecovery from './keys/ins-pattern/account-recovery.mjs'; window.EODB_RECOVERYUI = RecoveryUI; window.EODB_ACCT_RECOVERY = AcctRecovery;
 *   // the box a phrase opens is on the page's relay, as klBox does it:
 *   const recoveryBox = (seedHex) => EODB_HTTP(relayOfPage(), { spaceKey: seedHex });
 *   // on the Devices screen, after the accountHtml card, when ACCT is set up:
 *   html += EODB_RECOVERYUI.recoveryCardHtml({ have: EODB_ACCT_RECOVERY.recoveryState(E).have, canMake: E.networkSummary().founder, busy: RCV.busy, error: RCV.error }, { esc, ic });
 *   async function recoveryMake() { const E = acctEngine(); RCV = { busy: true }; render(); try { const { phrase } = await EODB_ACCT_RECOVERY.makeRecovery(E, recoveryBox); RCV = {}; openSheet(EODB_RECOVERYUI.phraseSheetHtml(phrase, { esc, ic })); window.__phrase = phrase; } catch (e) { RCV = { error: e.message }; } render(); }
 *   // recoverySave() saves EODB_RECOVERYUI.phraseFile(window.__phrase); recoveryKept() and closing the sheet set window.__phrase = null, so the page keeps it only while the sheet is open (it is never put in localStorage or a space).
 *   async function recoveryEnd() { if (!confirm(EODB_RECOVERYUI.COPY.recovery.endAsk)) return; EODB_ACCT_RECOVERY.endRecovery(acctEngine()); render(); }
 *   // on the first screen of a device with no devices of its own ("I lost all my devices"): EODB_RECOVERYUI.recoverFormHtml(RCV, { esc, ic }), and
 *   async function recoveryGo() { const text = document.getElementById('recoverPhrase').value; RCV = { busy: true }; render(); try { const r = await EODB_ACCT_RECOVERY.recoverAccount({ phrase: text, carrierFor: recoveryBox, join: (link) => openAccountFrame... }); ... }
 *   // `join(link)` is whatever the page does to open a link as a new space on this device (the same call as "I have a link from another device"), and must give back the opened space.
 */
