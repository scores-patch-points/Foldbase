// agent-gary.mjs — Gary's door for the agent path: what a model is handed on one step of an agent's work, read before it is sent.
// A port of the Fold's Gary for code (the-fold fold-chat-gary.js): file paths, line addresses and code are what the work is made of, so they are not
// struck; a credential is. A prompt is refused before anything is sent when the words this program wrote ask for JSON in prose or when nothing is in
// view. Prohibitions, lines carried twice, a last turn that is not the person's, and a prompt over the loaded window are recorded as findings. Gary
// changes only the input, never a word the model answers.
export const SEVERITY = Object.freeze({ STRIKE: 'strike', REFUSE: 'refuse', FLAG: 'flag' });
export const RULES = Object.freeze([
  { id: 'no-credential', severity: SEVERITY.STRIKE, says: 'a credential is replaced before anything is sent' },
  { id: 'no-json-ask', severity: SEVERITY.REFUSE, says: 'a schema goes in the format, never a JSON ask in prose' },
  { id: 'no-oracle-mode', severity: SEVERITY.REFUSE, says: 'nothing in view: the model is not asked' },
  { id: 'information-not-prohibition', severity: SEVERITY.FLAG, says: 'a prohibition aimed at the model, in words this program wrote' },
  { id: 'nothing-twice', severity: SEVERITY.FLAG, says: 'a line the prompt already carries is waste' },
  { id: 'question-last', severity: SEVERITY.FLAG, says: "the person's own message is the last turn" },
  { id: 'fits-the-window', severity: SEVERITY.FLAG, says: 'prompt plus declared output fits the loaded window' },
]);
const CREDENTIALS = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/],   // regex-ok: a credential, not language
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],   // regex-ok: a credential shape
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],   // regex-ok: a credential shape
  ['API key', /\bsk-[A-Za-z0-9_-]{20,}\b/],   // regex-ok: a credential shape
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],   // regex-ok: a credential shape
  ['Google API key', /\bAIza[0-9A-Za-z_-]{30,}\b/],   // regex-ok: a credential shape
  ['bearer credential', /\bBearer\s+[A-Za-z0-9._~+\/-]{20,}=*/],   // regex-ok: a credential shape
];
const JSON_ASK = /\b(reply|respond|answer|return|output|format your (?:answer|reply))\b[^.]{0,40}\b(?:with|in|as)\b[^.]{0,20}\bjson\b|\bjson\s+(?:object|only|format)\b/i;   // regex-ok: English wording of an ask, never code
const PROHIBITION = /\b(?:do not|don't|never|avoid|refrain from|must not|should not)\s+([a-z][^.,;:]{0,60})/gi;   // regex-ok: English wording, read only over words this program wrote
const clip = (s, n = 90) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const textOf = (m) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => (typeof p === 'string' ? p : p && typeof p.text === 'string' ? p.text : '')).join('\n') : '');

export function makeAgentDoor() {
  let log = [], seq = 0;
  /** hand(messages, { model, maxTokens, material, window, own, kind }) -> { messages, findings, gaps, refused, struck }.
   *  own: the instructions this program wrote (checked for a JSON ask and for prohibitions); undefined checks the whole system text.
   *  material: the count in view (undefined: not measured); window: tokens the model is loaded at (null: not known). */
  function hand(messages, { model = null, maxTokens = 0, material = undefined, window = null, own = undefined, kind = 'agent' } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    let struck = 0;
    const clean = list.map((m) => {
      if (!m || typeof m.content !== 'string') return m;
      let content = m.content;
      for (const [, re] of CREDENTIALS) content = content.replace(re, () => { struck++; return '[credential]'; });
      return content === m.content ? m : { ...m, content };
    });
    const findings = [], gaps = [], add = (rule, detail) => findings.push({ rule, severity: RULES.find((r) => r.id === rule).severity, detail });
    if (struck) add('no-credential', `${struck} credential(s) replaced before sending`);
    const system = (own !== undefined ? own : clean.filter((m) => m?.role === 'system' || m?.role === 'developer').map(textOf).join('\n')) || '';
    if (JSON_ASK.test(system)) add('no-json-ask', `the words this program wrote ask for JSON: "${clip(system.match(JSON_ASK)?.[0])}"`);
    const prohibitions = [...system.matchAll(PROHIBITION)].map((m) => clip(m[0], 60));
    if (prohibitions.length) add('information-not-prohibition', `${prohibitions.length} prohibition(s) aimed at the model`, { clauses: [...new Set(prohibitions)].slice(0, 5) });
    if (material === 0) add('no-oracle-mode', 'nothing in view — no message, file or task — so the model is not asked');
    else if (material === undefined) gaps.push({ type: 'no_material_view', detail: 'no material count handed over — oracle mode not checked' });
    const seen = new Map(); let twice = 0;
    for (const [i, m] of clean.entries()) for (const line of new Set(textOf(m).split('\n').map((x) => x.trim()).filter((x) => x.length >= 24))) { if (seen.has(line) && seen.get(line) !== i) twice++; else seen.set(line, i); }
    if (twice) add('nothing-twice', `${twice} line(s) carried twice`);
    const last = clean.at(-1);
    if (last && last.role !== 'user') add('question-last', `the last turn is ${last.role}, not the person's own message`);
    if (window == null) gaps.push({ type: 'no_window', detail: 'no loaded window — fit not checked' });
    else {
      const chars = clean.reduce((n, m) => n + textOf(m).length, 0), tokens = Math.ceil(chars / 2.99), out = Number(maxTokens) || 0;
      if (tokens + out > window) add('fits-the-window', `${tokens} tokens + ${out} declared output over a ${window} window`, { tokens, out, window });
    }
    const refused = findings.filter((f) => f.severity === SEVERITY.REFUSE);
    const out = { messages: clean, findings, gaps, refused, struck, kind, model };
    log.push({ n: ++seq, at: new Date().toISOString(), kind, model, struck, findings: findings.map((f) => ({ rule: f.rule, severity: f.severity })), gaps: gaps.map((g) => g.type), refused: refused.map((f) => f.rule) });
    if (log.length > 50) log.shift();
    return out;
  }
  return { hand, decisions: () => log.slice(), drain: () => { const out = log; log = []; return out; }, RULES, SEVERITY };
}
export const agentDoor = makeAgentDoor();
