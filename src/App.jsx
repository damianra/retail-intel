import { useEffect, useState } from 'react';
import { Activity, BrainCircuit, Database } from 'lucide-react';
import { getInfo } from './lib/api.js';
import {
  EmptyState,
  ErrorState,
  Navbar,
  Section,
  StatCard,
} from './components/ui.jsx';

export default function App() {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    getInfo()
      .then(setInfo)
      .catch((e) => setError(e.message));
  }, []);

  return (
    <div className="min-h-screen" id="top">
      <Navbar brand="retail-intel" links={[]} accent="emerald" />
      <main>
        <Section>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            Retail intelligence
          </h1>
          <p className="mt-2 text-sm text-slate-600 max-w-2xl">
            Batch analyst pipeline over mercado-raiz operational data —
            deterministic detection, LLM-narrated recommendations,
            results persisted for dashboards.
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
            <EmptyState
              title="No dashboards yet"
              message="The analyst pipeline lands in SPEC-05 — this shell verifies the stack end to end."
            />
          </div>
        </Section>
      </main>
    </div>
  );
}
