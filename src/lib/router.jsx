// Minimal path router — no react-router: resolves against
// window.location.pathname, navigates with history.pushState plus an
// internal event (pushState does not fire popstate by itself).
import { useEffect, useState } from 'react';

const NAV_EVENT = 'app:navigate';

export function usePath() {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const onNav = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onNav);
    window.addEventListener(NAV_EVENT, onNav);
    return () => {
      window.removeEventListener('popstate', onNav);
      window.removeEventListener(NAV_EVENT, onNav);
    };
  }, []);
  return path;
}

// Mirror of usePath for the query string: navigation that only
// changes the search does not remount the page, so deep-link effects
// subscribe to this instead of mount.
export function useSearch() {
  const [st, setSt] = useState(() => ({ search: window.location.search, nav: 0 }));
  useEffect(() => {
    const onNav = () =>
      setSt((p) => ({ search: window.location.search, nav: p.nav + 1 }));
    window.addEventListener('popstate', onNav);
    window.addEventListener(NAV_EVENT, onNav);
    return () => {
      window.removeEventListener('popstate', onNav);
      window.removeEventListener(NAV_EVENT, onNav);
    };
  }, []);
  return st;
}

export function navigate(to) {
  window.history.pushState(null, '', to);
  window.dispatchEvent(new Event(NAV_EVENT));
  window.scrollTo(0, 0);
}

export function Link({ to, children, onClick, ...rest }) {
  return (
    <a
      href={to}
      {...rest}
      onClick={(e) => {
        e.preventDefault();
        onClick?.(e);
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}
