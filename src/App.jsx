import { useEffect, useState } from 'react';
import { Activity, BrainCircuit, Database, LogOut } from 'lucide-react';
import { getInfo } from './lib/api.js';
import { logout, tryRefresh } from './lib/auth.js';
import { Link, navigate, usePath } from './lib/router.jsx';
import {
  ErrorState,
  Navbar,
  Section,
  StatCard,
} from './components/ui.jsx';
import Login from './pages/Login.jsx';
import NotFound from './pages/NotFound.jsx';
import Precios from './pages/Precios.jsx';
import Quiebres from './pages/Quiebres.jsx';
import Reglas from './pages/Reglas.jsx';

function Home() {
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

      <div className="mt-8">
        <Link
          to="/intel/quiebres"
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-6 py-3 font-semibold text-white hover:bg-emerald-700"
        >
          Open stockouts dashboard
        </Link>
      </div>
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
    page = <Home />;
  } else if (
    path === '/intel/quiebres' ||
    path === '/intel/precios' ||
    path === '/intel/reglas'
  ) {
    page = sessionChecked ? (
      path === '/intel/quiebres' ? (
        <Quiebres />
      ) : path === '/intel/precios' ? (
        <Precios />
      ) : (
        <Reglas usuario={usuario} />
      )
    ) : (
      <div className="skeleton m-6 h-64 rounded-2xl" aria-hidden="true" />
    );
  } else {
    page = <NotFound />;
  }

  const links = [
    { href: '/', label: 'Home' },
    { href: '/intel/quiebres', label: 'Stockouts' },
    { href: '/intel/precios', label: 'Pricing' },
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
