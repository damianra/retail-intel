import { useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { getAlertas } from '../lib/api.js';
import { EmptyState, ErrorState } from '../components/ui.jsx';

const SEV_STYLE = {
  ALTA: 'bg-red-50 text-red-700 ring-red-200',
  MEDIA: 'bg-amber-50 text-amber-700 ring-amber-200',
  BAJA: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};

export default function Alertas() {
  const [state, setState] = useState({ data: null, error: null });
  const [filtros, setFiltros] = useState({ tipo: null, severidad: null });

  useEffect(() => {
    let alive = true;
    setState({ data: null, error: null });
    getAlertas({ ...filtros, limit: 200 })
      .then((data) => alive && setState({ data, error: null }))
      .catch((e) => alive && setState({ data: null, error: e.message }));
    return () => {
      alive = false;
    };
  }, [filtros]);

  const toggle = (key, val) =>
    setFiltros((f) => ({ ...f, [key]: f[key] === val ? null : val }));

  const chip = (key, val, label, count) => (
    <button
      key={val}
      onClick={() => toggle(key, val)}
      className={`rounded-full px-3 py-1 text-xs font-medium ring-1 transition ${
        filtros[key] === val
          ? 'bg-slate-900 text-white ring-slate-900'
          : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'
      }`}
    >
      {label}
      {count != null && <span className="ml-1 text-slate-400">{count}</span>}
    </button>
  );

  const tipos = state.data?.tipos ?? [];

  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <header className="mb-8">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900">
          <Bell className="h-6 w-6 text-emerald-600" />
          Alerts feed
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Operating alerts raised by mercado-raiz (stockouts, pricing,
          dead stock, expiries).
        </p>
      </header>

      {tipos.length > 0 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {[...new Set(tipos.map((t) => t.tipo))].map((t) =>
            chip(
              'tipo',
              t,
              t.replace(/_/g, ' '),
              tipos
                .filter((x) => x.tipo === t)
                .reduce((a, x) => a + x.n, 0),
            ),
          )}
          <span className="mx-1 self-center text-slate-300">|</span>
          {['ALTA', 'MEDIA', 'BAJA'].map((s) => chip('severidad', s, s))}
        </div>
      )}

      {state.error && <ErrorState message={state.error} />}
      {!state.error && !state.data && (
        <div className="space-y-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-16 rounded-xl" />
          ))}
        </div>
      )}
      {state.data &&
        (state.data.items.length === 0 ? (
          <EmptyState
            title="No alerts"
            message="No alerts match the selected filters."
          />
        ) : (
          <ul className="space-y-2">
            {state.data.items.map((a) => (
              <li
                key={a.id}
                className="flex items-start gap-3 rounded-xl bg-white p-4 ring-1 ring-slate-200 shadow-sm"
              >
                <span
                  className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${SEV_STYLE[a.severidad] ?? 'bg-slate-50 text-slate-600 ring-slate-200'}`}
                >
                  {a.severidad}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">
                    <span className="mr-2 text-xs text-slate-400">
                      {a.tipo}
                    </span>
                    {a.producto && (
                      <span className="mr-2 text-emerald-700">
                        {a.sku} · {a.producto}
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {a.mensaje}
                  </p>
                </div>
                <div className="shrink-0 text-right text-xs text-slate-400">
                  <p>{a.fecha?.slice(0, 10)}</p>
                  {!a.leida && (
                    <p className="mt-0.5 inline-flex items-center gap-1 text-amber-600">
                      <CheckCheck className="h-3 w-3" /> unread
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
