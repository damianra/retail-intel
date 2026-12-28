import { expect, test } from '@playwright/test';

// E2E runs against the live dev stack + mercado-raiz seed user
// (DATABASE_URL_AUTH must point at the seeded mercadoraiz-db).
const EMAIL = process.env.E2E_USER_EMAIL ?? 'admin@mercadorai.com';
const PASSWORD = process.env.E2E_USER_PASSWORD ?? 'demo-admin-2026';

async function signIn(page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Intelligence: Stockouts')).toBeVisible();
}

test('the app loads without console errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('main')).toBeVisible();
  await expect(page.getByText('Retail intelligence')).toBeVisible();
  expect(errors).toEqual([]);
});

test('shell reports API and DB status', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('API')).toBeVisible();
  await expect(page.getByText('Database')).toBeVisible();
});

test('protected dashboard redirects to login, then renders data', async ({
  page,
}) => {
  await signIn(page);

  // Scorecard
  await expect(page.getByText('OOS rate')).toBeVisible();
  await expect(page.getByText('Sales at risk / day')).toBeVisible();
  // Heatmap + tables render real data (mercado-raiz fixture has stockouts)
  await expect(page.getByText('Category × week heatmap')).toBeVisible();
  await expect(page.getByText('Top products by OOS rate')).toBeVisible();
  await expect(page.getByText('Suppliers')).toBeVisible();
  await expect(
    page.getByText('Competitor price × availability'),
  ).toBeVisible();
  // Recommendations panel (SPEC-08 §6)
  await expect(page.getByText('Agent recommendations')).toBeVisible();
});

test('feedback POST works from a recommendation card', async ({ page }) => {
  await signIn(page);
  const useful = page.getByTitle('Useful').first();
  await expect(useful).toBeVisible();
  await useful.click();
  await expect(useful).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('add a comment').first()).toBeVisible();
});

test('session survives a reload via refresh cookie', async ({ page }) => {
  await signIn(page);
  await page.reload();
  await expect(page.getByText('Intelligence: Stockouts')).toBeVisible();
  await expect(page.getByText('OOS rate')).toBeVisible();
});
