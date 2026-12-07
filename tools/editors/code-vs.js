// code-vs.js: the VS Code editor (Monaco, MIT) for text and source files: line numbers, minimap, folding, find and replace, many cursors, the command palette
// (F1), format document, and completions for HTML, CSS and JSON. Built into app/vendor/editors; loaded the first time a file is edited.
import * as monaco from 'monaco-editor';

self.MonacoEnvironment = { getWorker: (_id, label) => new globalThis.Worker(new URL(
  './vs-' + (label === 'json' ? 'json' : label === 'css' || label === 'scss' || label === 'less' ? 'css' : label === 'html' || label === 'handlebars' || label === 'razor' ? 'html' : label === 'typescript' || label === 'javascript' ? 'ts' : 'editor') + '.worker.js', import.meta.url), { type: 'module' }) };

const languageFor = (name) => {
  const n = String(name).toLowerCase(), dot = n.lastIndexOf('.'), ext = dot >= 0 ? n.slice(dot) : '';
  const l = monaco.languages.getLanguages().find((x) => (x.filenames || []).some((f) => f.toLowerCase() === n) || (x.extensions || []).some((e) => e.toLowerCase() === ext));
  return l ? l.id : 'plaintext';
};

/** host -> { save(): Promise<Uint8Array>, text(), destroy(), format() }. onSave is called on Cmd/Ctrl+S. */
export function code(host, { text, name, dark, onChange, onSave }) {
  host.style.display = 'flex'; host.style.flexDirection = 'column';
  const box = document.createElement('div'); box.style.cssText = 'flex:1;min-height:0'; const bar = document.createElement('div'); bar.className = 'vsbar'; host.append(box, bar);
  const crlf = String(text).includes('\r\n'), language = languageFor(name);
  const model = monaco.editor.createModel(String(text), language);
  model.setEOL(crlf ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
  const ed = monaco.editor.create(box, { model, theme: dark ? 'vs-dark' : 'vs', automaticLayout: true, minimap: { enabled: true }, wordWrap: 'on', fontSize: 13, tabSize: 2, detectIndentation: true,
    scrollBeyondLastLine: false, renderWhitespace: 'selection', bracketPairColorization: { enabled: true }, formatOnPaste: true, fixedOverflowWidgets: true });
  const status = () => { const p = ed.getPosition() || { lineNumber: 1, column: 1 }, o = model.getOptions(); bar.textContent = 'Ln ' + p.lineNumber + ', Col ' + p.column + '  ·  ' + (o.insertSpaces ? 'Spaces: ' + o.tabSize : 'Tab') + '  ·  ' + (crlf ? 'CRLF' : 'LF') + '  ·  ' + language; };
  ed.onDidChangeCursorPosition(status); status();
  model.onDidChangeContent(() => onChange && onChange());
  if (onSave) ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => onSave());
  return {
    async save() { return new TextEncoder().encode(model.getValue()); },
    text: () => model.getValue(),
    format: () => ed.getAction('editor.action.formatDocument')?.run(),
    destroy() { ed.dispose(); model.dispose(); },
  };
}
