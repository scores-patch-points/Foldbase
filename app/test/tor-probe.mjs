// For tor.test.mjs: a process under the Tor guard that tries things and says what happened, as one JSON line.
//   node --import ./tor-spy.mjs tor-probe.mjs <only|use> <socks port> <what> <json>
// The named imports and the references held below are taken BEFORE the guard is installed, as code written without Tor in mind would take them.
import net, { connect as namedConnect } from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import http2 from 'node:http2';
import dns, { lookup as namedLookup } from 'node:dns';
import { lookup as namedPromiseLookup, resolve4 } from 'node:dns/promises';
import dgram, { createSocket as namedUdp } from 'node:dgram';
import childProcess, { spawn as namedSpawn, execSync as namedExecSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import nodeModule from 'node:module';
import { installTor } from '../tor.mjs';

const held = { connect: net.connect, createConnection: net.createConnection, fetch: globalThis.fetch, spawn: childProcess.spawn };
const [mode, socks, what, json] = process.argv.slice(2);
const plan = JSON.parse(json || '{}');
installTor({ mode, socks: `127.0.0.1:${socks}` });

const words = (e) => [e && e.message, e && e.cause && e.cause.message].filter(Boolean).join(' / ') || String(e);
const attempt = async (fn) => {
  let timer;
  try { return { ok: true, value: await Promise.race([fn(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('NOTHING HAPPENED')), 8000); })]) }; }
  catch (e) { return { ok: false, error: words(e), name: e && e.name }; }
  finally { clearTimeout(timer); }
};
const socket = (make) => () => new Promise((yes, no) => { const s = make(); s.once('connect', () => { s.destroy(); yes('connected'); }); s.once('error', no); });
const called = (fn, ...args) => () => new Promise((yes, no) => fn(...args, (e, v) => (e ? no(e) : yes(v))));
const request = (lib, url) => () => new Promise((yes, no) => lib.get(url, (r) => { r.resume(); yes(r.statusCode); }).on('error', no));

