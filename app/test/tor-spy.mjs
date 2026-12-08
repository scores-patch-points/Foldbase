// For tests: loaded before the program under test (node --import), so it sits UNDER tor.mjs's guard and sees what really leaves the process: every
// TCP connection, name look-up, UDP socket and child process that gets as far as Node. It writes them to $TOR_SPY_LOG, one JSON line each.
// $FAKE_HOSTS ("name=127.0.0.1,…") also makes those names resolve here, so that a direct connection, if one were ever made, would succeed.
import net from 'node:net';
import dns from 'node:dns';
import dgram from 'node:dgram';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const log = process.env.TOR_SPY_LOG;
const hosts = Object.fromEntries((process.env.FAKE_HOSTS || '').split(',').filter(Boolean).map((x) => x.split('=')));
const note = (what) => { if (log) fs.appendFileSync(log, `${JSON.stringify(what)}\n`); };

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const a = Array.isArray(args[0]) ? args[0][0] : args[0];
  note(a && typeof a === 'object' ? { tcp: a.path || `${a.host || 'localhost'}:${a.port}` } : { tcp: `${typeof args[1] === 'string' ? args[1] : 'localhost'}:${a}` });
  return connect.apply(this, args);
};
const lookup = dns.lookup;
dns.lookup = function (name, options, done) {
  if (typeof options === 'function') { done = options; options = {}; }
  note({ lookup: name });
  if (!(name in hosts)) return lookup.call(this, name, options, done);
  return process.nextTick(() => (options && options.all ? done(null, [{ address: hosts[name], family: 4 }]) : done(null, hosts[name], 4)));
};
const plookup = dns.promises.lookup;
dns.promises.lookup = async function (name, options) { note({ lookup: name }); return name in hosts ? (options && options.all ? [{ address: hosts[name], family: 4 }] : { address: hosts[name], family: 4 }) : plookup.call(this, name, options); };
const udp = dgram.createSocket;
dgram.createSocket = function (...args) { note({ udp: 'socket' }); return udp.apply(this, args); };
const send = dgram.Socket.prototype.send;
dgram.Socket.prototype.send = function (...args) { note({ udp: 'send' }); return send.apply(this, args); };
const spawn = childProcess.ChildProcess.prototype.spawn;
childProcess.ChildProcess.prototype.spawn = function (options) { note({ program: options.file }); return spawn.call(this, options); };
syncBuiltinESMExports();
