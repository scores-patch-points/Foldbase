// agent.mjs: a coding agent that runs in the page — no binary, no server, no install. It calls a model over fetch, and changes
// files through an `fs` it is handed (OPFS, a Foldbase space, or a plain object in a test), so the same loop runs wherever the
// files are. It is part of the app, so it updates when the app does: there is no second thing to keep in step.
//
// What it can do is what a page can do: read, list, search, write and edit text. It cannot run a shell, a test or git — a browser
// has no process. That is the honest limit, and the loop says so when a task asks for one.
//
// The provider is anything that speaks the OpenAI chat-completions shape with tools (OpenAI, Ollama, Groq, OpenRouter, vLLM…).

import { place } from './oc-find.mjs';
import { makeGate, gateFs, live as leaseLive } from './hyphae/agent.mjs';
import { agentDoor } from './agent-gary.mjs';

export const VERSION = '1';   // the loop's behaviour; shown in the panel, bumped when a round of work changes it

/** a path the agent may touch: relative, forward slashes, no way out of the root */
export function clean(p) {
  const s = String(p == null ? '' : p).replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\.\//, '');
  if (s.includes('\0')) throw new Error('a path cannot hold a null byte');
  if (s.startsWith('/')) throw new Error(`${p} is absolute: names are relative to the workspace root`);
  const parts = s.split('/').filter((x) => x !== '' && x !== '.');
  if (parts.some((x) => x === '..')) throw new Error(`${p} climbs out of the workspace: names may not use ..`);
  return parts.join('/');
}
const dirOf = (p) => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };

