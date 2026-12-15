// cloud-claim-ui.mjs: what "My cloud" shows in the desktop app while it sets up the person's own server. The app does the work (desktop/claim-run.cjs)
// and says where it has got to; this draws that: whose turn it is, the question before a link from their mail is opened, and the box the app lays the
// Cloudflare and mail pages over. Loaded by cloud-ui.js only where the app offers it.
const TERMS = 'https://www.cloudflare.com/terms/', PRIVACY = 'https://www.cloudflare.com/privacypolicy/';
const TURNS = {
  'mail-sign-in': 'Your turn: sign into your mail',
  'sign-up': 'Your turn: sign up or sign in',
  'sign-in': 'Your turn: sign in',
  continue: 'Your turn: press the button to go on',
  claim: 'Your turn: take the account',
  'open-it-yourself': 'Your turn: open Cloudflare’s email',
  confirming: 'Confirming your address',
};

export function mountCloudDesk({ host, connect, redraw, esc }) {
  let now = null, problem = '', typed = '', sent = '', watching = null;
  const card = (title, body) => '<div class="gt">' + title + '</div><div class="card">' + body + '</div>';
  const busy = () => now?.stage === 'setting-up' || now?.stage === 'claiming';

  // the app's views are not part of this page: they are told where the box is, and hidden whenever it is not the thing on the screen
  const place = () => {
    const at = document.getElementById('cloudclaimview');
    let box = { visible: false };
    if (at && now?.stage === 'claiming') {
      const r = at.getBoundingClientRect(), within = document.getElementById('main')?.getBoundingClientRect() || { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      const x = Math.max(r.left, within.left, 0), y = Math.max(r.top, within.top, 0), width = Math.min(r.right, within.right, innerWidth) - x, height = Math.min(r.bottom, within.bottom, innerHeight) - y;
      box = { x, y, width, height, visible: width > 100 && height > 100 && document.elementFromPoint(x + width / 2, y + height / 2) === at };
    }
    const line = JSON.stringify(box);
    if (line !== sent) { sent = line; host.place(box); }
  };
  const take = (next) => {
    now = next;
    if (now?.stage === 'claiming') watching ||= setInterval(place, 200);
    else if (watching) { clearInterval(watching); watching = null; sent = ''; }
    redraw();
  };
  host.subscribe(take);
  host.state().then((s) => { if (s) take(s); });

  function claimCard() {
    const until = now.claimBy ? new Date(now.claimBy).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'the hour is out';
    let h = '<div class="mrow">' + ic('key') + '<span><b data-turn="' + esc(now.turn) + '">' + (now.ask ? 'Your turn: open this link?' : TURNS[now.turn] || 'Opening Cloudflare') + '</b><div class="note">Before ' + esc(until) + (now.why || now.note ? ' · ' + esc(now.why || now.note) : '') + '</div></span><button class="b g" onclick="cloudDeskDo(\'stop\')">Stop</button></div>';
    if (now.ask) h += '<div class="mrow">' + ic('envelope') + '<span><b>' + esc(now.ask.subject) + '</b><div class="note">' + esc(now.ask.from) + ' · opens ' + esc(now.ask.host) + (now.ask.signed ? '' : ' · not signed') + '</div></span><button class="b p" data-answer="yes" onclick="cloudDeskAnswer(true)">Open it</button> <button class="b g" onclick="cloudDeskAnswer(false)">Not now</button></div>';
    const side = (name, label) => '<button class="b' + (now.view === name ? ' p' : '') + '" data-side="' + name + '" onclick="cloudDeskShow(\'' + name + '\')">' + label + '</button>';
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0">' + side('claim', 'Claim page') + side('mail', 'Your mail') +
      (now.turn === 'mail-sign-in' ? '<button class="b g" onclick="cloudDeskDo(\'ownMail\')">I’ll open it myself</button>' : '') +
      '<span class="note" style="flex:1;min-width:0;overflow-wrap:anywhere">' + esc(now.at || '') + '</span><button class="b" onclick="cloudDeskDo(\'claimed\')">I have claimed it</button></div>';
    if (now.view === 'mail' && !now.mail) h += '<div style="display:flex;gap:8px;flex-wrap:wrap"><input id="cloudmail" class="txt u-grow u-minw200" placeholder="Your mail’s web address" value="' + esc(typed) + '" oninput="cloudDeskTyped(this.value)" onkeydown="if(event.key===\'Enter\')cloudDeskGo()"><button class="b p" onclick="cloudDeskGo()">Go</button></div>';
    else h += '<div id="cloudclaimview" style="height:62vh;min-height:360px;border:1px solid var(--s2);border-radius:8px"></div>';
    return card('CLAIM YOUR ACCOUNT', h);
  }

  window.cloudDesk = {
    card() {
      const words = problem || (now?.stage === 'stopped' && now.why && now.why !== 'stopped' ? 'The claim did not finish: ' + now.why + '.' : '');
      const alert = words ? '<div class="alert" role="status">' + esc(words) + '</div>' : '';
      if (now?.stage === 'setting-up') return alert + card('SETTING UP', '<div class="note" role="status">' + esc(now.step) + '…</div>');
      return alert + (now?.stage === 'claiming' ? claimCard() : '');
    },
    // shown where nothing is connected yet
    begin() {
      if (busy()) return '';
      return '<p class="note">' + EODB_ALWAYS_ON.CLOUDFLARE_NOTE + '</p>' + card('YOUR CLOUD', '<div class="note u-mb10">By pressing the button you accept Cloudflare’s <a href="' + TERMS + '" target="_blank" rel="noopener">terms</a> and <a href="' + PRIVACY + '" target="_blank" rel="noopener">privacy policy</a>.</div><button class="b p" onclick="cloudDeskStart()">Accept and set up my cloud</button>');
    },
  };

  window.cloudDeskStart = async () => {
    if (busy()) return;
    if (typeof UNSAVED !== 'undefined' && UNSAVED && !(await keepNow())) return;   // somewhere to keep the connection first
    problem = ''; take({ stage: 'setting-up', step: 'Starting' });
    const out = await host.start({ accept: true, name: 'foldbase-inbox', own: true });
    if (out?.code) await connect(out.code);
    if (out?.error) problem = out.error;
    const s = await host.state(); take(s || { stage: 'stopped' });
  };
  window.cloudDeskAnswer = (yes) => host.answer(yes === true);
  window.cloudDeskShow = (name) => host.show(name);
  window.cloudDeskDo = (what) => host[what]();
  window.cloudDeskTyped = (v) => { typed = v; };
  window.cloudDeskGo = () => host.go(typed);
}
