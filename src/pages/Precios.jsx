import { useEffect, useState } from 'react';
import {
  DollarSign,
  Percent,
  Store,
  Tag,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  getCadenasPrecios,
  getResumenPrecios,
  getTablaPrecios,
} from '../lib/api.js';
import { EmptyState, ErrorState, StatCard } from '../components/ui.jsx';
import RecsPanel from '../components/RecsPanel.jsx';

const DIAS = 90;

const ZONAS = ['BAJO_MIN', 'EN_RANGO', 'SOBRE_MAX', 'SIN_DATOS'];
const ZONA_STYLE = {
  BAJO_MIN: 'bg-sky-100 text-sky-800',
  EN_RANGO: 'bg-emerald-50 text-emerald-700',
  SOBRE_MAX: 'bg-red-100 text-red-800',
  SIN_DATOS: 'bg-slate-100 text-slate-500',
};
const ZONA_LABEL = {
  BAJO_MIN: 'below min',
  EN_RANGO: 'in range',
  SOBRE_MAX: 'above max',
  SIN_DATOS: 'no data',
};

const money = (x) =>
  x == null ? '—' : `$${x.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const num = (x, d = 1) => (x == null ? '—' : x.toFixed(d));

function useFetch(fn, deps) {
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    let alive = true;
    setState({ data: null, error: null });
    fn()
      .then((data) => alive && setState({ data, error: null }))
      .catch((e) => alive && setState({ data: null, error: e.message }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

function Panel({ title, icon: Icon, children }) {
  return (
    <section className="rounded-2xl bg-white p-6 ring-1 ring-slate-200 shadow-sm">
      <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-900">
        {Icon && <Icon className="h-4 w-4 text-emerald-600" />}
        {title}
      </h2>
      {children}
    </section>
  );
}

function PanelState({ state, children }) {
  if (state.error) return <ErrorState message={state.error} />;
  if (!state.data) {
    return <div className="skeleton h-40 rounded-xl" aria-hidden="true" />;
  }
  return children(state.data);
}

function ZoneBadge({ zona }) {
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${ZONA_STYLE[zona] ?? ZONA_STYLE.SIN_DATOS}`}
    >
      {ZONA_LABEL[zona] ?? zona}
    </span>
  );
}

