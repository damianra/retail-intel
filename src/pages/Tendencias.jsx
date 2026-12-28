import { useEffect, useMemo, useState } from 'react';
import { Activity, LineChart, Store } from 'lucide-react';
import {
  getCorridas,
  getHeatmapQuiebres,
  getTendenciasPrecios,
} from '../lib/api.js';
import { EmptyState, ErrorState } from '../components/ui.jsx';

const DIAS = 30;

const SERIES_COLORS = [
  '#059669',
  '#dc2626',
  '#2563eb',
  '#d97706',
  '#7c3aed',
  '#0891b2',
];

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
    return <div className="skeleton h-48 rounded-xl" aria-hidden="true" />;
  }
  return children(state.data);
}

// Multi-series line chart — {labels, series:[{name, points, color}]},
// points aligned 1:1 with labels (null = gap).
function MultiLine({ labels, series, height = 200, pct = false }) {
  const W = 640;
  const H = height;
  const P = 28;
  const max = Math.max(
    1,
    ...series.flatMap((s) => s.points.filter((v) => v != null)),
  );
  const n = labels.length;
  const x = (i) => P + (i / Math.max(n - 1, 1)) * (W - 2 * P);
  const y = (v) => H - P - (v / max) * (H - 2 * P);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img">
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line
              x1={P}
              x2={W - P}
              y1={y(max * t)}
              y2={y(max * t)}
              stroke="#e2e8f0"
            />
            <text x={4} y={y(max * t) + 3} fontSize="9" fill="#94a3b8">
              {pct ? `${Math.round(max * t * 100)}%` : Math.round(max * t)}
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          i % Math.ceil(n / 8) === 0 ? (
            <text key={l} x={x(i)} y={H - 8} fontSize="9" fill="#94a3b8" textAnchor="middle">
              {l.slice(5)}
            </text>
          ) : null,
        )}
        {series.map((s) => (
          <polyline
            key={s.name}
            points={s.points
              .map((v, i) => (v == null ? null : `${x(i)},${y(v)}`))
              .filter(Boolean)
              .join(' ')}
            fill="none"
            stroke={s.color}
            strokeWidth="1.8"
          />
        ))}
      </svg>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500">
        {series.map((s) => (
          <span key={s.name} className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-3 rounded"
              style={{ background: s.color }}
            />
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function Tendencias() {
  const heatmap = useFetch(() => getHeatmapQuiebres(), []);
  const precios = useFetch(() => getTendenciasPrecios(DIAS), []);
  const corridas = useFetch(() => getCorridas(20), []);

  // OOS trend: global + top-5 categories by mean rate.
  const oos = useMemo(() => {
    const d = heatmap.data;
    if (!d?.celdas?.length) return null;
    const byCat = new Map();
    for (const c of d.celdas) {
      const s = byCat.get(c.categoria) ?? [];
      s.push(c);
      byCat.set(c.categoria, s);
    }
    const cats = [...byCat.entries()]
      .map(([cat, cells]) => ({
        cat,
        mean: cells.reduce((a, c) => a + c.tasa_oos, 0) / cells.length,
        cells,
      }))
      .sort((a, b) => b.mean - a.mean)
      .slice(0, 5);
    const global = d.semanas.map((s) => {
      const cells = d.celdas.filter((c) => c.semana === s);
      const w = cells.reduce((a, c) => a + c.productos * (c.dias ?? 1), 0);
      const tasa =
        w > 0
          ? cells.reduce((a, c) => a + c.tasa_oos * c.productos * (c.dias ?? 1), 0) / w
          : 0;
      return tasa;
    });
    const byKey = new Map(d.celdas.map((c) => [`${c.categoria}|${c.semana}`, c]));
    return {
      labels: d.semanas,
      series: [
        { name: 'Global', points: global, color: '#0f172a' },
        ...cats.map(({ cat }, i) => ({
          name: cat,
          points: d.semanas.map((s) => byKey.get(`${cat}|${s}`)?.tasa_oos ?? null),
          color: SERIES_COLORS[i % SERIES_COLORS.length],
        })),
      ],
    };
  }, [heatmap.data]);

  const promo = useMemo(() => {
    const d = precios.data;
    if (!d?.series?.length) return null;
    const labels = [
      ...new Set(d.series.flatMap((s) => s.puntos.map((p) => p.day))),
    ].sort();
    return {
      labels,
      series: d.series.map((s, i) => {
        const byDay = new Map(s.puntos.map((p) => [p.day, p]));
        return {
          name: s.cadena,
          points: labels.map((l) => byDay.get(l)?.pct_en_promo ?? null),
          color: SERIES_COLORS[i % SERIES_COLORS.length],
        };
      }),
    };
  }, [precios.data]);

  const runs = useMemo(() => {
    const items = corridas.data?.items;
    if (!items?.length) return null;
    // Running corridas have fin=null — fall back to inicio for the day key.
    const fecha = (c) => (c.fin ?? c.inicio)?.slice(0, 10);
    const porAgente = new Map();
    for (const c of [...items].reverse()) {
      const a = porAgente.get(c.agente) ?? { agente: c.agente, puntos: [] };
      a.puntos.push({
        fecha: fecha(c) ?? `#${c.id}`,
        recs: c.recomendaciones_generadas,
      });
      porAgente.set(c.agente, a);
    }
    const labels = [...new Set(items.map(fecha).filter(Boolean))].sort();
    return {
      labels,
      series: [...porAgente.values()].map((a, i) => {
        const byDay = new Map(a.puntos.map((p) => [p.fecha, p.recs]));
        return {
          name: a.agente.replace('analista-', ''),
          points: labels.map((l) => byDay.get(l) ?? null),
          color: SERIES_COLORS[i % SERIES_COLORS.length],
        };
      }),
    };
  }, [corridas.data]);

  return (
    <div className="mx-auto max-w-6xl px-6 py-10">
      <header className="mb-8">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900">
          <LineChart className="h-6 w-6 text-emerald-600" />
          Trends
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          OOS rate by week, competitor promo pressure ({DIAS}d) and run
          volume per agent.
        </p>
      </header>

      <div className="space-y-6">
        <Panel title="OOS rate by week" icon={Activity}>
          <PanelState state={heatmap}>
            {() =>
              !oos ? (
                <EmptyState
                  title="No trend data"
                  message="No stock series in the window."
                />
              ) : (
                <MultiLine labels={oos.labels} series={oos.series} pct />
              )
            }
          </PanelState>
        </Panel>

        <Panel title={`Competitor items on promo (share, ${DIAS}d)`} icon={Store}>
          <PanelState state={precios}>
            {(d) =>
              d.fuente === 'unset' ? (
                <EmptyState
                  title="Radar DWH not configured"
                  message="Set DATABASE_URL_RADAR for live price history — fallback table has a single snapshot, no trend."
                />
              ) : !promo ? (
                <EmptyState
                  title="No promo data"
                  message="No daily price rows for our EANs in the window."
                />
              ) : (
                <MultiLine labels={promo.labels} series={promo.series} pct />
              )
            }
          </PanelState>
        </Panel>

        <Panel title="Recommendations generated per run" icon={Activity}>
          <PanelState state={corridas}>
            {() =>
              !runs ? (
                <EmptyState title="No runs" message="No corridas recorded yet." />
              ) : (
                <MultiLine labels={runs.labels} series={runs.series} />
              )
            }
          </PanelState>
        </Panel>
      </div>
    </div>
  );
}
