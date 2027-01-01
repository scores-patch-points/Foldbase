'use strict';
// Traffic that touches Foldbase data + the pipe it travels on, kept apart from
// Electron so it can be read and tested on its own (browser-host.cjs logs,
// main.cjs answers, the Who screen draws). Foldbase-touching = sealed bytes
// to a provider route (relay/mailbox/etc, see app/exposure.mjs placeOf);
// everything else is web traffic and stays out of the top strip.

function kindFor(host, encrypted) {
  if (!encrypted) return 'web';
  return 'foldbase-sync'; // seal-box egress defaults to foldbase until routes split it
}

function createCounters() {
  return { inFoldbase: 0, outFoldbase: 0, inWeb: 0, outWeb: 0, blocked: 0, bytesIn: 0, bytesOut: 0 };
}

function count(counters, entry) {
  const e = { dir: 'out', kind: 'web', bytes: 0, verdict: 'allow', ...entry };
  if (e.verdict === 'deny') { counters.blocked += 1; return e; } // stopped here: never sent, never received
  if (e.kind === 'foldbase-sync') {
    if (e.dir === 'in') { counters.inFoldbase += 1; counters.bytesIn += e.bytes || 0; }
    else { counters.outFoldbase += 1; counters.bytesOut += e.bytes || 0; }
  } else {
    if (e.dir === 'in') { counters.inWeb += 1; counters.bytesIn += e.bytes || 0; }
    else { counters.outWeb += 1; counters.bytesOut += e.bytes || 0; }
  }
  return e;
}

function createNetLog(max = 5000) {
  const ledger = [];
  const counters = createCounters();
  return {
    ledger,
    counters,
    also: null,   // app/traffic.mjs, once the server is loaded: Heimdall's Network list
    log(entry) {
      const e = count(counters, { t: Date.now(), ...entry });
      ledger.push(e);
      if (ledger.length > max) ledger.splice(0, ledger.length - max);
      if (this.also) this.also(e);
      return e;
    },
    tail(n = 200) { return ledger.slice(-n); },
  };
}

function parseFirewallOutput(stdout) {
  const s = String(stdout || '');
  if (/enabled/i.test(s)) return { state: 'on', detail: s.trim().slice(0, 120) };
  if (/disabled/i.test(s)) return { state: 'off', detail: s.trim().slice(0, 120) };
  return { state: 'unknown', detail: (s.trim() || 'no output').slice(0, 120) };
}

function vpnStatus(networkInterfaces) {
  const ifs = networkInterfaces || {};
  const names = Object.keys(ifs);
  const hit = names.find((n) => /^(utun|ppp|ipsec|tun|wg|tailscale|hyphae)/i.test(n) && (ifs[n] || []).some((a) => !/^(fe[89ab][0-9a-f]:|169\.254\.)/i.test(a.address)));   // regex-ok: names of cards, link-local addresses. macOS keeps utun cards of its own, with a link-local address only
  return { active: !!hit, iface: hit || null, ifaces: names };
}

/** what a request carries up, as far as Chromium says: a file sent from the disk is not counted */
const sentBytes = (details) => (details.uploadData || []).reduce((n, p) => n + (p.bytes ? p.bytes.length : 0), 0);
/** an address said to be encrypted by its own kind */
const secureUrl = (url) => { try { return ['https:', 'wss:'].includes(new URL(url).protocol); } catch { return null; } };

module.exports = { sentBytes, secureUrl, kindFor, createCounters, count, createNetLog, parseFirewallOutput, vpnStatus };