/** the tools, as the model is told about them and as they are run. `fs` is { list, read, write, exists }. */
export function makeTools(fs, { maxRead = 200000, maxWrite = 200000, maxResults = 200 } = {}) {
  const need = (a, k) => { if (typeof a?.[k] !== 'string' || !a[k].length) throw new Error(`${k} is required`); return a[k]; };
  const tools = {
    list_files: {
      describe: { description: 'List what is in a folder of the workspace.', parameters: { type: 'object', properties: { path: { type: 'string', description: 'Folder, "" for the root' } } } },
      async run(a) {
        const at = clean(a.path || '');
        const items = await fs.list(at);
        if (!items.length) return `${at || '.'} is empty`;
        return items.slice(0, maxResults).map((e) => (e.dir ? e.name + '/' : `${e.name}  (${e.size} bytes)`)).join('\n') + (items.length > maxResults ? `\n… and ${items.length - maxResults} more` : '');
      },
    },
    read_file: {
      describe: { description: 'Read a text file.', parameters: { type: 'object', properties: { path: { type: 'string' }, from: { type: 'integer', description: 'first line, 1-based' }, to: { type: 'integer', description: 'last line, inclusive' } }, required: ['path'] } },
      async run(a) {
        const p = clean(need(a, 'path'));
        const text = String(await fs.read(p));
        if (text.length > maxRead) throw new Error(`${p} is ${text.length} bytes; read it by lines with from and to`);
        const lines = text.split('\n');
        const from = Math.max(1, Number(a.from) || 1), to = Math.min(lines.length, Number(a.to) || lines.length);
        return lines.slice(from - 1, to).map((l, i) => `${from + i}\t${l}`).join('\n');
      },
    },
    write_file: {
      describe: { description: 'Create or replace a whole file. Prefer edit_file for a change to an existing one.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
      async run(a) {
        const p = clean(need(a, 'path')), body = String(a.content ?? '');
        if (body.length > maxWrite) throw new Error(`that is ${body.length} bytes; the limit for one write is ${maxWrite}`);
        await fs.write(p, body);
        return `wrote ${p} (${body.length} bytes)`;
      },
    },
    edit_file: {
      describe: { description: 'Replace one exact piece of an existing file. The piece must appear exactly once, so a change cannot land in the wrong place.', parameters: { type: 'object', properties: { path: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' } }, required: ['path', 'find', 'replace'] } },
      async run(a) {
        const p = clean(need(a, 'path')), find = need(a, 'find'), replace = String(a.replace ?? '');
        const was = String(await fs.read(p));
        const count = was.split(find).length - 1;
        if (count === 0) throw new Error(`${p} does not contain that text`);
        if (count > 1) throw new Error(`that text appears ${count} times in ${p}: include more of it so the change lands in one place`);
        const now = was.replace(find, replace);
        if (now.length > maxWrite) throw new Error(`the result is ${now.length} bytes; the limit for one write is ${maxWrite}`);
        await fs.write(p, now);
        return `edited ${p}: replaced ${find.length} characters with ${replace.length}`;
      },
    },
    search_files: {
      describe: { description: 'Find text in the workspace. Returns the file and line of each match.', parameters: { type: 'object', properties: { text: { type: 'string' }, path: { type: 'string', description: 'folder to search, "" for all' }, regex: { type: 'boolean' } }, required: ['text'] } },
      async run(a) {
        const want = need(a, 'text'), root = clean(a.path || '');
        let re; try { re = new RegExp(a.regex ? want : want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); } catch (e) { throw new Error('that is not a valid regular expression: ' + e.message); }
        const out = [], seen = new Set();
        const walk = async (dir) => {
          if (out.length >= maxResults) return;
          for (const e of await fs.list(dir)) {
            const at = dir ? dir + '/' + e.name : e.name;
            if (e.dir) { if (!seen.has(at)) { seen.add(at); await walk(at); } continue; }
            let text; try { text = String(await fs.read(at)); } catch { continue; }   // a file it cannot read is passed over, not fatal
            if (text.length > maxRead) text = text.slice(0, maxRead);
            text.split('\n').forEach((line, i) => { if (out.length < maxResults && re.test(line)) out.push(`${at}:${i + 1}: ${line.trim().slice(0, 200)}`); });
          }
        };
        await walk(root);
        return out.length ? out.join('\n') : 'nothing matched';
      },
    },
  };
  return {
    tools,
    /** for the request: what the model may call */
    schema: () => Object.entries(tools).map(([name, t]) => ({ type: 'function', function: { name, ...t.describe } })),
    /** run one call; a refusal is answered to the model as text, not thrown, so it can try another way */
    async call(name, args) {
      const t = tools[name];
      if (!t) return { ok: false, text: `there is no tool called ${name}` };
      try { return { ok: true, text: await t.run(args || {}) }; } catch (e) { return { ok: false, text: String(e?.message || e) }; }
    },
  };
}

/** one round trip to an OpenAI-shaped chat-completions endpoint. Streaming is used when asked; tool calls are read either way. */
async function chat({ url, key, model, messages, tools, signal, fetchImpl, stream, preDoor = true }) {
  // Gary's door: a credential in the task or in a tool's result is struck before it leaves; the words this program writes are not checked here
  // (there are none): the client's own instructions are the client's. Nothing is refused for the transcript's shape: a tool's result is a normal last turn.
  // A fetchImpl that is itself a door (agent-door's spaceFetch, agent-frontier's frontierFetch) folds and reads the prompt after this point, so the
  // pre-door is skipped there: a credential is sealed restorably for a frontier model instead of being struck one-way here (run() sets preDoor).
  const door = preDoor ? agentDoor.hand(messages, { model, maxTokens: 0, material: messages?.length ? 1 : 0, window: null, own: '', kind: 'agent-page' }) : { messages, findings: [], gaps: [], refused: [], struck: 0 };
  if (door.refused.length) throw Object.assign(new Error(`Elinor refused the prompt (${door.refused.map((x) => x.rule).join(', ')}): ${door.refused.map((x) => x.detail).join('; ').slice(0, 200)}`), { code: 'GARY_REFUSED', rules: door.refused.map((x) => x.rule) });
  const at = String(url || '').replace(/\/+$/, '');
  const headers = { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) };
  const body = { model, messages: door.messages, ...(tools?.length ? { tools, tool_choice: 'auto' } : {}) };
  if (stream) body.stream = true;
  const r = await fetchImpl(at + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!r.ok) {
    let why = 'HTTP ' + r.status;
    try { const b = await r.json(); why = b?.error?.message || b?.message || b?.error || why; } catch { /* not json */ }
    throw new Error(`the model answered ${r.status}: ${why}`);
  }
  if (!stream || !r.body) {
    const b = await r.json();
    const m = b?.choices?.[0]?.message || {};
    return { text: String(m.content ?? ''), toolCalls: m.tool_calls || [], message: m, usage: b?.usage };
  }
  // server-sent events: text as it arrives, tool calls assembled from the deltas
  let text = '', read = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
  const calls = [];
  for (;;) {
    const { value, done } = await read.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop() || '';
    for (const line of lines) {
      const s = line.trim(); if (!s.startsWith('data:')) continue;
      const data = s.slice(5).trim(); if (!data || data === '[DONE]') continue;
      let j; try { j = JSON.parse(data); } catch { continue; }
      const d = j?.choices?.[0]?.delta || {};
      if (d.content) text += d.content;
      for (const c of d.tool_calls || []) {
        const at2 = c.index ?? 0;
        calls[at2] ||= { id: c.id || `call_${at2}`, type: 'function', function: { name: '', arguments: '' } };
        if (c.id) calls[at2].id = c.id;
        if (c.function?.name) calls[at2].function.name += c.function.name;
        if (c.function?.arguments) calls[at2].function.arguments += c.function.arguments;
      }
      if (j?.usage) calls.usage = j.usage;
    }
  }
  return { text, toolCalls: calls.filter(Boolean) };
}

/**
 * run a task: the model reads and changes the workspace until it answers without asking for a tool.
 * {provider:{url,key,model,stream?}, fs, task, history, maxSteps, signal, onText, onTool, onStep, lease?, revoked?, referentsOf?, onAudit?, onError?}
 * (onError is the OWNER's: under a lease the model is told that the workspace could not do something, never why; the reason goes here)
 * -> {text, steps, changes, stopped}
 *
 * `lease` (keys/def-pattern/agent-lease.mjs) is for a model that is NOT the person's own: the workspace it is handed is gated (what is already there is named by handles and read only where the owner opened a path;
 * what it writes passes), its answers come back with the handles put back for the owner, and the loop ends when the lease does ({stopped: 'lease'}). Without a lease nothing changes: whether an outside provider should
 * be refused without one is the owner's call (typed gap).
 */
export async function run({ provider = {}, fs, task, history = [], maxSteps = 20, signal, onText = () => {}, onTool = () => {}, onStep = () => {}, fetchImpl = fetch, lease = null, revoked = [], referentsOf = null, onAudit = () => {}, onError = () => {} } = {}) {
  if (!provider.url || !provider.model) throw new Error('the agent needs a model: set its address and name');
  if (!fs) throw new Error('the agent needs a workspace to work in');
  // the prompts are the whole of what this sends: an address that carries them in the clear to another machine is not used
  const at = place(provider.url);
  if (at.abs && !at.encrypted) throw new Error(`${provider.url} is not encrypted, so nothing was sent: the task and the files it reads would be readable on the way. Use https, an .onion address, or a model on this computer`);
  const owner = fs;   // the person's own workspace: the record of a change and its undo are made from THIS, never from what the gate showed the model (the placeholder, or a handle)
  const gate = lease ? makeGate(lease, { referentsOf, audit: onAudit, onError }) : null;
  if (gate) fs = gateFs(fs, gate, lease);
  const realPath = (p) => { const r = gate ? gate.resolve(p) : undefined; return clean(typeof r === 'string' ? r : p); };
  const set = makeTools(fs);
  const said = (t) => (gate ? gate.reveal(t) : t);
  const messages = [...history, { role: 'user', content: String(task || '') }];
  const changes = [];
  const before = async (p) => { try { return String(await owner.read(realPath(p))); } catch { return null; } };

  for (let step = 1; step <= maxSteps; step++) {
    if (lease) { try { leaseLive(lease, { revoked }); } catch (e) { return { text: said(''), steps: step - 1, changes, stopped: 'lease', why: e.message }; } }
    onStep({ step, messages: messages.length });
    const r = await chat({ ...provider, messages, tools: set.schema(), signal, fetchImpl, preDoor: fetchImpl === globalThis.fetch });
    if (r.text) onText(said(r.text));
    messages.push({ role: 'assistant', content: r.text || null, ...(r.toolCalls.length ? { tool_calls: r.toolCalls } : {}) });
    if (!r.toolCalls.length) return { text: said(r.text), steps: step, changes, stopped: 'answered', usage: r.usage };

    for (const call of r.toolCalls) {
      let args = {};
      try { args = call.function.arguments ? JSON.parse(call.function.arguments) : {}; }
      catch (e) { messages.push({ role: 'tool', tool_call_id: call.id, content: 'those arguments are not valid JSON: ' + e.message }); onTool({ name: call.function.name, ok: false, text: 'bad arguments' }); continue; }
      const p = String(args.path ?? '');
      const was = call.function.name === 'write_file' || call.function.name === 'edit_file' ? await before(p) : null;
      const out = await set.call(call.function.name, args);
      // what the page shows, and what an undo would put back: the file as it was, when a change landed
      if (out.ok && (call.function.name === 'write_file' || call.function.name === 'edit_file')) {
        let now = null; try { now = String(await owner.read(realPath(p))); } catch { /* a write that left nothing readable is still a change */ }
        changes.push({ path: realPath(p), before: was, after: now, at: Date.now() });
      }
      onTool({ name: call.function.name, ok: out.ok, text: out.text, path: p });
      messages.push({ role: 'tool', tool_call_id: call.id, content: out.text });
    }
  }
  return { text: '', steps: maxSteps, changes, stopped: 'budget' };
}

/** put a file back as it was: the other half of a change the loop reported. A file the agent created is removed when the
 *  workspace can remove one, and emptied when it cannot. */
export async function undo(fs, change) {
  const p = clean(change.path);
  if (change.before !== null) { await fs.write(p, change.before); return { restored: p }; }
  if (typeof fs.remove === 'function') { await fs.remove(p); return { removed: p }; }
  await fs.write(p, '');
  return { emptied: p };
}
