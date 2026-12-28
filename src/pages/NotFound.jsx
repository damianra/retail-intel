import { EmptyState } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';

export default function NotFound() {
  return (
    <main className="max-w-6xl mx-auto px-6 py-24">
      <EmptyState
        title="Page not found"
        message="The route you requested does not exist."
        action={
          <Link to="/" className="mt-4 inline-block text-sm font-semibold text-emerald-600 hover:text-emerald-700">
            Back to home
          </Link>
        }
      />
    </main>
  );
}
