// nearby-ui.js: what the page says about phones beside it (nearby.mjs). Only the Android app (android/) has a radio; in a browser these show nothing and
// links stay web addresses. Uses the page's ic() and bootScreen().

/** a link for another device: a web address here, or one that opens the app from the other phone's camera. `quiet`: made by the page on its own (on opening), not by the person, so Android is not asked for Bluetooth for it */
function joinUrl(link, key, quiet = false) {
  const part = '#' + (key || 'join') + '=' + link;
  if (window.EODB_SHELL) { if (!quiet) nearbyAskSoon(); return 'https://foldbase.org/link.html' + part; }   // only the app signed with our key is given this address (.well-known/assetlinks.json); any app could claim foldbase://. Android may now ask for Bluetooth
  const base = linkBase();   // a page on this computer links through its hosted relay's address, never its own
  if (!base) throw new Error(NO_LINK);
  // Our hosted relay also serves a copy of the app, which is updated by hand and can be far behind. A link to it opens foldbase.org instead (the routes travel inside the link).
  if (base === 'https://eodb.prometheoid.workers.dev/') return 'https://foldbase.org/' + part;
  return base + part;
}

/** how the radio stands, as [what to say, what the button says or null] */
function nearbySays(s) {
  if (!s.wanted) return ['Share this Foldbase and it syncs with a phone beside you.', null];
  if (s.phones) return [(s.phones === 1 ? '1 phone' : s.phones + ' phones') + ' connected over Bluetooth.', null];
  const word = {
    on: ['Looking for phones that have this Foldbase. Keep Foldbase open on both.', null],
    off: ['Bluetooth is off, so phones nearby cannot be reached.', 'Turn on Bluetooth'],
    unasked: ['Allow Bluetooth to sync with phones beside you, with no internet.', 'Allow'],
    denied: ['Foldbase is not allowed to use Bluetooth, so phones nearby cannot be reached.', 'Allow'],
    location: ['On this version of Android, location has to be on for Bluetooth to find other phones.', 'Turn on location'],
    unsupported: ['This phone cannot do Bluetooth Low Energy, so it cannot sync with a phone beside it.', null],
    failed: ['Bluetooth did not start.', 'Try again'],
  };
  return word[s.radio] || ['Starting Bluetooth…', null];
}

function vNearby() {
  if (!window.EODB_NEARBY) return '';
  const [say, button] = nearbySays(window.EODB_NEARBY.status());
  return '<div id="nearbycard"><div class="gt">PHONES NEARBY</div><div class="card"><div class="fh"><b>' + ic('broadcast') + ' ' + say + '</b></div>'
    + (button ? '<div class="u-mt8"><button class="b p" onclick="EODB_NEARBY.ask()">' + button + '</button></div>' : '')
    + '<div class="note u-mt6">Phones with this Foldbase sync over Bluetooth with no internet. What is sent is encrypted. Someone listening in with radio equipment could see how much is sent, and device ids, but not what it says.</div></div></div>';
}

/** added to the question before a device is removed, in the app */
function nearbyRemovalNote() {
  return window.EODB_SHELL ? '\n\nA phone that only syncs over Bluetooth hears of this the next time it is beside this one. Until then, it and the removed device can still sync with each other.' : '';
}

/**
 * Android asks for Bluetooth only once the person has chosen to reach a phone (made a link for one, or is joining by one), never on its own: the radio
 * starts as soon as a shared space opens, which may be right after making a Foldbase, with nothing on screen to say why.
 */
let nearbyAskWanted = false;
function nearbyAskSoon() { nearbyAskWanted = true; nearbyAskIfDue(); }
function nearbyAskIfDue() {
  const hub = window.EODB_NEARBY;
  if (!nearbyAskWanted || !hub || hub.status().radio !== 'unasked') return;
  nearbyAskWanted = false;
  hub.ask();
}

/** keep the card true while it is on screen */
function nearbyWatch(hub) {
  hub.onStatus(() => { nearbyAskIfDue(); const card = document.getElementById('nearbycard'); if (card) card.outerHTML = vNearby(); });
}

/** joining with no internet: wait for the other phone. false if the person gave up. */
async function findPhone(find) {
  let gaveUp = false;
  nearbyAskSoon();   // this screen says why
  bootScreen('<div class="bootwrap"><div class="bootcard"><div class="bmark">' + ic('broadcast') + '</div><h2>Looking for the other phone</h2>'
    + '<p class="sub">Keep Foldbase open on both phones, close together.</p><p class="sub" id="nstate"></p>'
    + '<button class="b p" id="nask" style="display:none"></button><button class="b g u-mt10" id="ncancel">Cancel</button></div></div>');
  const paint = () => {
    const s = window.EODB_NEARBY.status(), [say, button] = nearbySays(s), state = document.getElementById('nstate'), ask = document.getElementById('nask');
    if (!state) return;
    state.textContent = s.radio === 'on' && !s.phones ? '' : say;   // simply looking is what the screen already says
    ask.style.display = button ? '' : 'none';
    ask.textContent = button || '';
    ask.onclick = () => window.EODB_NEARBY.ask();
  };
  const stop = window.EODB_NEARBY.onStatus(paint);
  paint();
  document.getElementById('ncancel').onclick = () => { gaveUp = true; history.replaceState(null, '', location.pathname + location.search); location.reload(); };
  const found = await find(() => gaveUp);
  stop();
  return found && !gaveUp;
}
