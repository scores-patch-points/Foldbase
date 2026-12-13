'use strict';
// Traffic that touches Foldbase data + the pipe it travels on, kept apart from
// Electron so it can be read and tested on its own (browser-host.cjs logs,
// main.cjs answers, the Who screen draws). Foldbase-touching = sealed bytes
// to a provider route (gdrive/gmail/relay/etc, see app/exposure.mjs placeOf);
// everything else is web traffic and stays out of the top strip.

function kindFor(host, encrypted) {
  const h = String(host || '');
  if (!encrypted) return 'web';
  if (/(drive|google|gmail|fastmail|filen|relay|mailbox|nostr|outlook|microsoft|jmap)/i.test(h)) return 'foldbase-sync';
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
    log(entry) {
      const e = count(counters, { t: Date.now(), ...entry });
      ledger.push(e);
      if (ledger.length > max) ledger.splice(0, ledger.length - max);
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
  const hit = names.find((n) => /^(utun|ppp|ipsec|tun0|wg|tailscale)/i.test(n));
  return { active: !!hit, iface: hit || null, ifaces: names };
}

module.exports = { kindFor, createCounters, count, createNetLog, parseFirewallOutput, vpnStatus };
