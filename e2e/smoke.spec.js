import { test, expect } from '@playwright/test';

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
