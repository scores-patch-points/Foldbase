// agent-frontier.mjs: the coding agent's door to a model by address. It is the same door for a model on this computer and for a
// frontier model off it, and the difference is what goes in the content:
//
//   fold (agent-fold.mjs)     every step is folded: the transcript is not stacked into the context; the files as they stand now are in
//                             full when they bear on the task, the rest by name; an old step is one record. Non-context-growing.
//   Gary (agent-gary.mjs)     every folded prompt goes through Gary's door for code: a credential is struck, a JSON ask in our own
//                             words and nothing-in-view are refused before the network, prohibitions/repeats/window are findings.
//   seal (agent-egress.mjs)   when the address is OFF this computer (a frontier model), the folded prompt is sealed before it leaves:
//                             secrets and addresses are replaced by stand-ins and put back on this computer in the reply. When the
//                             address is on this computer (a local model), the real content goes (Gary-read, folded) and nothing is sealed.
//   send                      one OpenAI-shaped chat-completions call with the folded prompt and the schema in response_format (the tool
//                             catalogue stays out of a native tools field); the reply is read back into a tool call or words, unsealed,
//                             and handed to agent.mjs in the shape it already reads.
//
// Refusals before the network: an off-computer address that is not encrypted (https/.onion) is not called; an off-computer address with
// no sealer is not called (there is no unsealed fallback); Gary's refusals throw { code: 'GARY_REFUSED' }; a seal that leaves a secret
// shape throws. Nothing here streams: a reply arrives whole and is returned as JSON (agent.mjs treats a response with no `body` as JSON).

import { foldTurn, readReply, F } from './agent-fold.mjs';
import { agentDoor } from './agent-gary.mjs';
import { openaiResponse } from './agent-door.mjs';
import { onDevice } from './ai-doors.mjs';
import { place } from './oc-find.mjs';
import { makeEgress } from './agent-egress.mjs';

export { makeEgress };

const callId = () => `call_${Math.random().toString(36).slice(2, 12)}`;
const usageOf = (u) => ({ in: Number.isFinite(u?.prompt_tokens) ? u.prompt_tokens : 0, out: Number.isFinite(u?.completion_tokens) ? u.completion_tokens : 0 });

/** a fresh 32-byte key for one run's seal: stand-ins are the same for every step of the run and different in any other */
export const freshKey = () => globalThis.crypto.getRandomValues(new Uint8Array(32));

/** a sealer for one run (a frontier call needs one; a local one does not) */
export const makeSealer = ({ key, names = [], roots = [] } = {}) => makeEgress({ key: key || freshKey(), names, roots });

/**
 * frontierFetch({ url, key, model, base, window, sealer, fetchImpl, onReport }) -> a fetch for agent.mjs's run():
 * it receives the agent's growing transcript with native tools, and sends a folded, Gary-read (and, off this computer, sealed) prompt.
 * `sealer` is required when the address is off this computer; when it is on this computer it is unused and real content goes.
 */
export function frontierFetch({ url, key = '', model = '', base, window = null, sealer = null, fetchImpl = (...a) => globalThis.fetch(...a), onReport = () => {} } = {}) {
  const at = place(url, base);
  const frontier = !!at.abs && !onDevice(url, base);
  if (frontier && !at.encrypted) throw new Error(`${url} is not encrypted, so nothing was sent: the task and the files it reads would be readable on the way. Use https, an .onion address, or a model on this computer`);
  if (frontier && !sealer) throw new Error('a model off this computer gets sealed content only, and no sealer was given: nothing was sent');
  const dest = String(url || '').replace(/\/+$/, '') + '/chat/completions';   // regex-ok: trailing slashes of an address

  return async function fetchForAgent(_u, init = {}) {
    const body = JSON.parse((init && init.body) || '{}');
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const folded = foldTurn({ messages, tools: Array.isArray(body.tools) ? body.tools : [], toolChoice: body.tool_choice ?? null, window: window || (frontier ? F.frontierWindow : F.window), maxTokens: body.max_tokens ?? null });
    // sealed first, then Gary reads what would leave (so a credential becomes a restorable stand-in, never a one-way strike the model
    // could copy back into a file): the model never sees the value, and an edit that quotes it still lands on the real bytes.
    const sealed = frontier ? sealer.sealMessages(folded.messages) : folded.messages;
    const door = agentDoor.hand(sealed, { model: model || body.model || '', maxTokens: folded.maxTokens, material: messages.length ? 1 : 0, window: folded.report.window, own: folded.own, kind: frontier ? 'agent-frontier' : 'agent-local' });
    if (door.refused.length) throw Object.assign(new Error(`Elinor refused the prompt (${door.refused.map((x) => x.rule).join(', ')}): ${door.refused.map((x) => x.detail).join('; ').slice(0, 200)}`), { code: 'GARY_REFUSED', rules: door.refused.map((x) => x.rule) });

    const asked = {
      model: model || body.model || '',
      messages: door.messages,
      ...(folded.format ? { response_format: { type: 'json_schema', json_schema: { name: 'reply', schema: folded.format } } } : {}),
      ...(folded.maxTokens ? { max_tokens: folded.maxTokens } : {}),
    };
    const r = await fetchImpl(dest, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) }, body: JSON.stringify(asked), signal: init.signal });
    if (!r.ok) {
      let why = 'HTTP ' + r.status;
      try { const b = await r.json(); why = b?.error?.message || b?.message || b?.error || why; } catch { /* not json */ }
      throw new Error(`the model answered ${r.status}: ${why}`);
    }
    const j = await r.json();
    const text = String(j?.choices?.[0]?.message?.content ?? '');
    const read = folded.toolNames.length ? readReply(text, folded.toolNames) : { content: text, call: null };
    let content = read.content || '';
    let call = read.call || null;
    if (frontier) {
      content = sealer.restoreText(content);
      if (call) call = { name: call.name, arguments: sealer.restoreValue(call.arguments) };
    }
    const turn = {
      content,
      toolCalls: call ? [{ id: callId(), name: call.name, arguments: call.arguments && typeof call.arguments === 'object' ? call.arguments : {} }] : [],
      usage: usageOf(j?.usage), node: frontier ? 'frontier' : 'local',
      report: {
        ...folded.report, frontier, sealed: frontier ? sealer.stats() : null,
        gary: { findings: door.findings.map((x) => ({ rule: x.rule, severity: x.severity })), gaps: door.gaps.map((x) => x.type), struck: door.struck },
      },
    };
    onReport(turn);
    return { ok: true, status: 200, json: async () => openaiResponse(turn, asked.model) };
  };
}
