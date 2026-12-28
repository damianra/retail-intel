import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import NotFound from './pages/NotFound.jsx';
import { usePath } from './lib/router.jsx';
import './index.css';

function Root() {
  const path = usePath();
  // Resolves by last segment — also works if the app is served under
  // a subpath (base './' in vite.config).
  const segment = path.split('/').filter(Boolean).pop() ?? '';

  if (segment === '' || segment === 'index.html') return <App />;
  return <NotFound />;
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
