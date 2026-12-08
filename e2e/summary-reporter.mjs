import { mkdirSync, writeFileSync } from 'node:fs';

export default class SummaryReporter {
  counts = {};
  onTestEnd(test, result) {
    this.counts[result.status] = (this.counts[result.status] || 0) + 1;
  }
  onEnd(result) {
    mkdirSync('reports', { recursive: true });
    writeFileSync('reports/summary.txt', [
      `Source SHA: ${process.env.GITHUB_SHA || 'local-unrecorded'}`,
      `Browser run status: ${result.status}`,
      `Test counts: ${JSON.stringify(this.counts)}`,
      'Chromium only. Not a complete accessibility or visual audit.',
      'Role selector, full keyboard navigation, and concurrent operation stress tests remain outside this first suite.',
      '',
    ].join('\n'));
  }
}
