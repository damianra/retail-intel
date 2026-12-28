import { useCallback, useEffect, useState } from 'react';
import {
  BookMarked,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  Scale,
  XCircle,
} from 'lucide-react';
import {
  getReglas,
  postRegla,
  postReglaTransicion,
} from '../lib/api.js';
import { EmptyState, ErrorState, Section } from '../components/ui.jsx';

// SPEC-09/11 HITL: proposal approval is gated to ADMIN|APROBADOR on
// the API; the UI mirrors the gate so other roles never see dead
// buttons. `APROBADOR` is the dedicated rules-approver role — a
// separate APROBADOR_REGLAS would require a CHECK-constraint change
// in mercado-raiz's usuarios table (cross-repo), which SPEC-11 left
// optional.
const APROBAN = new Set(['ADMIN', 'APROBADOR']);

const ESTADOS = ['propuesta', 'aprobada', 'rechazada', 'deprecada'];
const ESTADO_STYLE = {
  propuesta: 'bg-amber-50 text-amber-700',
  aprobada: 'bg-emerald-50 text-emerald-700',
  rechazada: 'bg-red-50 text-red-700',
  deprecada: 'bg-slate-100 text-slate-500',
  activa: 'bg-emerald-100 text-emerald-800',
};

function Evidencia({ evidencia }) {
  const [open, setOpen] = useState(false);
  if (!evidencia || !Object.keys(evidencia).length) return null;
  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        className="mt-2 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
        evidencia
      </button>
      {open && (
        <pre className="mt-1 max-w-xl overflow-auto rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">
          {JSON.stringify(evidencia, null, 2)}
        </pre>
      )}
    </div>
  );
}

function ReglaRow({ r, puedeAprobar, onTransicion, busy }) {
  return (
    <li className="rounded-xl ring-1 ring-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-xs text-slate-500">{r.slug}</span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              v{r.version}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${ESTADO_STYLE[r.estado] ?? 'bg-slate-100 text-slate-600'}`}
            >
              {r.estado}
            </span>
            {r.origen === 'sugerida' && (
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                agent-suggested
              </span>
            )}
          </div>
          <p className="mt-2 text-sm text-slate-800">{r.descripcion}</p>
          {r.formula && (
            <code className="mt-1 block text-xs text-slate-500">{r.formula}</code>
          )}
          <Evidencia evidencia={r.evidencia} />
          <p className="mt-2 text-xs text-slate-400">
            proposed {new Date(r.created_at).toLocaleDateString()}
            {r.aprobada_por != null && ` · resolved by user #${r.aprobada_por}`}
          </p>
        </div>
        {puedeAprobar && r.estado === 'propuesta' && (
          <div className="flex shrink-0 gap-2">
            <button
              onClick={() => onTransicion(r.id, 'aprobar')}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> approve
            </button>
            <button
              onClick={() => onTransicion(r.id, 'rechazar')}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-lg ring-1 ring-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              <XCircle className="h-3.5 w-3.5" /> reject
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

function PropuestaForm({ onCreated }) {
  const [open, setOpen] = useState(false);
  const [slug, setSlug] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [formula, setFormula] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const valid =
    /^[a-z0-9][a-z0-9-]{2,60}$/.test(slug) &&
    descripcion.trim().length >= 10 &&
    descripcion.length <= 2000 &&
    formula.length <= 4000;

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg ring-1 ring-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        <FilePlus2 className="h-4 w-4" /> propose rule
      </button>
    );
  }
  return (
    <form
      className="rounded-xl ring-1 ring-slate-200 bg-white p-4 space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await postRegla({
            slug,
            descripcion: descripcion.trim(),
            formula: formula.trim() || undefined,
          });
          setSlug('');
          setDescripcion('');
          setFormula('');
          setOpen(false);
          onCreated();
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        value={slug}
        onChange={(e) => setSlug(e.target.value)}
        placeholder="slug-kebab-case"
        className="w-full rounded-lg ring-1 ring-slate-300 px-3 py-2 text-sm"
      />
      <textarea
        value={descripcion}
        onChange={(e) => setDescripcion(e.target.value)}
        placeholder="Rule description (min 10 chars) — what to change and why"
        rows={3}
        maxLength={2000}
        className="w-full rounded-lg ring-1 ring-slate-300 px-3 py-2 text-sm"
      />
      <input
        value={formula}
        onChange={(e) => setFormula(e.target.value)}
        placeholder="formula (optional, e.g. buffer = lead + 3d)"
        maxLength={4000}
        className="w-full rounded-lg ring-1 ring-slate-300 px-3 py-2 text-sm font-mono"
      />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!valid || busy}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          Submit proposal
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-lg px-4 py-2 text-sm text-slate-600 hover:bg-slate-100"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function Reglas({ usuario }) {
  const [estado, setEstado] = useState('propuesta');
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const puedeAprobar = APROBAN.has(usuario?.rol);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await getReglas(estado);
      setItems(r.items);
    } catch (e) {
      setError(e.message);
      setItems([]);
    }
  }, [estado]);

  useEffect(() => {
    setItems(null);
    load();
  }, [load]);

  const transicion = async (id, op) => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await postReglaTransicion(id, op);
      setNotice(
        op === 'rechazar'
          ? 'Rejected'
          : r.indexed
            ? 'Approved — doc materialized and re-indexed'
            : `Approved — reindex pending${r.reindexError ? ` (${r.reindexError})` : ''}; npm run rag:reindex retries`,
      );
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section>
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Scale className="h-6 w-6 text-emerald-600" /> Business rules
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Versioned rules — approving one materializes a{' '}
            <code>knowledge_docs</code> doc and re-indexes it into the
            analyst's context.
          </p>
        </div>
        <PropuestaForm onCreated={load} />
      </div>

      <div className="mt-6 flex gap-2 flex-wrap">
        {ESTADOS.map((e) => (
          <button
            key={e}
            onClick={() => setEstado(e)}
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              estado === e
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {e}
          </button>
        ))}
      </div>

      {notice && (
        <p className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      )}
      {error && (
        <div className="mt-4">
          <ErrorState title="Could not load rules" message={error} />
        </div>
      )}

      <ul className="mt-6 space-y-3">
        {items == null ? (
          <li className="skeleton h-24 rounded-2xl" aria-hidden="true" />
        ) : items.length === 0 ? (
          <EmptyState
            icon={BookMarked}
            title={`No ${estado} rules`}
            message="New proposals appear here for HITL review."
          />
        ) : (
          items.map((r) => (
            <ReglaRow
              key={r.id}
              r={r}
              puedeAprobar={puedeAprobar}
              onTransicion={transicion}
              busy={busy}
            />
          ))
        )}
      </ul>
      {items?.length > 0 && !puedeAprobar && (
        <p className="mt-4 text-xs text-slate-400">
          Approving or rejecting requires the APROBADOR or ADMIN role.
        </p>
      )}
    </Section>
  );
}
