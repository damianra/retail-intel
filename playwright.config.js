import { defineConfig } from '@playwright/test';

// E2E_PORT (Vite) / E2E_API_PORT (API) are overridable — :5173/:4000
// may be taken by another dev server on this machine and
// reuseExistingServer would hit the wrong app.
const E2E_PORT = Number(process.env.E2E_PORT ?? 5173);
const E2E_API_PORT = Number(process.env.E2E_API_PORT ?? 4000);
const env = `env PORT=${E2E_API_PORT} API_RATE_LIMIT=5000`;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: { baseURL: `http://localhost:${E2E_PORT}` },
  webServer: [
    {
      command: `${env} npm run api`,
      url: `http://localhost:${E2E_API_PORT}/api/health`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: `env VITE_API_PROXY=http://localhost:${E2E_API_PORT} npm run dev -- --port ${E2E_PORT} --strictPort`,
      url: `http://localhost:${E2E_PORT}`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
