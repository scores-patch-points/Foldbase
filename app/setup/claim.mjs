// setup/claim.mjs: making the temporary Cloudflare account that flow.mjs made into the person's own, with the agent doing what is not the person's to do.
//
// WHY THE PERSON SIGNS UP. Cloudflare's terms (cloudflare.com/terms, 2.2.1, read 2026-12-14) rule out signing up on someone else's behalf (a), and
// automated agents that produce accounts or generate automated requests (e). Its own route for agents is the temporary account: the program makes it
// once the person has accepted the terms, and the person claims it by signing up or signing in. So nothing here creates a Cloudflare sign-in.
//
// THE PERSON signs into their own email, does Cloudflare's form (their address, their password, any "are you human" check, the button), says yes
// before a link from their mail is opened, and presses whatever takes the account.
// THE AGENT opens the claim link, finds only Cloudflare's confirmation message, checks who sent it and where its link goes, shows that, and opens it
// once the person says yes. It is given no way to press a button on Cloudflare's pages or to reach a password box, and it draws nothing over them
// (2.2.1 (f)). It types the person's email address only if the caller passes one: the terms do not say either way, so that is off unless chosen.
//
// The hands, the mailbox and the person are given in (desktop/claim-hands.cjs drives a real page), so these rules are held without a browser.
// Nothing here is kept or logged: the claim link and the link in the mail are keys to the account, and only their host is ever said.

export const CLOUDFLARE = {
  linkHosts: ['dash.cloudflare.com'],             // where a claim link or a confirmation link may lead
  senderDomains: ['cloudflare.com'],              // the sender's address is at one of these, or below it
  checkHosts: ['challenges.cloudflare.com'],      // an "are you human" check is served from here
  verifyPath: null,                               // typed gap: the path of the real confirmation link has not been seen; without it, one link only
  claimedPath: null,                              // typed gap: what the real page shows once claimed has not been seen; without it, the person says
  allowHttp: false,                               // a stand-in on this computer only
};

const HOUR = 3600_000;
const SKEW = 2 * 60_000;        // typed, not measured: how far a mail server's clock may be behind this one
const EVERY = 3000;             // typed, not measured: how often the page and the mailbox are looked at

/** the link as a URL the agent may open, or null: https, no sign-in written into the address, and a host named exactly */
export function safeLink(text, rules = CLOUDFLARE) {
  let u; try { u = new URL(String(text)); } catch { return null; }
  const local = rules.allowHttp && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
  if (u.username || u.password) return null;
  return rules.linkHosts.includes(u.host) ? u : null;
}

