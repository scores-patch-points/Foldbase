// mcp-client.mjs: what an assistant's client does, for the tests: run the tools over stdio and talk to them, one JSON-RPC message a line.
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const COMMAND = path.join(path.dirname(fileURLToPath(import.meta.url)), '_typed.mjs');   // the space's own tools; the command an AI runs is tested in keeper.test.mjs
export const children = [];

/** an MCP client over the command's stdio. Settings go in the environment, as a client's configuration gives them; none on the command line. */
export function mcpClient(home, env) {
  const child = spawn(process.execPath, [COMMAND, 'mcp'], { env: { PATH: process.env.PATH, HOME: home, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  children.push(child);
  const waiting = new Map(), stray = [], raw = []; let buffer = '', errors = '', id = 0;   // raw: every line the command wrote to stdout, exactly as an agent on the other end receives it
  child.stderr.on('data', (d) => { errors += d; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buffer += d;
    let at; while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at); buffer = buffer.slice(at + 1); raw.push(line);
      const message = JSON.parse(line);   // anything but a protocol message on stdout fails the test here
      assert.equal(message.jsonrpc, '2.0');
      if (waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); } else stray.push(message);
    }
  });
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const request = (method, params, ms = 60000) => new Promise((resolve, reject) => {
    const n = ++id, timer = setTimeout(() => reject(new Error(`no answer to ${method} in ${ms} ms: ${errors}`)), ms);
    waiting.set(n, (m) => { clearTimeout(timer); resolve(m); });
    send({ jsonrpc: '2.0', id: n, method, ...(params ? { params } : {}) });
  });
  return {
    child, stray, raw, send, request, get stderr() { return errors; },
    async open(protocolVersion = '2025-06-18') {
      const r = await request('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' } });
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      return r.result;
    },
    async tools() { return (await request('tools/list')).result.tools.map((t) => t.name); },
    /** call a tool that should work: its answer */
    async call(name, args, ms) {
      const r = await request('tools/call', { name, arguments: args || {} }, ms);
      assert.ok(r.result && !r.result.isError, `${name}: ${r.result ? r.result.content[0].text : r.error.message}\n${errors}`);
      return JSON.parse(r.result.content[0].text);
    },
    /** call a tool that should be refused: what it said */
    async refused(name, args) {
      const r = await request('tools/call', { name, arguments: args || {} });
      assert.equal(r.result?.isError, true, `${name} should have been refused: ${JSON.stringify(r)}`);
      return r.result.content[0].text;
    },
    close: () => new Promise((resolve) => { if (child.exitCode !== null) return resolve(child.exitCode); child.on('exit', resolve); child.stdin.end(); }),
  };
}

