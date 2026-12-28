import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  DollarSign,
  Flame,
  PackageX,
  TrendingUp,
  Truck,
} from 'lucide-react';
import {
  getCorrelacionPrecio,
  getHeatmapQuiebres,
  getProveedoresQuiebres,
  getResumenQuiebres,
  getTopQuiebres,
} from '../lib/api.js';
import { EmptyState, ErrorState, StatCard } from '../components/ui.jsx';
import RecsPanel from '../components/RecsPanel.jsx';

const SEV_STYLE = {
  critico: 'bg-red-100 text-red-800',
  rojo: 'bg-red-50 text-red-700',
  amarillo: 'bg-amber-50 text-amber-700',
  verde: 'bg-emerald-50 text-emerald-700',
};
const SEV_LABEL = {
  critico: 'critical',
  rojo: 'red',
  amarillo: 'yellow',
  verde: 'green',
};

const pct = (x, d = 1) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);
const money = (x) =>
  x == null ? '—' : `$${x.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const num = (x, d = 1) => (x == null ? '—' : x.toFixed(d));

// OOS-rate color scale for heatmap cells (5 literal buckets).
const cellColor = (t) =>
  t == null
    ? 'bg-slate-100 text-slate-400'
    : t >= 0.4
      ? 'bg-red-500 text-white'
      : t >= 0.25
        ? 'bg-red-300 text-red-900'
        : t >= 0.1
          ? 'bg-amber-200 text-amber-900'
          : t >= 0.02
            ? 'bg-amber-50 text-amber-800'
            : 'bg-emerald-50 text-emerald-800';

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

function Sparkline({ serie }) {
  if (!serie?.length) return <span className="text-slate-300">—</span>;
  const w = 90;
  const h = 24;
  const max = Math.max(...serie, 1);
  const pts = serie
    .map((v, i) => `${(i / (serie.length - 1 || 1)) * w},${h - (Math.max(v, 0) / max) * h}`)
    .join(' ');
  return (
    <svg width={w} height={h} className="inline-block" aria-hidden="true">
      <line x1="0" y1={h - 0.5} x2={w} y2={h - 0.5} stroke="#f87171" strokeDasharray="2 2" />
      <polyline points={pts} fill="none" stroke="#059669" strokeWidth="1.5" />
    </svg>
  );
}

function Heatmap({ data }) {
  const { semanas, celdas } = data;
  const cats = [...new Set(celdas.map((c) => c.categoria))];
  const byKey = new Map(celdas.map((c) => [`${c.categoria}|${c.semana}`, c]));
  if (!cats.length || !semanas.length) {
    return <EmptyState title="No heatmap data" message="No stock series in the window." />;
  }
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 bg-white px-2 py-1 text-left font-medium text-slate-500">
              Category
            </th>
            {semanas.map((s) => (
              <th key={s} className="px-1 py-1 text-center font-medium text-slate-500">
                {s.slice(5)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cats.map((cat) => (
            <tr key={cat}>
              <td className="sticky left-0 bg-white px-2 py-0.5 text-slate-700 whitespace-nowrap max-w-40 truncate">
                {cat}
              </td>
              {semanas.map((s) => {
                const c = byKey.get(`${cat}|${s}`);
                return (
                  <td
                    key={s}
                    title={`${cat} · ${s} · ${pct(c?.tasa_oos)} OOS · ${c?.productos ?? 0} products`}
                    className={`px-1 py-0.5 text-center rounded ${cellColor(c?.tasa_oos)}`}
                  >
                    {c ? Math.round(c.tasa_oos * 100) : '·'}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Scatter({ data }) {
  const W = 560;
  const H = 280;
  const P = 34;
  const pts = data.puntos;
  if (!pts.length) {
    return <EmptyState title="No correlation data" message="No competitor price snapshots in the window." />;
  }
  const xs = pts.map((p) => p.delta_oos);
  const ys = pts.map((p) => p.delta_precio_pct);
  const [xMin, xMax] = [Math.min(...xs, 0), Math.max(...xs, 0)];
  const [yMin, yMax] = [Math.min(...ys, 0), Math.max(...ys, 0)];
  const sx = (x) => P + ((x - xMin) / (xMax - xMin || 1)) * (W - 2 * P);
  const sy = (y) => H - P - ((y - yMin) / (yMax - yMin || 1)) * (H - 2 * P);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-2xl" role="img" aria-label="Price-availability scatter">
      <line x1={P} y1={H - P} x2={W - P} y2={H - P} stroke="#cbd5e1" />
      <line x1={P} y1={P} x2={P} y2={H - P} stroke="#cbd5e1" />
      {xMin < 0 && xMax > 0 && <line x1={sx(0)} y1={P} x2={sx(0)} y2={H - P} stroke="#e2e8f0" strokeDasharray="3 3" />}
      {yMin < 0 && yMax > 0 && <line x1={P} y1={sy(0)} x2={W - P} y2={sy(0)} stroke="#e2e8f0" strokeDasharray="3 3" />}
      {pts.map((p) => (
        <circle key={p.producto_id} cx={sx(p.delta_oos)} cy={sy(p.delta_precio_pct)} r="4" fill="#059669" fillOpacity="0.7">
          <title>{`${p.producto}: ΔOOS ${pct(p.delta_oos)} · Δprice ${pct(p.delta_precio_pct)}`}</title>
        </circle>
      ))}
      <text x={W / 2} y={H - 6} textAnchor="middle" className="fill-slate-500 text-[10px]">
        ΔOOS rate (2nd half − 1st half)
      </text>
      <text x={10} y={H / 2} textAnchor="middle" transform={`rotate(-90 10 ${H / 2})`} className="fill-slate-500 text-[10px]">
        Δ competitor price
      </text>
    </svg>
  );
}

const Panel = ({ title, icon: Icon, children }) => (
  <section className="rounded-2xl bg-white p-6 ring-1 ring-slate-200 shadow-sm">
    <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
      {Icon && <Icon className="h-4 w-4 text-emerald-600" />}
      {title}
    </h2>
    <div className="mt-4">{children}</div>
  </section>
);

const PanelState = ({ state, children }) =>
  state.error ? (
    <ErrorState message={state.error} />
  ) : !state.data ? (
    <div className="skeleton h-40 rounded-xl" aria-hidden="true" />
  ) : (
    children(state.data)
  );

export default function Quiebres() {
  const [dias, setDias] = useState(30);
  const resumen = useFetch(() => getResumenQuiebres(dias), [dias]);
  const heatmap = useFetch(() => getHeatmapQuiebres(), []);
  const top = useFetch(() => getTopQuiebres({ dias, limit: 20 }), [dias]);
  const proveedores = useFetch(() => getProveedoresQuiebres(dias), [dias]);
  const correlacion = useFetch(() => getCorrelacionPrecio(90), []);

  // 4-week trend: global OOS rate per ISO week, dias-weighted across
  // categories — derived client-side from the heatmap matrix.
  const trend = useMemo(() => {
    const celdas = heatmap.data?.celdas;
    if (!celdas?.length) return null;
    const porSemana = new Map();
    for (const c of celdas) {
      const a = porSemana.get(c.semana) ?? { oos: 0, dias: 0 };
      const dias = c.dias ?? 0;
      a.oos += c.tasa_oos * dias;
      a.dias += dias;
      porSemana.set(c.semana, a);
    }
    return [...porSemana.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-4)
      .map(([, v]) => (v.dias ? v.oos / v.dias : null));
  }, [heatmap.data]);

  const r = resumen.data;
  const sevCritico = (r?.por_severidad?.critico ?? 0) + (r?.por_severidad?.rojo ?? 0);

  return (
    <div className="mx-auto max-w-6xl px-6 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            Intelligence: Stockouts
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Live replay over mercado-raiz movements — same math as the analyst
            agent{r?.hoy ? ` · data through ${r.hoy}` : ''}.
          </p>
        </div>
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              onClick={() => setDias(d)}
              className={`rounded-md px-3 py-1 font-medium ${
                dias === d ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <PanelState state={resumen}>
          {(d) => (
            <>
              <StatCard label="OOS rate" value={pct(d.tasa_oos_media)} icon={PackageX} accent="emerald" />
              <StatCard
                label="Out of stock now"
                value={d.productos_sin_stock}
                icon={AlertTriangle}
                accent="amber"
              />
              <StatCard
                label="Red + critical recs"
                value={sevCritico || '0'}
                icon={Flame}
                accent="amber"
              />
              <StatCard
                label="Sales at risk / day"
                value={money(d.ventas_riesgo_diarias)}
                icon={DollarSign}
                accent="emerald"
              />
            </>
          )}
        </PanelState>
      </div>

      <PanelState state={heatmap}>
        {() =>
          trend && (
            <div className="mt-2 flex items-center gap-3 text-sm text-slate-600">
              <TrendingUp className="h-4 w-4 text-emerald-600" />
              <span className="font-medium">4-week trend:</span>
              {trend.map((t, i) => (
                <span key={i} className="rounded bg-slate-100 px-2 py-0.5 text-xs">
                  {pct(t, 0)}
                </span>
              ))}
              <span className="text-xs text-slate-400">(global OOS rate / ISO week)</span>
            </div>
          )
        }
      </PanelState>

      <div className="mt-8 grid grid-cols-1 gap-6">
        <Panel title="Category × week heatmap" icon={Flame}>
          <PanelState state={heatmap}>{(d) => <Heatmap data={d} />}</PanelState>
        </Panel>

        <Panel title="Top products by OOS rate" icon={PackageX}>
          <PanelState state={top}>
            {(rows) =>
              !rows.length ? (
                <EmptyState title="No stockouts" message="No product hit zero stock in the window." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="px-2 py-2">Product</th>
                        <th className="px-2 py-2">Severity</th>
                        <th className="px-2 py-2 text-right">OOS rate</th>
                        <th className="px-2 py-2 text-right">Days OOS</th>
                        <th className="px-2 py-2 text-right">Episodes</th>
                        <th className="px-2 py-2 text-right">Stock</th>
                        <th className="px-2 py-2 text-right">Demand/day</th>
                        <th className="px-2 py-2">Series</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.producto_id} className="border-b border-slate-100">
                          <td className="px-2 py-2">
                            <div className="font-medium text-slate-800 max-w-56 truncate">
                              {row.nombre}
                            </div>
                            <div className="text-xs text-slate-400">
                              {row.sku} · {row.proveedor ?? '—'}
                            </div>
                          </td>
                          <td className="px-2 py-2">
                            {row.severidad ? (
                              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${SEV_STYLE[row.severidad]}`}>
                                {SEV_LABEL[row.severidad]}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-300">—</span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-right font-medium">{pct(row.tasa_oos)}</td>
                          <td className="px-2 py-2 text-right">{row.dias_oos}</td>
                          <td className="px-2 py-2 text-right">{row.episodios}</td>
                          <td className="px-2 py-2 text-right">{row.stock_actual ?? '—'}</td>
                          <td className="px-2 py-2 text-right">{num(row.demanda_diaria)}</td>
                          <td className="px-2 py-2">
                            <Sparkline serie={row.serie} />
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

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Panel title="Suppliers" icon={Truck}>
            <PanelState state={proveedores}>
              {(rows) =>
                !rows.length ? (
                  <EmptyState title="No suppliers" message="No active suppliers found." />
                ) : (
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="px-2 py-2">Supplier</th>
                        <th className="px-2 py-2 text-right">Products</th>
                        <th className="px-2 py-2 text-right">OOS rate</th>
                        <th className="px-2 py-2 text-right">Agreed lead</th>
                        <th className="px-2 py-2 text-right">Delivery range</th>
                        <th className="px-2 py-2 text-right">Reliability</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((p) => (
                        <tr key={p.proveedor_id} className="border-b border-slate-100">
                          <td className="px-2 py-2 font-medium text-slate-800 max-w-40 truncate">
                            {p.nombre}
                          </td>
                          <td className="px-2 py-2 text-right">{p.productos}</td>
                          <td className="px-2 py-2 text-right">{pct(p.tasa_oos_media)}</td>
                          <td className="px-2 py-2 text-right">
                            {p.lead_acordado_d != null ? `${num(p.lead_acordado_d, 0)}d` : '—'}
                          </td>
                          <td className="px-2 py-2 text-right text-xs text-slate-500">
                            {p.entrega_min_d != null ? `${p.entrega_min_d}–${p.entrega_max_d}d` : '—'}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {p.confiabilidad_pct != null ? `${num(p.confiabilidad_pct, 0)}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              }
            </PanelState>
          </Panel>

          <Panel title="Competitor price × availability" icon={TrendingUp}>
            <PanelState state={correlacion}>
              {(d) => <Scatter data={d} />}
            </PanelState>
          </Panel>
        </div>

        <RecsPanel />
      </div>
    </div>
  );
}
