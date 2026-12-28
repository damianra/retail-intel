import { useEffect, useState } from 'react';
import {
  Bot,
  ChevronDown,
  ChevronRight,
  FileText,
  MessageSquare,
  Sparkles,
  Target,
  ThumbsDown,
  ThumbsUp,
  TrendingUp,
} from 'lucide-react';
import { getRecomendaciones, postFeedback } from '../lib/api.js';
import { EmptyState, ErrorState } from './ui.jsx';

const SEV_STYLE = {
  critico: 'bg-red-100 text-red-800 ring-red-200',
  rojo: 'bg-red-50 text-red-700 ring-red-100',
  amarillo: 'bg-amber-50 text-amber-700 ring-amber-100',
  verde: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
};
const SEV_LABEL = {
  critico: 'critical',
  rojo: 'red',
  amarillo: 'yellow',
  verde: 'green',
};
const SEVERS = ['critico', 'rojo', 'amarillo', 'verde'];

const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);

function FeedbackBox({ rec }) {
  const [voto, setVoto] = useState(rec.mi_voto ?? null);
  const [utiles, setUtiles] = useState(rec.votos_utiles ?? 0);
  const [noUtiles, setNoUtiles] = useState(rec.votos_no_utiles ?? 0);
  const [showComment, setShowComment] = useState(false);
  const [comentario, setComentario] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const vote = async (util, comment = null) => {
    setSaving(true);
    setError(null);
    try {
      const r = await postFeedback(rec.id, { util, comentario: comment });
      setVoto(r.mi_voto);
      setUtiles(r.votos_utiles);
      setNoUtiles(r.votos_no_utiles);
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setSaving(false);
    }
    return true;
  };

  const ACTIVE = {
    up: 'bg-emerald-50 text-emerald-700 ring-emerald-300',
    down: 'bg-red-50 text-red-700 ring-red-300',
  };
  const btn = (util, Icon, label, count) => (
    <button
      onClick={() => vote(util)}
      disabled={saving}
      title={label}
      aria-pressed={voto === util}
      className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition ${
        voto === util
          ? ACTIVE[util ? 'up' : 'down']
          : 'text-slate-400 ring-slate-200 hover:text-slate-600 hover:ring-slate-300'
      } disabled:opacity-50`}
    >
      <Icon className="h-3.5 w-3.5" />
      {count > 0 && count}
    </button>
  );

  return (
    <div className="mt-4 border-t border-slate-100 pt-3">
      <div className="flex items-center gap-2">
        {btn(true, ThumbsUp, 'Useful', utiles)}
        {btn(false, ThumbsDown, 'Not useful', noUtiles)}
        {voto != null && !showComment && (
          <button
            onClick={() => setShowComment(true)}
            className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            add a comment
          </button>
        )}
        {error && <span className="text-xs text-red-600">{error}</span>}
      </div>
      {showComment && (
        <form
          className="mt-2 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!comentario.trim()) return;
            const ok = await vote(voto, comentario.trim());
            if (ok) {
              setComentario('');
              setShowComment(false);
            }
          }}
        >
          <input
            value={comentario}
            onChange={(e) => setComentario(e.target.value)}
            placeholder="Why? (optional context for the agent)"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!comentario.trim() || saving}
            className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200 disabled:opacity-50"
          >
            Save
          </button>
        </form>
      )}
    </div>
  );
}

function RecCard({ rec }) {
  const [open, setOpen] = useState(false);
  const paras = (rec.narrativa_md ?? '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <article className="rounded-2xl bg-white p-5 ring-1 ring-slate-200 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${SEV_STYLE[rec.severidad] ?? 'bg-slate-50 text-slate-600 ring-slate-200'}`}
            >
              {SEV_LABEL[rec.severidad] ?? rec.severidad}
            </span>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
              {rec.tipo}
            </span>
            {rec.confianza != null && (
              <span className="text-xs text-slate-400">
                confidence {pct(rec.confianza)}
              </span>
            )}
          </div>
          <h3 className="mt-2 font-semibold text-slate-900">{rec.titulo}</h3>
        </div>
      </div>

      <div className="mt-3 space-y-2 text-sm leading-relaxed text-slate-600">
        {paras.length ? (
          paras.map((p, i) => <p key={i}>{p}</p>)
        ) : (
          <p className="text-slate-400">No narrative.</p>
        )}
      </div>

      {(rec.accion || rec.impacto_estimado != null) && (
        <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {rec.accion && (
            <div className="flex gap-2 rounded-lg bg-slate-50 p-3">
              <Target className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
                  Action
                </dt>
                <dd className="text-sm text-slate-700">{rec.accion}</dd>
              </div>
            </div>
          )}
          {rec.impacto_estimado != null && (
            <div className="flex gap-2 rounded-lg bg-slate-50 p-3">
              <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
                  Estimated impact
                </dt>
                <dd className="text-sm text-slate-700">
                  {typeof rec.impacto_estimado === 'object'
                    ? JSON.stringify(rec.impacto_estimado)
                    : String(rec.impacto_estimado)}
                </dd>
              </div>
            </div>
          )}
        </dl>
      )}

      {rec.evidencia && (
        <div className="mt-4">
          <button
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700"
          >
            {open ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <FileText className="h-3.5 w-3.5" />
            Evidence
          </button>
          {open && (
            <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              {JSON.stringify(rec.evidencia, null, 2)}
            </pre>
          )}
        </div>
      )}

      <FeedbackBox rec={rec} />
    </article>
  );
}

export default function RecsPanel({ tipo } = {}) {
  const [sev, setSev] = useState(null);
  const [state, setState] = useState({ data: null, error: null });

  useEffect(() => {
    let alive = true;
    setState({ data: null, error: null });
    getRecomendaciones({ tipo, severidad: sev ?? undefined, limit: 50 })
      .then((data) => alive && setState({ data, error: null }))
      .catch((e) => alive && setState({ data: null, error: e.message }));
    return () => {
      alive = false;
    };
  }, [sev, tipo]);

  return (
    <section className="rounded-2xl bg-white p-6 ring-1 ring-slate-200 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <Sparkles className="h-4 w-4 text-emerald-600" />
          Agent recommendations
        </h2>
        <div className="flex items-center gap-3">
          {state.data?.llm === false && (
            <span
              title="This run degraded to deterministic templates (Ollama unavailable)"
              className="flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-amber-200"
            >
              <Bot className="h-3.5 w-3.5" />
              Generated without LLM
            </span>
          )}
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-xs">
            <button
              onClick={() => setSev(null)}
              className={`rounded-md px-2 py-1 font-medium ${sev === null ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              all
            </button>
            {SEVERS.map((s) => (
              <button
                key={s}
                onClick={() => setSev(s)}
                className={`rounded-md px-2 py-1 font-medium ${sev === s ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                {SEV_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4">
        {state.error ? (
          <ErrorState message={state.error} />
        ) : !state.data ? (
          <div className="space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className="skeleton h-32 rounded-xl" aria-hidden="true" />
            ))}
          </div>
        ) : !state.data.items.length ? (
          <EmptyState
            title="No recommendations"
            message={
              state.data.corrida_id == null
                ? 'No analyst run has finished yet — run `npm run agent`.'
                : 'No recommendations match this filter.'
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {state.data.items.map((r) => (
              <RecCard key={r.id} rec={r} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
