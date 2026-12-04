import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const PASSCODE = '482915';
const TITLE = 'Calculator';

/** Records every request the page makes, so tests can assert none left the origin. */
function recordRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return urls;
}

function expectOnlyOwnOrigin(urls: string[], origin: string): void {
  const outside = urls.filter(
    (url) => !url.startsWith(`${origin}/`) && !url.startsWith('data:') && !url.startsWith('blob:'),
  );
  expect(outside).toEqual([]);
}

async function setup(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Passcode (6 or more digits)').fill(PASSCODE);
  await page.getByLabel('Confirm passcode').fill(PASSCODE);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('button', { name: 'Equals' })).toBeEnabled();
}

/** Unlocks from the calculator. Reloads first unless told not to. */
async function unlock(page: Page, reload = true): Promise<void> {
  if (reload) await page.reload();
  await expect(page.getByRole('button', { name: 'Equals' })).toBeEnabled();
  for (const digit of PASSCODE) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Equals' }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
}

async function addEntry(page: Page, description: string): Promise<void> {
  await page.getByLabel('Description').fill(description);
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText(description)).toBeVisible();
}

test('makes no network requests beyond its own static files', async ({ page, baseURL }) => {
  const urls = recordRequests(page);
  await setup(page);
  await unlock(page);
  await addEntry(page, 'Test entry for network check');

  expect(urls.length).toBeGreaterThan(0);
  expectOnlyOwnOrigin(urls, new URL(baseURL ?? '').origin);
});

test('cold open after setup shows only the Calculator', async ({ page }) => {
  await setup(page);
  await page.reload();

  await expect(page.getByRole('button', { name: 'Equals' })).toBeEnabled();
  const body = page.locator('body');
  await expect(body).not.toContainText('Witness');
  await expect(body).not.toContainText('Set up');
  await expect(body).not.toContainText('passcode');
  await expect(page.getByRole('navigation', { name: 'Sections' })).toHaveCount(0);
  await expect(page.getByLabel('Description')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Entries' })).toHaveCount(0);
});

test('document title is Calculator on every screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByLabel('Confirm passcode')).toBeVisible();
  await expect(page).toHaveTitle(TITLE);

  await setup(page);
  await expect(page).toHaveTitle(TITLE);

  await unlock(page);
  await expect(page.getByLabel('Description')).toBeVisible();
  await expect(page).toHaveTitle(TITLE);

  await page.getByRole('button', { name: 'Integrity' }).click();
  await expect(page.getByRole('heading', { name: 'Integrity' })).toBeVisible();
  await expect(page).toHaveTitle(TITLE);
});

test('unlocks right after setup without a reload', async ({ page }) => {
  await setup(page);
  await unlock(page, false);
  await expect(page.getByLabel('Description')).toBeVisible();
});
