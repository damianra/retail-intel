import { useEffect, useState } from 'react';
import { Activity, Bell, BrainCircuit, Database, LogOut } from 'lucide-react';
import { getEjecutivo, getInfo } from './lib/api.js';
import { logout, tryRefresh } from './lib/auth.js';
import { Link, navigate, usePath } from './lib/router.jsx';
import {
  ErrorState,
  Navbar,
  Section,
  StatCard,
} from './components/ui.jsx';
import Alertas from './pages/Alertas.jsx';
import Consulta from './pages/Consulta.jsx';
import Login from './pages/Login.jsx';
import NotFound from './pages/NotFound.jsx';
import Precios from './pages/Precios.jsx';
import Quiebres from './pages/Quiebres.jsx';
import Reglas from './pages/Reglas.jsx';
import Tendencias from './pages/Tendencias.jsx';

// Executive snapshot — latest OK run per agent, acceptance rate and
// alert backlog. Shown on Home only when a session exists.
function ExecStrip() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    getEjecutivo()
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  if (error) return <ErrorState title="Executive summary" message={error} />;
  if (!data)
    return <div className="skeleton h-24 rounded-2xl" aria-hidden="true" />;
  return (
    <div className="mt-8">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
        Executive snapshot
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        {data.corridas.map((c) => (
          <StatCard
            key={c.agente}
            label={`${c.agente.replace('analista-', '')} — last run #${c.id}`}
            value={`${c.recomendaciones_generadas} recs`}
            icon={BrainCircuit}
            accent="emerald"
          />
        ))}
        <StatCard
          label="Acceptance rate"
          value={
            data.aceptacion.tasa == null
              ? '—'
              : `${Math.round(data.aceptacion.tasa * 100)}%`
          }
          icon={Activity}
          accent="emerald"
        />
        <StatCard
          label={`Alerts (${data.alertas.sin_leer} unread)`}
          value={data.alertas.total}
          icon={Bell}
          accent="emerald"
        />
      </div>
    </div>
  );
}

function Home({ usuario }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    getInfo()
      .then(setInfo)
      .catch((e) => setError(e.message));
  }, []);

  return (
    <Section>
      <h1 className="text-3xl font-bold tracking-tight text-slate-900">
        Retail intelligence
      </h1>
      <p className="mt-2 text-sm text-slate-600 max-w-2xl">
        Batch analyst pipeline over mercado-raiz operational data —
        deterministic detection, LLM-narrated recommendations, results
        persisted for dashboards.
      </p>

      <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-6">
        {error ? (
          <div className="sm:col-span-3">
            <ErrorState title="API unreachable" message={error} />
          </div>
        ) : info ? (
          <>
            <StatCard label="API" value={info.api} icon={Activity} accent="emerald" />
            <StatCard label="Database" value={info.db} icon={Database} accent="emerald" />
            <StatCard
              label="Service"
              value={info.service}
              icon={BrainCircuit}
              accent="emerald"
            />
          </>
        ) : (
          [0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-24 rounded-2xl" aria-hidden="true" />
          ))
        )}
      </div>

      <div className="mt-8 flex flex-wrap gap-3">
        <Link
          to="/intel/quiebres"
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-6 py-3 font-semibold text-white hover:bg-emerald-700"
        >
          Open stockouts dashboard
        </Link>
        <Link
          to="/intel/precios"
          className="inline-flex items-center gap-2 rounded-lg px-6 py-3 font-semibold text-emerald-700 ring-1 ring-emerald-300 hover:bg-emerald-50"
        >
          Pricing dashboard
        </Link>
        <Link
          to="/intel/tendencias"
          className="inline-flex items-center gap-2 rounded-lg px-6 py-3 font-semibold text-emerald-700 ring-1 ring-emerald-300 hover:bg-emerald-50"
        >
          Trends
        </Link>
      </div>

      {usuario && <ExecStrip />}
    </Section>
  );
}

export default function App() {
  const path = usePath();
  const [usuario, setUsuario] = useState(null);
  const [sessionChecked, setSessionChecked] = useState(false);

  // Restore the session from the refresh cookie on load; a dead
  // session anywhere in the app redirects to /login.
  useEffect(() => {
    tryRefresh()
      .then((u) => setUsuario(u))
      .finally(() => setSessionChecked(true));
    const onUnauthorized = () => {
      setUsuario(null);
      navigate('/login');
    };
    window.addEventListener('ri:unauthorized', onUnauthorized);
    return () => window.removeEventListener('ri:unauthorized', onUnauthorized);
  }, []);

  // Protected routes wait for the session probe before deciding; the
  // first API call itself fires 'ri:unauthorized' if there is no
  // valid cookie, so no explicit gate is needed beyond the listener.
  let page;
  if (path === '/login') {
    page = <Login onLogin={setUsuario} />;
  } else if (path === '/' || path === '') {
    page = sessionChecked ? (
      <Home usuario={usuario} />
    ) : (
      <div className="skeleton m-6 h-64 rounded-2xl" aria-hidden="true" />
    );
  } else if (
    path === '/intel/quiebres' ||
    path === '/intel/precios' ||
    path === '/intel/reglas' ||
    path === '/intel/tendencias' ||
    path === '/intel/alertas' ||
    path === '/intel/consulta'
  ) {
    page = !sessionChecked ? (
      <div className="skeleton m-6 h-64 rounded-2xl" aria-hidden="true" />
    ) : path === '/intel/quiebres' ? (
      <Quiebres />
    ) : path === '/intel/precios' ? (
      <Precios />
    ) : path === '/intel/tendencias' ? (
      <Tendencias />
    ) : path === '/intel/alertas' ? (
      <Alertas />
    ) : path === '/intel/consulta' ? (
      <Consulta />
    ) : (
      <Reglas usuario={usuario} />
    );
  } else {
    page = <NotFound />;
  }

  const links = [
    { href: '/', label: 'Home' },
    { href: '/intel/quiebres', label: 'Stockouts' },
    { href: '/intel/precios', label: 'Pricing' },
    { href: '/intel/tendencias', label: 'Trends' },
    { href: '/intel/alertas', label: 'Alerts' },
    { href: '/intel/consulta', label: 'Ask' },
    { href: '/intel/reglas', label: 'Rules' },
  ];

  if (path === '/login') return page;

  return (
    <div className="min-h-screen" id="top">
      <div className="relative">
        <Navbar brand="retail-intel" links={links} accent="emerald" />
        {usuario && (
          <button
            onClick={async () => {
              await logout();
              setUsuario(null);
              navigate('/login');
            }}
            title={`Sign out (${usuario.email ?? usuario.nombre ?? 'session'})`}
            className="absolute right-6 top-1/2 -translate-y-1/2 rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <LogOut className="h-4 w-4" />
          </button>
        )}
      </div>
      <main>{page}</main>
    </div>
  );
}
