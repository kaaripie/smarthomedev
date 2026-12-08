import { defineConfig } from '@playwright/test';
// Без ARIA error-context при падении (пишется и при trace/screenshot off): токены приглашений не попадают в отчёты.
process.env.PLAYWRIGHT_NO_COPY_PROMPT ??= '1';

const full = process.env.E2E_FULL === '1' || process.env.E2E_VISUAL === '1';

export default defineConfig({
  testDir: './tests',
  testIgnore: full ? [] : ['**/layout.spec.mjs', '**/registry-layout.spec.mjs', '**/visual-states.spec.mjs'],
  timeout: 30000,
  expect: { timeout: 7000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [
    ['list'],
    ['json', { outputFile: 'reports/results.json' }],
    ['./summary-reporter.mjs'],
  ],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    viewport: { width: 1440, height: 1000 },
    locale: 'ru-RU',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm --prefix ../frontend run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
