// HTTP-сборка кабинета (VITE_API_MODE=http) против контрактного стенда API ЛК (stands/).
// Стенд – эмулятор ЛК за HTTP-контрактом, не сервер ЛК и не УД.
import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Без ARIA error-context при падении (пишется и при trace/screenshot off): токены приглашений не попадают в отчёты.
process.env.PLAYWRIGHT_NO_COPY_PROMPT ??= '1';

const port = Number(process.env.E2E_HTTP_PORT || 4180);
const dist = join(tmpdir(), `lk-http-dist-${port}`);

export default defineConfig({
  testDir: './http-tests',
  timeout: 30000,
  expect: { timeout: 7000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
  outputDir: 'test-results/http',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: 'chromium',
    viewport: { width: 1440, height: 1000 },
    locale: 'ru-RU',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command:
      `cd ../frontend && VITE_API_MODE=http npx vite build --logLevel error --outDir ${dist} --emptyOutDir` +
      ` && cd ../e2e && node stands/cabinet-http-stand.mjs ${dist} ${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 120000,
  },
});
