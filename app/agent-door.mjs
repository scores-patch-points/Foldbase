// agent-door.mjs: the space's shared models as an agent tool sees them: the OpenAI chat API and Ollama's, with tool calls, over the same requests of the log
// as everything else (infer.mjs). What reaches the model is folded first (agent-fold.mjs). Browser-safe: the proxy on a node (infer-proxy.mjs) and the
// agent in the page (spaceFetch) both come through here.
//
// WHAT THIS DOES NOT DO, AND WHY. A tool call is asked for as structured output, so the space's protocol carries no tool fields. Nothing streams across the
// space: each piece of a reply would be its own signed, sealed entry, kept for good. A client that asks to stream gets the whole reply as one piece.
//
// WHAT IS WRITTEN. Every request is an entry of the space: the folded prompt, which holds the files and command output an agent has read, and the reply.
// Both are sealed so that only this device and the one that runs the model can read them (infer.mjs), and the log keeps the sealed copy. That device sees
// all of it, so nothing of an agent goes through unless whoever runs this door has said it may (infer-proxy.mjs `agents`, the tick in the page).

import { ask, askable, isWork, whyNot, T } from './infer.mjs';
import { foldTurn, readReply } from './agent-fold.mjs';
import { agentDoor } from './agent-gary.mjs';

export const WHAT_IS_KEPT = 'Files and command output an agent reads are written into the space sealed: only this device and the one that runs the model can read them, and the sealed copy is kept.';

/** what the space serves, one row per model: { model, window, devices } */
export function sharedModels(space) {
  const rows = new Map();
  for (const n of askable(space)) for (const model of n.models.filter((m) => !isWork(m))) {
    const row = rows.get(model) || rows.set(model, { model, window: null, devices: [] }).get(model);
    row.devices.push(n.device);
    const w = n.windows && n.windows[model];
    if (w) row.window = row.window ? Math.min(row.window, w) : w;   // whichever node takes it, it has to fit
  }
  return [...rows.values()].sort((a, b) => (a.model < b.model ? -1 : 1));
}
export const windowFor = (space, model) => sharedModels(space).find((r) => r.model === model)?.window || null;

const callId = () => `call_${Math.random().toString(36).slice(2, 12)}`;

/** one step: fold, ask a device of the space, read the reply. -> { content, toolCalls, usage, node, report } */
export async function agentTurn(space, { model, messages, tools = [], toolChoice = null, temperature, seed, maxTokens, format = null, waitMs = T.genMs, signal = null } = {}) {
  if (typeof space.syncOnce === 'function') await space.syncOnce().catch(() => { /* offline: what is held here */ });   // the window is a thing a node says
  const no = whyNot(space, model);
  if (no) throw no;
  const f = foldTurn({ messages, tools, toolChoice, window: windowFor(space, model), maxTokens, format, limit: T.maxPrompt - 4000, formatLimit: T.maxFormat });
  // Gary's door: credentials are struck and a prompt the words this program wrote make refusable is refused before anything is sent.
  const door = agentDoor.hand(f.messages, { model, maxTokens: f.maxTokens, material: 1, window: f.report.window, own: f.own, kind: 'agent-door' });
  if (door.refused.length) throw Object.assign(new Error(`Elinor refused the prompt (${door.refused.map((x) => x.rule).join(', ')}): ${door.refused.map((x) => x.detail).join('; ').slice(0, 200)}`), { code: 'GARY_REFUSED', rules: door.refused.map((x) => x.rule) });
  const got = await ask(space, { model, messages: door.messages, format: f.format || null, maxTokens: f.maxTokens, temperature, seed, waitMs, signal });
  const read = f.toolNames.length ? readReply(got.text, f.toolNames) : { content: got.text, call: null };
  return {
    content: read.content,
    toolCalls: read.call ? [{ id: callId(), name: read.call.name, arguments: read.call.arguments }] : [],
    usage: got.usage || null, node: got.node,
    report: { ...f.report, gary: { findings: door.findings.map((x) => ({ rule: x.rule, severity: x.severity })), gaps: door.gaps.map((x) => x.type), struck: door.struck } },
  };
}

// ---- the shapes clients read ---------------------------------------------------------------------------------------------------------------
const usageOf = (u) => ({ prompt_tokens: u?.in || 0, completion_tokens: u?.out || 0, total_tokens: (u?.in || 0) + (u?.out || 0) });
const openaiCalls = (turn) => turn.toolCalls.map((c, i) => ({ index: i, id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } }));

export function openaiResponse(turn, model) {
  const calls = openaiCalls(turn).map(({ index, ...c }) => c);
  return {
    id: `chatcmpl-${callId().slice(5)}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model,
    choices: [{ index: 0, message: { role: 'assistant', content: calls.length ? null : turn.content, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: calls.length ? 'tool_calls' : 'stop' }],
    usage: usageOf(turn.usage),
  };
}

/** the same as server-sent events: the whole reply in one piece, then the end */
export function openaiStream(turn, model, { includeUsage = false } = {}) {
  const head = { id: `chatcmpl-${callId().slice(5)}`, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model };
  const calls = openaiCalls(turn);
  const chunks = [
    { ...head, choices: [{ index: 0, delta: calls.length ? { role: 'assistant', content: null, tool_calls: calls } : { role: 'assistant', content: turn.content }, finish_reason: null }] },
    { ...head, choices: [{ index: 0, delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }] },
    ...(includeUsage ? [{ ...head, choices: [], usage: usageOf(turn.usage) }] : []),
  ];
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
}

export function ollamaMessage(turn) {
  return { role: 'assistant', content: turn.content, ...(turn.toolCalls.length ? { tool_calls: turn.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.arguments } })) } : {}) };
}

/** what an OpenAI-style request asks of agentTurn */
export function fromOpenai(body) {
  const rf = body.response_format;
  return {
    model: String(body.model || ''), messages: body.messages, tools: body.tools || [], toolChoice: body.tool_choice ?? null,
    temperature: body.temperature, seed: body.seed, maxTokens: body.max_completion_tokens ?? body.max_tokens,
    format: rf?.type === 'json_schema' ? rf.json_schema?.schema : rf?.type === 'json_object' ? 'json' : null,
  };
}

/** a `fetch` that the in-page agent (agent.mjs) can be given: its /chat/completions is answered by a device of the space, folded. The address is not used. */
export const spaceFetch = (space, { onTurn = () => {}, waitMs } = {}) => async (_url, init = {}) => {
  const reply = (status, body) => ({ ok: status === 200, status, json: async () => body });
  try {
    const body = JSON.parse(init.body || '{}');
    const turn = await agentTurn(space, { ...fromOpenai(body), signal: init.signal || null, ...(waitMs ? { waitMs } : {}) });
    onTurn(turn);
    return reply(200, openaiResponse(turn, body.model));
  } catch (e) { return reply(e.code === 'NO_NODE' ? 404 : 502, { error: { message: String(e.message).slice(0, 200) } }); }
};
