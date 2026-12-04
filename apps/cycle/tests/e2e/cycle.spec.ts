import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const PASSPHRASE = 'correct horse battery';
const TITLE = 'Weather';
const FORBIDDEN_TERMS = /cycle|period|menstrual/i;
const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve('axe-core/axe.min.js');

/** Records every request the page makes. */
function recordRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return urls;
}

/** Requests that left the origin (data: and blob: stay inside the page). */
function outsideOrigin(urls: string[], origin: string): string[] {
  return urls.filter(
    (url) => !url.startsWith(`${origin}/`) && !url.startsWith('data:') && !url.startsWith('blob:'),
  );
}

/** Holds the temperature for 800 ms to reveal the search field. */
async function reveal(page: Page): Promise<void> {
  const temperature = page.getByRole('button', { name: /Current temperature/ });
  const box = await temperature.boundingBox();
  if (box === null) throw new Error('Temperature button has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  await expect(page.getByLabel('Search for a location')).toBeVisible();
}

/** Creates the vault. Loads the page first unless it is already open. */
async function setup(page: Page, load = true): Promise<void> {
  if (load) await page.goto('/');
  await reveal(page);
  await page.getByRole('button', { name: 'Add a saved location' }).click();
  await page.getByLabel(/^Passphrase/).fill(PASSPHRASE);
  await page.getByLabel('Confirm passphrase').fill(PASSPHRASE);
  await page.getByLabel(/I understand/).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: /7-day forecast/ })).toBeVisible();
}

async function search(page: Page, text: string): Promise<void> {
  await page.getByLabel('Search for a location').fill(text);
  await page.getByRole('button', { name: 'Search' }).click();
}

async function unlock(page: Page): Promise<void> {
  await reveal(page);
  await search(page, PASSPHRASE);
  await expect(page.getByRole('heading', { name: 'Daily log' })).toBeVisible();
}

/**
 * Three primary taps within 800 ms are the Quick_Exit triple-tap, so taps in
 * the form are spaced out the way a person's would be.
 */
const TAP_GAP_MS = 900;

async function logToday(page: Page): Promise<void> {
  await page.getByLabel('Flow').selectOption('heavy');
  await page.waitForTimeout(TAP_GAP_MS);
  await page.getByRole('radio', { name: '4', exact: true }).check();
  await page.waitForTimeout(TAP_GAP_MS);
  await page.getByLabel('Cramps').check();
  await page.waitForTimeout(TAP_GAP_MS);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/Saved entry for/)).toBeVisible();
}

interface AxeResults {
  violations: Array<{ id: string; nodes: Array<{ target: unknown }> }>;
}

/** Injects axe-core from node_modules and audits the whole page, color-contrast included. */
async function axeViolations(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async () => {
    const { axe } = window as unknown as {
      axe: { run: (context: Document, options: object) => Promise<AxeResults> };
    };
    const results = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      rules: { 'color-contrast': { enabled: true } },
    });
    return results.violations.map((v) => `${v.id}: ${JSON.stringify(v.nodes.map((n) => n.target))}`);
  });
}

test('full session makes zero requests beyond its own origin', async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? '').origin;
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  // Everything after the initial load, including lazily fetched own-origin files.
  const urls = recordRequests(page);

  await setup(page, false);
  await unlock(page);
  await logToday(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: /7-day forecast/ })).toBeVisible();

  await unlock(page);
  await page.getByRole('button', { name: 'Erase everything' }).click();
  await page.getByLabel('Passphrase').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Erase everything' }).click();
  await expect(page.getByRole('heading', { name: /7-day forecast/ })).toBeVisible();

  expect(outsideOrigin(urls, origin)).toEqual([]);
  // Nothing at all, not even an own-origin file, is requested after the load.
  expect(urls.filter((u) => /^https?:/.test(u))).toEqual([]);
});

test('cold open shows only the Weather decoy', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /7-day forecast/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Daily log' })).toHaveCount(0);
  await expect(page.getByLabel('Search for a location')).toHaveCount(0);
  await expect(page.getByLabel('Flow')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Erase everything' })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(FORBIDDEN_TERMS);
});

test('wrong passphrase shows No results', async ({ page }) => {
  await setup(page);
  await reveal(page);
  await search(page, 'not the passphrase');
  await expect(page.getByText('No results')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Daily log' })).toHaveCount(0);
});

test('full flow keeps the title Weather and quick exit returns to the decoy', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(TITLE);
  await reveal(page);
  await expect(page).toHaveTitle(TITLE);

  await setup(page);
  await expect(page).toHaveTitle(TITLE);

  // Vault is locked after setup: a reload shows only the decoy.
  await page.reload();
  await expect(page.getByRole('heading', { name: /7-day forecast/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Daily log' })).toHaveCount(0);

  await unlock(page);
  await expect(page).toHaveTitle(TITLE);

  await logToday(page);
  const marker = page.getByTestId('day-marker');
  await expect(marker).toHaveCount(1);
  await expect(marker).toContainText('Heavy flow, mood 4, cramps');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: /7-day forecast/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Daily log' })).toHaveCount(0);
  await expect(page.getByTestId('day-marker')).toHaveCount(0);
  await expect(page).toHaveTitle(TITLE);
});

test('visible text never contains cycle, period or menstrual', async ({ page }) => {
  await setup(page);
  await expect(page.locator('body')).not.toContainText(FORBIDDEN_TERMS);
  await reveal(page);
  await expect(page.locator('body')).not.toContainText(FORBIDDEN_TERMS);
  await unlock(page);
  await expect(page.locator('body')).not.toContainText(FORBIDDEN_TERMS);
  await logToday(page);
  await expect(page.locator('body')).not.toContainText(FORBIDDEN_TERMS);
});

// The app's CSP forbids inline scripts, so only this test lets the harness inject axe-core.
test.describe('axe', () => {
  test.use({ bypassCSP: true });
  test('axe finds no violations (color-contrast on) on decoy, day form and calendar', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /7-day forecast/ })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);

  await setup(page);
  await reveal(page);
  expect(await axeViolations(page)).toEqual([]);

  await unlock(page);
  await logToday(page);
  await expect(page.getByTestId('day-marker')).toHaveCount(1);
  await expect(page.locator('form.day-form')).toBeVisible();
  await expect(page.locator('section.month-grid')).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
});
});