const DOES = {
  // every way out there is, at a server on this machine that would take it
  async direct({ tcp, udp, name }) {
    const at = `127.0.0.1:${tcp}`;
    return {
      'net.connect': socket(() => net.connect(tcp, '127.0.0.1')),
      'net.connect by name': socket(() => net.connect({ host: name, port: tcp })),
      'net.createConnection': socket(() => net.createConnection({ host: '127.0.0.1', port: tcp })),
      'new Socket().connect': socket(() => new net.Socket().connect(tcp, '127.0.0.1')),
      'named import connect': socket(() => namedConnect(tcp, '127.0.0.1')),
      'net.connect held from before': socket(() => held.connect(tcp, '127.0.0.1')),
      'createConnection held from before': socket(() => held.createConnection(tcp, '127.0.0.1')),
      'local socket': socket(() => net.connect('/tmp/foldbase-no-such.sock')),
      'tls.connect': socket(() => tls.connect({ host: '127.0.0.1', port: tcp })),
      'http.get': request(http, `http://${at}/`),
      'http.get by name': request(http, `http://${name}:${tcp}/`),
      'https.get': request(https, `https://${at}/`),
      // (http2 over plain TCP says 'connect' before it has anything to say it about: what counts is whether a request gets an answer)
      http2: () => new Promise((yes, no) => { const s = http2.connect(`http://${at}`); s.on('error', no); const q = s.request(); q.on('response', () => yes('answered')); q.on('error', no); q.end(); }),
      WebSocket: async () => new WebSocket(`ws://${at}/`) && 'made',
      'fetch held from before': () => held.fetch(`http://${at}/`).then((r) => r.status),
      'dns.lookup': called(dns.lookup, name),
      'dns.lookup named import': called(namedLookup, name),
      'dns.promises.lookup': () => dns.promises.lookup(name),
      'dns/promises lookup': () => namedPromiseLookup(name),
      'dns.resolve4': called(dns.resolve4, name),
      'dns/promises resolve4': () => resolve4(name),
      'dns.resolveTxt': called(dns.resolveTxt, name),
      'dns.reverse': called(dns.reverse, '127.0.0.1'),
      'new Resolver()': async () => { const r = new dns.Resolver(); r.setServers([`127.0.0.1:${udp}`]); return called(r.resolve4.bind(r), name)(); },
      'new promises Resolver()': async () => { const r = new dns.promises.Resolver(); r.setServers([`127.0.0.1:${udp}`]); return r.resolve4(name); },
      'dgram.createSocket': async () => dgram.createSocket('udp4') && 'made',
      'dgram named import': async () => namedUdp('udp4') && 'made',
      'new dgram.Socket().send': () => new Promise((yes, no) => { const s = new dgram.Socket('udp4'); s.send('leak', udp, '127.0.0.1', (e) => (e ? no(e) : yes('sent'))); }),
      spawn: async () => childProcess.spawn('true') && 'started',
      'spawn named import': async () => namedSpawn('true') && 'started',
      'spawn held from before': async () => held.spawn('true') && 'started',
      exec: async () => childProcess.exec('true') && 'started',
      execFile: async () => childProcess.execFile('true') && 'started',
      fork: async () => childProcess.fork('x.mjs') && 'started',
      spawnSync: async () => childProcess.spawnSync('true').status,
      execSync: async () => String(childProcess.execSync('true')),
      'execSync named import': async () => String(namedExecSync('true')),
      execFileSync: async () => String(childProcess.execFileSync('true')),
      'worker thread': async () => new Worker('1', { eval: true }) && 'started',
      'loader hook': async () => nodeModule.register('data:text/javascript,') || 'registered',
      'process.binding': async () => process.binding('tcp_wrap') && 'had',
      'process.dlopen': async () => process.dlopen({ exports: {} }, '/nowhere.node') || 'loaded',
      'listen (net)': () => new Promise((yes, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, () => { s.close(); yes('listening'); }); }),
      'listen (http)': () => new Promise((yes, no) => { const s = http.createServer(); s.once('error', no); s.listen(0, () => { s.close(); yes('listening'); }); }),
    };
  },
  // the things named as refused
  async features({ tcp, onion }) {
    const { directAdapter, reticulumAdapter, lxmfAdapter, lxmfAdapterVia, tcpChannel } = await import('../tcp.mjs');
    const { startLxmfBot } = await import('../lxmf-bot.mjs');
    const hex = 'ab'.repeat(16);
    return {
      direct: () => directAdapter(`direct:tcp://relay.foldbase.test:${tcp}`),
      'direct to an onion': () => directAdapter(`direct:tcp://${onion}:${tcp}`),
      reticulum: () => reticulumAdapter(`reticulum:${hex}`),
      lxmf: () => lxmfAdapter(`lxmf:${hex}?tag=${hex}`),
      'lxmf through its daemon': () => lxmfAdapterVia(`127.0.0.1:${tcp}`)(`lxmf:${hex}?tag=${hex}`),
      'lxmf bot': () => startLxmfBot({}, { allow: [hex], bridge: `127.0.0.1:${tcp}` }),
      'tcp to this machine': () => tcpChannel('127.0.0.1', tcp),
      'fetch this machine': () => fetch(`http://127.0.0.1:${tcp}/`),
      'fetch localhost': () => fetch(`http://localhost:${tcp}/`),
      'fetch the local network': () => fetch('http://192.168.1.20/'),
      'fetch a printer by its short name': () => fetch('http://printer/'),
      'fetch .local': () => fetch('http://nas.local/'),
      'the email step\'s usual bridge': async () => { const { runNode } = await import('../automation.mjs'); const r = await runNode({ type: 'email', fields: { action: 'fetch' } }, {}, {}); if (!r.ok) throw new Error(r.error); return r.output; },
    };
  },
  // web requests, which should go through the SOCKS port
  async web({ cases }) {
    const run = async ({ url, init = {}, abortAfter }) => {
      const c = new AbortController(), t = abortAfter ? setTimeout(() => c.abort(), abortAfter) : null;
      try {
        const r = await fetch(url, abortAfter ? { ...init, signal: c.signal } : init);
        return { status: r.status, url: r.url, redirected: r.redirected, headers: Object.fromEntries(r.headers), cookies: r.headers.getSetCookie(), text: await r.text() };
      } finally { clearTimeout(t); }
    };
    return Object.fromEntries(Object.entries(cases).map(([k, v]) => [k, () => run(v)]));
  },
  async ingest({ urls }) {
    const { fetchUrl } = await import('../fetchurl.mjs');
    return Object.fromEntries(Object.entries(urls).map(([k, u]) => [k, async () => { const r = await fetchUrl(u); return { text: new TextDecoder().decode(r.bytes), url: r.url }; }]));
  },
  async mail({ host, smtp, imap, tlsHost, tlsPort }) {
    const m = await import('../mail.mjs');
    const sign = { user: 'me@example.org', pass: 'app pass' };
    return {
      smtp: () => m.smtpSend({ host, port: smtp, plain: true, ...sign, from: 'me@example.org', to: 'a@example.org', subject: 'over tor', text: 'hello' }),
      imap: () => m.imapFetch({ host, port: imap, plain: true, ...sign }),
      ...(tlsPort ? { 'imap over TLS': () => m.imapCheck({ host: tlsHost, port: tlsPort, ...sign }) } : {}),
    };
  },
  async submission({ host }) {
    const { smtpCheck } = await import('../mail.mjs');
    return { starttls: () => smtpCheck({ host, port: 587, user: 'me@example.org', pass: 'app pass' }) };
  },
  async channel({ onion, tcp }) {
    const { directAdapter } = await import('../tcp.mjs');
    return { 'direct to an onion': async () => { const c = await directAdapter(`direct:tcp://${onion}:${tcp}`); await c.putNew('x/1', new TextEncoder().encode('hi')); const l = await c.list(); c.close?.(); return l; } };
  },
};

const results = {};
for (const [k, fn] of Object.entries(await DOES[what](plan))) results[k] = await attempt(fn);
process.stdout.write(`${JSON.stringify(results)}\n`, () => process.exit(0));
