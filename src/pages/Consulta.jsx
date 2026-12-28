import { useState } from 'react';
import { Globe2, Send, ShieldCheck } from 'lucide-react';
import { postConsulta } from '../lib/api.js';
import { EmptyState, ErrorState } from '../components/ui.jsx';

const RUTA_STYLE = {
  NUBE: 'bg-blue-50 text-blue-700 ring-blue-200',
  CLOUD: 'bg-blue-50 text-blue-700 ring-blue-200',
  LOCAL: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  BLOQUEADO: 'bg-red-50 text-red-700 ring-red-200',
};
const CLASS_STYLE = {
  VERDE: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  AMARILLO: 'bg-amber-50 text-amber-700 ring-amber-200',
  ROJO: 'bg-red-50 text-red-700 ring-red-200',
};

const Tag = ({ text, style }) =>
  text ? (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${style}`}
    >
      {text}
    </span>
  ) : null;

export default function Consulta() {
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);

  const send = async () => {
    const q = prompt.trim();
    if (!q || sending) return;
    setSending(true);
    setError(null);
    try {
      const r = await postConsulta(q);
      setHistory((h) => [{ q, ...r }, ...h]);
      setPrompt('');
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-6 py-10">
      <header className="mb-8">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900">
          <Globe2 className="h-6 w-6 text-emerald-600" />
          External query
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Questions that may leave the perimeter go through
          bridge-guard&apos;s semáforo pipeline — classified, obfuscated
          and audited before any cloud call.
        </p>
      </header>

      <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200 shadow-sm">
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          maxLength={4000}
          placeholder="Ask a non-confidential question (e.g. market context, category benchmarks)…"
          className="w-full resize-y rounded-lg border border-slate-300 p-3 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send();
          }}
        />
        <div className="mt-3 flex items-center justify-between">
          <p className="flex items-center gap-1 text-xs text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            Routed via bridge-guard — sensitive content is blocked or
            answered locally.
          </p>
          <button
            onClick={send}
            disabled={!prompt.trim() || sending}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            {sending ? 'Sending…' : 'Send'}
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-4">
          <ErrorState title="Gateway error" message={error} />
        </div>
      )}

      <div className="mt-6 space-y-4">
        {history.map((h, i) => (
          <div
            key={i}
            className="rounded-2xl bg-white p-5 ring-1 ring-slate-200 shadow-sm"
          >
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
              {h.q}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Tag
                text={h.ruta}
                style={
                  RUTA_STYLE[h.ruta] ??
                  'bg-slate-50 text-slate-600 ring-slate-200'
                }
              />
              <Tag
                text={h.classification}
                style={
                  CLASS_STYLE[h.classification] ??
                  'bg-slate-50 text-slate-600 ring-slate-200'
                }
              />
              {h.offline && (
                <Tag
                  text="offline"
                  style="bg-slate-100 text-slate-500 ring-slate-200"
                />
              )}
              {h.motivo && (
                <span className="text-xs text-slate-400">{h.motivo}</span>
              )}
            </div>
            <p className="mt-3 whitespace-pre-wrap text-sm text-slate-800">
              {h.response}
            </p>
          </div>
        ))}
        {!history.length && !error && (
          <EmptyState
            title="No queries yet"
            message="Answers appear here with their semáforo route and classification."
          />
        )}
      </div>
    </div>
  );
}
