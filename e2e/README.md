# Isolated browser verification

This directory is reserved for browser tests of the SDDS prototype.
It does not change application dependencies, the default seed, main, or Pages.

## Stage 1: generate a reviewable lock

The SDDS E2E lock preparation workflow runs on a matching push to
feat/sdds-prototype. It creates a candidate package-lock.json using npm,
validates npm ci without lifecycle scripts, and uploads sdds-e2e-lock-review.
This preparation does not install a browser or execute UI tests.

Download and extract the artifact locally. Share package-lock.json,
dependency-tree.txt, summary.txt, and source-revision.txt as separate files.
Do not rename the candidate lock or copy it over an existing frontend or
tooling lock. Review and commit it under e2e before enabling browser tests.
After that commit, disable or remove this one-time preparation workflow.

## Stage 2: browser suite to implement after lock review

Use Chromium against the built application, isolated browser contexts,
and synthetic localStorage fixtures. Build fixtures from
initialRegistryState(), preserving all seed row IDs required by migration.
Add a published successor of t1; do not modify the production seed.
Do not reseed localStorage on reload, because persistence must be tested.

Acceptance scenarios:

- Engineer decision form renders for a pending published version.
- Keeping the old version requires a nonblank reason and persists on reload.
- Preview does not persist; confirmation is a separate action.
- Applying a version creates assembly, rework, or service as appropriate.
- Actual snapshot, template ID, version, sealed and shipped flags stay unchanged.
- Service remains pending developer confirmation, not executed or approved.
- Editing, cancellation and context changes invalidate the old preview.
- Revision conflict and storage write failure do not report success or persist.
- Other roles have no engineer decision controls.
- Main decision path works by keyboard; retain screenshots for visual review.

Reports must identify the exact tested commit and distinguish infrastructure
failure from an assertion failure. Export summary.txt, results.json and PNG
screenshots separately; retain traces on failure. A passing run is not a full
manual accessibility audit or a cross-browser certification.
