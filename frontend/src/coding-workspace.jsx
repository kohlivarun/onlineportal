import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { basicSetup } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { oneDark } from '@codemirror/theme-one-dark';
import { BookOpen, CodeXml, Download, Play, RotateCcw, Send, Terminal } from 'lucide-react';
import Markdown from 'react-markdown';
import './coding-workspace.css';

const languages = {
  cpp: { label: 'C++', extension: cpp, starter: '#include <iostream>\n\nint main() {\n    return 0;\n}\n' },
  py: { label: 'Python', extension: python, starter: 'def main():\n    pass\n\nif __name__ == "__main__":\n    main()\n' },
  java: { label: 'Java', extension: java, starter: 'class Main {\n    public static void main(String[] args) {\n    }\n}\n' },
  js: { label: 'JavaScript', extension: javascript, starter: 'var input = readInput().trim();\n// Write your solution and print the result with console.log().\n' },
};

function readDraft(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function saveDraft(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

function CodeEditor({ language, draftKey, languagePicker, sampleInput, sampleOutput, hasProblem }) {
  const host = useRef(null);
  const editor = useRef(null);
  const running = useRef(null);
  const [saved, setSaved] = useState('');
  const [input, setInput] = useState(sampleInput ?? '');
  const [result, setResult] = useState(null);
  const [consoleView, setConsoleView] = useState('input');
  const settings = languages[language];
  const canRun = language === 'js';

  useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: readDraft(draftKey) ?? settings.starter,
        extensions: [basicSetup, oneDark, settings.extension(), EditorState.tabSize.of(4),
          EditorView.contentAttributes.of({ 'aria-label': 'Solution code', spellcheck: 'false' }),
          EditorView.updateListener.of(update => {
            if (!update.docChanged) return;
            const stored = saveDraft(draftKey, update.state.doc.toString());
            setSaved(stored ? 'Draft saved in this browser' : 'Draft could not be saved in this browser');
          }),
        ],
      }),
    });
    editor.current = view;
    return () => { view.destroy(); editor.current = null; };
  }, [draftKey, settings]);

  useEffect(() => () => {
    running.current?.dispose();
    running.current = null;
  }, []);

  function reset() {
    const view = editor.current;
    if (!view || !window.confirm('Reset the draft for ' + settings.label + '?')) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: settings.starter } });
    view.focus();
  }

  function download() {
    if (!editor.current) return;
    const url = URL.createObjectURL(new Blob([editor.current.state.doc.toString()], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = language === 'java' ? 'Main.java' : 'solution.' + language;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function run() {
    if (running.current || !editor.current || !canRun) return;
    const source = editor.current.state.doc.toString();
    setConsoleView('output');
    if (!source.trim() || source.length > 50_000) {
      setResult({ error: 'Enter between 1 and 50,000 characters of code.' });
      return;
    }
    setResult({ pending: true });
    try {
      const worker = new Worker(new URL('./coding-runner.js', import.meta.url), { type: 'module' });
      const finish = value => {
        running.current?.dispose();
        running.current = null;
        setResult(value);
      };
      const timer = window.setTimeout(() => finish({ error: 'Execution timed out.' }), 3000);
      running.current = { dispose: () => { window.clearTimeout(timer); worker.terminate(); } };
      worker.onmessage = ({ data }) => {
        const sampleMatch = !data.error && sampleOutput !== undefined && input === sampleInput
          ? data.output.trimEnd() === sampleOutput.trimEnd()
          : null;
        finish({ ...data, sampleMatch });
      };
      worker.onerror = () => finish({ error: 'The browser runner could not start.' });
      worker.postMessage({ source, input });
    } catch {
      running.current?.dispose();
      running.current = null;
      setResult({ error: 'The browser runner could not start.' });
    }
  }

  return <>
    <header className="coding-panel-title" id="coding-editor">
      <h2><CodeXml size={17} aria-hidden="true" /> Editor</h2>
      <div className="coding-editor-controls">
        {languagePicker}
        <button type="button" className="coding-icon-button" title="Reset draft" aria-label="Reset draft" onClick={reset}><RotateCcw size={16} aria-hidden="true" /></button>
        <button type="button" className="coding-icon-button" title="Download code" aria-label="Download code" onClick={download}><Download size={16} aria-hidden="true" /></button>
      </div>
    </header>
    <div className="coding-editor-host" ref={host} />
    <section className="coding-console" aria-label="Test console">
      <header className="coding-console-header">
        <h3><Terminal size={16} aria-hidden="true" /> Test console</h3>
        <div className="coding-console-views" role="group" aria-label="Console view">
          <button type="button" aria-pressed={consoleView === 'input'} onClick={() => setConsoleView('input')}>Custom input</button>
          <button type="button" aria-pressed={consoleView === 'output'} onClick={() => setConsoleView('output')}>Output</button>
        </div>
      </header>
      <div className="coding-console-body">
        {consoleView === 'input'
          ? <><textarea aria-label="Custom input" placeholder="Enter input for your program" value={input} maxLength={12000}
            onChange={event => setInput(event.target.value)} />
          {sampleInput && <button type="button" className="coding-text-button" onClick={() => setInput(sampleInput)}>Use sample input</button>}</>
          : <div aria-live="polite" className="coding-result">
            {result?.pending && <p>Running…</p>}
            {result?.error && <p className="coding-run-error">{result.error}</p>}
            {result?.sampleMatch != null && <p className={result.sampleMatch ? 'coding-sample-match' : 'coding-run-error'}>
              {result.sampleMatch ? 'Matches sample output' : 'Output differs from the sample'}
            </p>}
            {result?.output && <pre aria-label="Program output">{result.output}</pre>}
            {result && !result.error && !result.output && !result.pending && <p>Finished with no output.</p>}
            {!result && <p>Run your code to see its output here.</p>}
          </div>}
      </div>
    </section>
    <footer className="coding-ide-footer">
      <div className="coding-action-status">
        <small id="coding-run-status">{canRun ? 'JavaScript (ES5) runs in this browser. Read input with readInput().' : 'Select JavaScript for a browser run.'}</small>
        <small id="coding-submit-status">{hasProblem ? 'Graded submissions require a connected judge.' : 'Graded submissions require a problem statement and a connected judge.'}</small>
        <span className="coding-draft-status" role="status">{saved || 'Drafts are saved in this browser'}</span>
      </div>
      <div className="coding-actions">
        <button type="button" className="coding-run-button" onClick={run} disabled={!canRun || result?.pending} aria-describedby="coding-run-status"><Play size={15} aria-hidden="true" /> Run code</button>
        <button type="button" className="coding-submit-button" aria-describedby="coding-submit-status" disabled><Send size={15} aria-hidden="true" /> Submit code</button>
      </div>
    </footer>
  </>;
}

const minSplit = 28;
const maxSplit = 60;
const defaultSplit = 42;

export default function CodingWorkspace({ title, description, draftScope }) {
  const languageKey = draftScope + ':language';
  const [language, setLanguage] = useState(() => {
    const stored = readDraft(languageKey);
    return Object.hasOwn(languages, stored) ? stored : 'js';
  });
  const [split, setSplit] = useState(defaultSplit);
  const workspace = useRef(null);
  const hasProblem = Boolean(description?.trim());
  const samples = new Map(Array.from((description ?? '').matchAll(
    /^#{1,6} Sample (input|output)[ \t]*\r?\n(?:[ \t]*\r?\n)*(`{3,})[^\n]*\n([\s\S]*?)\r?\n\2[ \t]*$/gim,
  ), ([, kind, , value]) => [kind.toLowerCase(), value]));

  function resize(value) {
    setSplit(Math.min(maxSplit, Math.max(minSplit, value)));
  }

  return <div ref={workspace} className="coding-workspace" style={{ '--problem-width': split + '%' }}>
    <section className="coding-problem" aria-labelledby="coding-problem-label">
      <header className="coding-panel-title">
        <h2 id="coding-problem-label"><BookOpen size={17} aria-hidden="true" /> Problem</h2>
        <a className="coding-jump-link" href="#coding-editor">Jump to editor</a>
      </header>
      <div className="coding-statement lesson-markdown" role="region" aria-label="Problem details" tabIndex={0}>
        <h2>{title}</h2>
        {hasProblem ? <Markdown>{description}</Markdown> : <div className="coding-problem-empty">
          <strong>Problem statement unavailable</strong>
          <p>You can still practice in the editor. Ask your instructor for the exercise details.</p>
        </div>}
      </div>
    </section>
    <div className="coding-split" role="separator" aria-label="Resize problem panel" aria-orientation="vertical"
      aria-valuenow={Math.round(split)} aria-valuemin={minSplit} aria-valuemax={maxSplit} tabIndex={0}
      onDoubleClick={() => resize(defaultSplit)}
      onKeyDown={event => {
        const width = { ArrowLeft: split - 3, ArrowRight: split + 3, Home: minSplit, End: maxSplit }[event.key];
        if (width === undefined) return;
        event.preventDefault();
        resize(width);
      }}
      onPointerDown={event => { if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const { left, width } = workspace.current.getBoundingClientRect();
        resize(100 * (event.clientX - left) / width);
      }} />
    <section className="coding-ide" aria-label="Code editor">
      <CodeEditor key={language} language={language} draftKey={draftScope + ':' + language} sampleInput={samples.get('input')}
        sampleOutput={samples.get('output')} hasProblem={hasProblem} languagePicker={<label><span className="coding-language-label">Language</span>
          <select value={language} onChange={event => {
            const selected = event.target.value;
            setLanguage(selected);
            saveDraft(languageKey, selected);
          }}>
            {Object.entries(languages).map(([key, { label }]) => <option value={key} key={key}>{label}</option>)}
          </select></label>} />
    </section>
  </div>;
}
