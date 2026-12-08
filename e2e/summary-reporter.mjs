import { mkdirSync, writeFileSync } from 'node:fs';

export default class SummaryReporter {
  counts = {};
  onTestEnd(test, result) {
    this.counts[result.status] = (this.counts[result.status] || 0) + 1;
  }
  onEnd(result) {
    const mode = process.env.E2E_VISUAL === '1' ? 'visual' : process.env.E2E_FULL === '1' ? 'full' : 'business';
    mkdirSync('reports', { recursive: true });
    writeFileSync('reports/summary.txt', [
      `Source SHA: ${process.env.GITHUB_SHA || 'local-unrecorded'}`,
      `Suite mode: ${mode}`,
      `Browser run status: ${result.status}`,
      `Test counts: ${JSON.stringify(this.counts)}`,
      `Successful screenshots: ${mode === 'visual' ? '6 targeted captures planned' : 'disabled'}`,
      'Failure screenshots and traces are retained. Chromium only; not a complete accessibility or visual audit.',
      'Demo identity only; no authentication or cross-client concurrency guarantee.',
      '',
    ].join('\n'));
  }
}
