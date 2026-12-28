// engine.mjs: one step asked of Claude, two ways. Both take a system text, one prompt and the tools, and answer
// { text, calls: [{ name, input }] }. Neither is given a history, or a tool of its own that touches anything.
//   api   Anthropic's library with this node's key or `ant auth login`
//   cli   the `claude` command signed in on this node, as a model only: its tools, settings, MCP and memory of the call off
import os from 'node:os';
import { spawn } from 'node:child_process';
import { childEnv } from './work.mjs';

export const MODEL = process.env.EODB_CODE_MODEL || 'claude-opus-5-6';

export function apiEngine(client) {
  return {
    name: 'api',
    async step({ system, prompt, blocks = [prompt], marks = [], tools, signal, onText = () => {} }) {
      // marked blocks are where a later call may read back to. The first mark (code that has stopped moving) is kept an hour,
      // for a person on a phone who pauses; the last (this piece of work, growing) five minutes.
      const content = blocks.map((text, i) => ({ type: 'text', text, ...(marks.includes(i) ? { cache_control: i === blocks.length - 1 ? { type: 'ephemeral' } : { type: 'ephemeral', ttl: '1h' } } : {}) }));
      const stream = client.beta.messages.stream({
        model: MODEL, max_tokens: 64000, system, tools, messages: [{ role: 'user', content }],
        thinking: { type: 'adaptive' }, output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      }, { signal });
      stream.on('text', onText);
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') throw new Error('Claude declined that');
      const calls = msg.content.filter((b) => b.type === 'tool_use').map((b) => ({ name: b.name, input: b.input }));
      if (calls.length && msg.stop_reason !== 'tool_use') throw new Error(`stopped early (${msg.stop_reason}); nothing from that step ran`);
      if (!calls.length && !['end_turn', 'stop_sequence'].includes(msg.stop_reason)) throw new Error(`stopped: ${msg.stop_reason}`);
      const u = msg.usage && { full: msg.usage.input_tokens, wrote: msg.usage.cache_creation_input_tokens || 0, read: msg.usage.cache_read_input_tokens || 0 };
      return { text: msg.content.filter((b) => b.type === 'text').map((b) => b.text).join(''), calls, usage: u };
    },
  };
}

export function cliEngine({ bin = process.env.EODB_CODE_CLAUDE || 'claude' } = {}) {
  return {
    name: 'cli',
    step({ system, prompt, blocks = [prompt], tools, signal, onText = () => {} }) {
      const schema = { type: 'object', properties: { say: { type: 'string' }, calls: { type: 'array', items: { type: 'object', properties: { tool: { type: 'string', enum: tools.map((t) => t.name) }, input: { type: 'object' } }, required: ['tool', 'input'] } } }, required: ['say', 'calls'] };
      const catalogue = tools.map((t) => `- ${t.name} ${JSON.stringify(t.input_schema.properties)} required ${JSON.stringify(t.input_schema.required)}: ${t.description}`).join('\n');
      const args = ['-p', '--model', MODEL, '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(schema),
        '--system-prompt', `${system}\n\nWork happens through "calls": each names one of these tools with its input, and its result reaches you next time. A finished piece of work has no calls, and "say" carries your words.\n${catalogue}`];
      return new Promise((resolve, reject) => {
        const child = spawn(bin, args, { cwd: os.tmpdir(), env: childEnv(), signal });
        let out = '', err = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        child.on('error', reject);
        child.on('close', (code) => {
          try {
            const j = out.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.type === 'result') || {}, a = j.structured_output;
            if (j.is_error || !a) throw new Error(String(j.result || j.subtype || 'no answer'));
            if (a.say) onText(a.say);
            const u = j.usage && { full: j.usage.input_tokens, wrote: j.usage.cache_creation_input_tokens || 0, read: j.usage.cache_read_input_tokens || 0 };
            resolve({ text: a.say || '', calls: (a.calls || []).map((c) => ({ name: c.tool, input: c.input })), usage: u });
          } catch (e) { reject(new Error(`claude: ${e.message || e}${code ? ` ${err.trim().slice(-300)}` : ''}`)); }
        });
        child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content: blocks.map((text) => ({ type: 'text', text })) } }) + '\n');
      });
    },
  };
}