const domainChar = (c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c === '.' || c === '-';
/** who sent it, by the address alone: a name shown beside it counts for nothing, and a letter from another alphabet refuses it */
export function fromCloudflare(address, rules = CLOUDFLARE) {
  const parts = String(address || '').split('@');
  if (parts.length !== 2 || !parts[0]) return false;
  const domain = parts[1].toLowerCase();
  return [...domain].every(domainChar) && rules.senderDomains.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** is this the message to act on? { ok, link, host, signed } or { ok: false, why } */
export function checkMessage(message, { rules = CLOUDFLARE, since }) {
  if (!fromCloudflare(message?.from, rules)) return { ok: false, why: 'it is not from Cloudflare' };
  if (!(message.at >= since)) return { ok: false, why: 'it came before this setup started' };
  // "signed by" is the mail provider's own check of the sender. Where it shows one it must be Cloudflare's; where it shows none, that is said.
  if (message.signedBy && !fromCloudflare(`x@${message.signedBy}`, rules)) return { ok: false, why: 'your mail provider says someone else signed it' };
  const safe = [...new Set((message.links || []).map((l) => safeLink(l, rules)?.href).filter(Boolean))];
  const links = rules.verifyPath ? safe.filter((l) => new URL(l).pathname === rules.verifyPath) : safe;
  if (!links.length) return { ok: false, why: 'it has no link to Cloudflare' };
  if (links.length > 1) return { ok: false, why: 'it has more than one link, and which confirms your address is not certain' };
  return { ok: true, link: links[0], host: new URL(links[0]).host, signed: !!message.signedBy };
}

/**
 * Run the claim from the link to "it is yours".
 *   hands    { open(url), look() -> { host, path, password, email, emailEmpty, humanCheck } | null, fillEmail(address), show() }
 *   mailbox  { signedIn() -> boolean, find({ since }) -> [{ from, at, subject, signedBy, links }], show() }   (only Cloudflare's messages)
 *   person   { turn(what, detail), confirm(message) -> boolean, claimed() -> boolean, stopped() -> boolean, ownMail() -> boolean }
 *            ownMail: they would rather open Cloudflare's message themselves (or their mail page is not understood): no mail is read
 *   email    only to have the agent type it into Cloudflare's email box; leave it out and the person types it
 * Returns { done, how } or { done: false, why }.
 */
export async function runClaim({ claimUrl, claimBy, email, hands, mailbox, person, rules = CLOUDFLARE, say = () => {}, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), everyMs = EVERY }) {
  const claim = safeLink(claimUrl, rules);
  if (!claim) throw new Error('That is not a Cloudflare claim link.');
  const since = now() - SKEW, until = Date.parse(claimBy || '') || now() + HOUR;
  const stopped = () => person.stopped?.() === true;
  const over = () => (stopped() ? { done: false, why: 'stopped' } : now() >= until ? { done: false, why: 'the hour to claim the account ran out' } : null);
  let told = '';
  const turn = async (what, detail) => { if (told === what) return; told = what; say({ who: 'person', what }); await person.turn(what, detail); };

  // 1. the person's mail first, so the confirmation can be found when it comes. It is never a wall: the claim has an hour, so they can pass it by.
  let reads = true;
  while (reads && !await mailbox.signedIn().catch(() => false)) {
    if (over()) return over();
    if (await person.ownMail?.()) { reads = false; break; }
    if (told !== 'mail-sign-in') await mailbox.show?.();
    await turn('mail-sign-in');
    await sleep(everyMs);
  }

  // 2. Cloudflare's page: the address is typed in; the password, the human check and the button are the person's
  // a page that does not load is said, never the end of the claim: the account is there for the whole hour
  const open = (url) => hands.open(url).then(() => true, () => { say({ who: 'agent', what: 'could not open the page', problem: true }); return false; });
  if (await open(claim.href)) say({ who: 'agent', what: 'opened', host: claim.host });
  let filled = false, asked = false, opened = false, sentBack = false, refused = '', quietAtClaim = 0, unread = false;
  while (!over()) {
    if (await person.claimed?.()) return { done: true, how: 'you said so' };
    if (reads && await person.ownMail?.()) reads = false;
    const page = await hands.look();   // null while a page is loading
    if (page) {
      const here = rules.linkHosts.includes(page.host);
      if (rules.claimedPath && here && page.path === rules.claimedPath) return { done: true, how: 'Cloudflare says so' };
      if (here && page.emailEmpty && email && !filled) { filled = await hands.fillEmail(email); if (filled) say({ who: 'agent', what: 'typed your email address' }); }
      const form = page.password || page.humanCheck;
      // the claim link's own page with nothing to fill in, seen twice (a page still drawing itself can look like that once)
      quietAtClaim = here && !form && !page.email && page.path === claim.pathname ? quietAtClaim + 1 : 0;
      if (form) {
        const what = opened ? 'sign-in' : 'sign-up';
        if (told !== what) await hands.show?.();
        asked = true;
        await turn(what, { humanCheck: !!page.humanCheck });
      } else if (page.email && !asked) {
        await turn('continue');   // a first page that asks for the address alone
      } else if (opened && !sentBack) {
        // 4. confirmed: back to the claim link, where taking the account is the person's button
        sentBack = true;
        await open(claim.href);
      } else {
        if (asked && !opened && reads) {
          // 3. the form was sent: now, and only now, look for Cloudflare's message
          let mail = [];
          try { mail = await mailbox.find({ since }); }   // a page that did not load is tried again at the next look, not the end of the claim
          catch { if (!unread) say({ who: 'agent', what: 'could not look in your mail yet', problem: true }); unread = true; }
          const found = mail.sort((a, b) => b.at - a.at).map((message) => ({ message, check: checkMessage(message, { rules, since }) }));
          const good = found.find((x) => x.check.ok);
          if (good) {
            const { message, check } = good;
            // no to the agent is not no to the account: nothing more is read, and they open it themselves if they want to
            if (!await person.confirm({ from: message.from, subject: message.subject, host: check.host, signed: check.signed })) reads = false;
            else if (await open(check.link)) { opened = true; say({ who: 'agent', what: 'opened the confirmation', host: check.host }); }
            else reads = false;
          } else if (found.length && refused !== found[0].check.why) {
            refused = found[0].check.why;
            say({ who: 'agent', what: 'left a message alone', why: refused });
            await turn('open-it-yourself', { why: refused });
          }
        }
        if (quietAtClaim >= 2 && told !== 'claim') { await hands.show?.(); await turn('claim'); }
        else if (asked && !opened && !reads && !quietAtClaim) await turn('open-it-yourself');   // the form is sent and no mail is being read
      }
    }
    await sleep(everyMs);
  }
  return over();
}
