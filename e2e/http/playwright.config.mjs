import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  testMatch: 'combined.spec.mjs',
  workers: 1,
  forbidOnly: true,
  use: { browserName: 'chromium', viewport: { width: 1440, height: 1000 }, locale: 'ru-RU' },
  outputDir: '../test-results/http-combined',
});
