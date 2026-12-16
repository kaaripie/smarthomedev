# Isolated Chromium verification

> Устарел частично. Действующие продуктовые правила – [docs/product](../docs/product/README.md). Удаление – после согласования заказчика.

The reviewed npm lock is committed here. Existing frontend and tooling locks
are unchanged. The one-time lock preparation workflow is retired.

SDDS browser checks runs automatically on pushes to feat/sdds-prototype.
It installs locked dependencies, runs all frontend Node test files, builds
the application, installs Chromium and tests the built Vite preview.
No Pages deployment or main modification is involved.

## Local execution

From the repository root, with Node 22:

```sh
npm ci --prefix frontend
npm ci --prefix e2e --ignore-scripts
npm --prefix frontend run build
cd e2e
./node_modules/.bin/playwright install --with-deps chromium
npm test
```

## Evidence

Download sdds-e2e-results from the run for the tested commit. Extract locally
and share reports/summary.txt, reports/results.json, and
reports/source-revision.txt as separate attachments. Include screen.png from
each failed test directory and reports/browser.log when needed. Traces are
retained for failures. The workflow summary distinguishes missing browser
reports from a completed test run. A local run has an unrecorded source SHA.

## Scope

Ten tests cover keep validation and persistence; apply for assembly and service
(no rework, Р-130); unchanged actual configuration; editing, cancellation, closing
details and choice-switch invalidation; stale revision; storage failure;
and no engineer decision actions for a resident apartment.

Fixtures clone initialRegistryState and preserve the complete seed ID set.
They add a published successor of t1 and align a5 to that template family.
Each test gets its own browser context. Reload does not reseed storage.
The production seed and application source are not modified.

Not yet covered by this suite: switching among non-engineer roles, full
keyboard navigation and focus visibility, interleaving mass assignment with
decisions, visual acceptance, or other browsers. Do not mark the entire UI
acceptance matrix complete from this first run. Screenshots are captured
after every test for review; they are not automatic visual assertions.
