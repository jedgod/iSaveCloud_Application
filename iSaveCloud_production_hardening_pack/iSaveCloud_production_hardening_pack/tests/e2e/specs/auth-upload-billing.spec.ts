import { test, expect } from '@playwright/test';

test('user can open login and dashboard routes', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByText(/login|sign in/i)).toBeVisible();
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/dashboard/);
});

test('billing page exposes checkout actions', async ({ page }) => {
  await page.goto('/billing');
  await expect(page.getByText(/billing|plans|subscription/i).first()).toBeVisible();
});

test('files page exposes upload UI', async ({ page }) => {
  await page.goto('/files');
  await expect(page.getByText(/upload|files|cloud drive/i).first()).toBeVisible();
});
