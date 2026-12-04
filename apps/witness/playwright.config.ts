import { defineConfig } from '@playwright/test';

const PORT = 4173;

// Runs against the built app (dist), served by vite preview. `npm run e2e` builds first.
export default defineConfig({
  testDir: './tests/e2e',
  // Real PBKDF2 iteration counts make setup and unlock slow.
  timeout: 180_000,
  expect: { timeout: 60_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    actionTimeout: 60_000,
  },
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
