import { seed, templates } from '../domain.mjs';
import { configuration, projectTemplateState } from '../template-versions.mjs';

const clone = (value) => structuredClone(value);
const objectId = 'o1';
const fail = () => {
  throw new Error('Некорректная схема демоданных');
};
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);

function checkTemplate(item, allowedObjects = [objectId]) {
  if (
    !record(item) ||
    typeof item.id !== 'string' ||
    !item.id ||
    !allowedObjects.includes(item.obj) ||
    typeof item.family !== 'string' ||
    !item.family ||
    typeof item.name !== 'string' ||
    !item.name.trim() ||
    !positive(item.version) ||
    typeof item.published !== 'boolean'
  ) {
    fail();
  }
}

function checkSnapshot(item, row) {
  checkTemplate(item);
  if (!item.published || item.obj !== row.obj) {
    fail();
  }
}

function checkRow(row, catalog) {
  if (row.obj !== objectId) {
    fail();
  }
  if (row.tpl) {
    if (!configuration(row, catalog)) {
      fail();
    }
  } else if (row.version != null || row.snapshot != null) {
    fail();
  }
  if (row.snapshot != null) {
    checkSnapshot(row.snapshot, row);
  }
  if (row.versionDecisions != null) {
    if (!Array.isArray(row.versionDecisions)) {
      fail();
    }
    for (const decision of row.versionDecisions) {
      if (
        !record(decision) ||
        typeof decision.family !== 'string' ||
        !decision.family ||
        !positive(decision.version) ||
        !['apply', 'keep'].includes(decision.choice) ||
        typeof decision.reason !== 'string' ||
        (decision.choice === 'keep' && !decision.reason.trim())
      ) {
        fail();
      }
    }
  }
  if (row.changeWork != null) {
    const work = row.changeWork;
    if (
      !record(work) ||
      typeof work.id !== 'string' ||
      !work.id ||
      !['update', 'replace'].includes(work.kind) ||
      typeof work.status !== 'string' ||
      !work.status.trim()
    ) {
      fail();
    }
    checkSnapshot(work.source, row);
    checkSnapshot(work.target, row);
    if (work.nextTarget != null) {
      const target = work.nextTarget.template;
      checkSnapshot(target, row);
      if (target.family !== work.target.family || target.version <= work.target.version) {
        fail();
      }
    }
  }
  projectTemplateState(row, catalog);
}

export function migrateRegistryState(input) {
  const state = clone(input);
  if (
    !record(state) ||
    ![1, 2].includes(state.schema) ||
    !Array.isArray(state.rows) ||
    state.rows.length !== seed.length ||
    state.rows.some((row) => !record(row)) ||
    new Set(state.rows.map((row) => row.id)).size !== seed.length ||
    !seed.every((row) => state.rows.some((item) => item.id === row.id))
  ) {
    fail();
  }
  if (state.schema === 1) {
    if (state.templates !== undefined || state.workSequence !== undefined) {
      fail();
    }
    if (state.revision === undefined) {
      state.revision = 0;
    }
    state.templates = templates.map((item) => ({
      ...clone(item),
      obj: objectId,
      family: item.id,
      published: true,
    }));
    state.workSequence = 0;
    for (const row of state.rows) {
      row.obj ??= objectId;
      if (row.tpl && row.snapshot == null) {
        const assigned = state.templates.find(
          (item) => item.id === row.tpl && item.version === row.version,
        );
        if (!assigned) {
          fail();
        }
        row.snapshot = clone(assigned);
      }
    }
    state.schema = 2;
  }
  if (
    !Number.isSafeInteger(state.revision) ||
    state.revision < 0 ||
    !Number.isSafeInteger(state.workSequence) ||
    state.workSequence < 0 ||
    !Array.isArray(state.templates)
  ) {
    fail();
  }
  for (const item of state.templates) {
    checkTemplate(item, state.objects?.map((object) => object.id) || [objectId]);
  }
  const ids = state.templates.map((item) => item.id);
  const releases = state.templates
    .filter((item) => item.published)
    .map((item) => JSON.stringify([item.obj, item.family, item.version]));
  if (new Set(ids).size !== ids.length || new Set(releases).size !== releases.length) {
    fail();
  }
  for (const row of state.rows) {
    checkRow(row, state.templates);
  }
  const jobs = state.rows.filter((row) => row.changeWork).map((row) => row.changeWork.id);
  if (new Set(jobs).size !== jobs.length) {
    fail();
  }
  return state;
}

export function initialRegistryState() {
  return migrateRegistryState({ schema: 1, revision: 0, rows: seed });
}