export default function Precios() {
  const resumen = useFetch(() => getResumenPrecios(DIAS), []);
  const cadenas = useFetch(() => getCadenasPrecios(DIAS), []);
  const [zona, setZona] = useState(null);
  const tabla = useFetch(
    () => getTablaPrecios({ dias: DIAS, zona: zona ?? undefined, limit: 100 }),
    [zona],
  );

  return (
    <div className="mx-auto max-w-6xl px-6 py-10">
      <header className="mb-8">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900">
          <Percent className="h-6 w-6 text-emerald-600" />
          Competitive pricing
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Latest competitor snapshot per chain — market position, promo
          pressure and margin leaks ({DIAS}d demand window).
        </p>
      </header>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {resumen.data ? (
          <>
            <StatCard
              label="Products tracked"
              value={resumen.data.productos}
              icon={Tag}
              accent="emerald"
            />
            <StatCard
              label="Mean price index"
              value={resumen.data.indice_medio ?? '—'}
              icon={TrendingUp}
              accent="emerald"
            />
            <StatCard
              label="Aggressive promos"
              value={resumen.data.productos_con_promo_agresiva}
              icon={Store}
              accent="emerald"
            />
            <StatCard
              label="Margin upside /day"
              value={money(resumen.data.oportunidad_margen_dia)}
              icon={DollarSign}
              accent="emerald"
            />
          </>
        ) : (
          [0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-24 rounded-2xl" aria-hidden="true" />
          ))
        )}
      </div>

      <div className="mt-6 space-y-6">
        <Panel title="Market-zone distribution" icon={TrendingUp}>
          <PanelState state={resumen}>
            {(d) => {
              const total = Math.max(d.productos, 1);
              return (
                <div>
                  <div className="flex h-6 overflow-hidden rounded-full text-xs font-medium">
                    {ZONAS.map((z) =>
                      d.zonas[z] > 0 ? (
                        <button
                          key={z}
                          onClick={() => setZona(zona === z ? null : z)}
                          title={`${d.zonas[z]} products — click to ${zona === z ? 'clear' : 'filter'}`}
                          className={`${ZONA_STYLE[z]} flex items-center justify-center transition hover:opacity-80 ${
                            zona === z ? 'ring-2 ring-slate-900 ring-inset' : ''
                          }`}
                          style={{ width: `${(d.zonas[z] / total) * 100}%` }}
                        >
                          {d.zonas[z]}
                        </button>
                      ) : null,
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500">
                    {ZONAS.map((z) => (
                      <span key={z}>
                        <span className={`mr-1 inline-block h-2 w-2 rounded-full ${ZONA_STYLE[z].split(' ')[0]}`} />
                        {ZONA_LABEL[z]} · {d.zonas[z]}
                      </span>
                    ))}
                  </div>
                </div>
              );
            }}
          </PanelState>
        </Panel>

        <Panel title="Chain pressure" icon={Store}>
          <PanelState state={cadenas}>
            {(d) =>
              !d.cadenas.length ? (
                <EmptyState
                  title="No competitor data"
                  message="No market snapshots available."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="px-2 py-2">Chain</th>
                        <th className="px-2 py-2 text-right">Products</th>
                        <th className="px-2 py-2 text-right">Cheapest</th>
                        <th className="px-2 py-2 text-right">On promo</th>
                        <th className="px-2 py-2 text-right">Aggressive</th>
                        <th className="px-2 py-2 text-right">Price vs ours</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.cadenas.map((c) => (
                        <tr key={c.cadena} className="border-b border-slate-100">
                          <td className="px-2 py-2 font-medium text-slate-800">
                            {c.cadena}
                          </td>
                          <td className="px-2 py-2 text-right">{c.productos}</td>
                          <td className="px-2 py-2 text-right">{c.mas_barata}</td>
                          <td className="px-2 py-2 text-right">{c.en_promo}</td>
                          <td className="px-2 py-2 text-right">
                            {c.promos_agresivas > 0 ? (
                              <span className="font-medium text-red-700">
                                {c.promos_agresivas}
                              </span>
                            ) : (
                              0
                            )}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {c.precio_rel_nuestro != null ? (
                              <span
                                className={
                                  c.precio_rel_nuestro < 98
                                    ? 'font-medium text-red-700'
                                    : 'text-slate-600'
                                }
                              >
                                {num(c.precio_rel_nuestro)}%
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            }
          </PanelState>
        </Panel>

        <Panel
          title={`Products${zona ? ` — ${ZONA_LABEL[zona]}` : ''}`}
          icon={TrendingDown}
        >
          <PanelState state={tabla}>
            {(d) =>
              !d.rows.length ? (
                <EmptyState
                  title="No products"
                  message={
                    zona
                      ? `No products in zone "${ZONA_LABEL[zona]}".`
                      : 'No pricing data in the window.'
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="px-2 py-2">Product</th>
                        <th className="px-2 py-2 text-right">Our price</th>
                        <th className="px-2 py-2 text-right">Market min</th>
                        <th className="px-2 py-2 text-right">Market max</th>
                        <th className="px-2 py-2 text-right">Index</th>
                        <th className="px-2 py-2 text-center">Zone</th>
                        <th className="px-2 py-2 text-right">Promos</th>
                        <th className="px-2 py-2 text-right">Upside $/d</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.rows.map((p) => (
                        <tr key={p.id} className="border-b border-slate-100">
                          <td className="max-w-52 truncate px-2 py-2">
                            <span className="font-medium text-slate-800">
                              {p.nombre}
                            </span>
                            <span className="ml-1 text-xs text-slate-400">
                              {p.sku}
                            </span>
                          </td>
                          <td className="px-2 py-2 text-right">
                            {money(p.precio_venta)}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {money(p.min_mercado)}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {money(p.max_mercado)}
                          </td>
                          <td className="px-2 py-2 text-right font-medium">
                            {num(p.indice)}
                          </td>
                          <td className="px-2 py-2 text-center">
                            <ZoneBadge zona={p.zona} />
                          </td>
                          <td className="px-2 py-2 text-right">
                            {p.cadenas_en_promo > 0 ? (
                              <span
                                title={p.cadenas_agresivas.join(', ')}
                                className={
                                  p.cadenas_agresivas.length
                                    ? 'font-medium text-red-700'
                                    : 'text-slate-600'
                                }
                              >
                                {p.cadenas_en_promo}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-2 py-2 text-right text-emerald-700">
                            {p.margen_oportunidad_dia != null
                              ? money(p.margen_oportunidad_dia)
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs text-slate-400">
                    {d.total} products{zona ? ` in "${ZONA_LABEL[zona]}"` : ''} —
                    sorted by index (most overpriced first).
                  </p>
                </div>
              )
            }
          </PanelState>
        </Panel>

        <RecsPanel tipo="precio_riesgo" />
      </div>
    </div>
  );
}
