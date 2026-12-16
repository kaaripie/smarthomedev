import type { CabinetState, Row, Template } from '../types/domain.ts';
import { seed, templates } from '../domain.ts';
import { legacyKitRow, unpackStoredKitState } from './kit-lifecycle.ts';
import { configuration, projectTemplateState } from '../template-versions.ts';
import { isCreatedApartment } from '../registry/apartment-rules.ts';
import { checkServiceState, legacyServiceState } from '../shipments_service/service-seed.ts';

const clone = <T>(value: T): T => structuredClone(value);
export const objectId = 'o1';
const fail = (): never => {
  throw new Error('Некорректная схема демоданных');
};
const positive = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;
const record = (value: unknown): value is Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value)) as boolean;

function checkTemplate(
  item: unknown,
  allowedObjects: string[] = [objectId],
): asserts item is Template {
  if (
    !record(item) ||
    typeof item.id !== 'string' ||
    !item.id ||
    !allowedObjects.includes(item.obj as string) ||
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

function checkSnapshot(item: unknown, row: Row) {
  checkTemplate(item);
  if (!item.published || item.obj !== row.obj) {
    fail();
  }
}

function checkRow(row: Row, catalog: Template[], apartmentObjects: string[]) {
  if (!apartmentObjects.includes(row.obj)) {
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
      work.kind !== 'update' ||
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

/**
 * @param {object} input сохранённое или исходное состояние
 * @param {{templateContent?: object}} [options] состав опубликованных шаблонов для перехода
 *   schema 1 → 2; передаёт только initialRegistryState (новое демо / демосброс).
 */
export function migrateRegistryState(
  input: unknown,
  { templateContent }: { templateContent?: Record<string, Partial<Template>> } = {},
): CabinetState {
  const raw = clone(input) as CabinetState;
  // Р-129/Р-130: K4d – пауза K4, доработка – К3 на «Упаковке» (любая схема).
  if (record(raw) && Array.isArray(raw.rows))
    raw.rows = raw.rows.map((row) => (record(row) ? legacyKitRow(row) : row));
  const state = unpackStoredKitState(raw);
  // Р-131: заявки сервиса (К10/К11, отклонённые и отозванные) старых сохранений.
  if (record(state) && Array.isArray(state.rows)) legacyServiceState(state);
  if (
    !record(state) ||
    ![1, 2].includes(state.schema as number) ||
    !Array.isArray(state.rows) ||
    state.rows.some((row) => !record(row)) ||
    new Set(state.rows.map((row) => row.id)).size !== state.rows.length ||
    // Р-03/Р-04: удалённая квартира демо-набора помечена в deletedApartmentIds – это не порча.
    !seed.every(
      (row) =>
        state.rows.some((item) => item.id === row.id) ||
        (Array.isArray(state.deletedApartmentIds) && state.deletedApartmentIds.includes(row.id)),
    ) ||
    (state.schema === 1 && state.rows.length !== seed.length) ||
    // UC-02: сверх демо-набора допускаются только квартиры, созданные добавлением/импортом.
    state.rows.some(
      (row) => !seed.some((item) => item.id === row.id) && !isCreatedApartment(row),
    ) ||
    (state.objects !== undefined && !Array.isArray(state.objects))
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
    // Схема 1: состав шаблона приходит из templateContent; без него — только реквизиты (как прежде).
    state.templates = templates.map(
      (item) =>
        ({
          ...clone(templateContent?.[item.id] || {}),
          ...clone(item),
          obj: objectId,
          family: item.id,
          published: true,
        }) as Template,
    );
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
    (state.workSequence as number) < 0 ||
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
  // Квартиры живут только в объектах типа «квартиры» (до первого сохранения справочника объектов
  // в хранилище — только демо-объект o1). Номер уникален внутри объекта, внешний ID — глобально.
  const apartmentObjects = state.objects
    ? state.objects.filter((item) => record(item) && item.type === 'apt').map((item) => item.id)
    : [objectId];
  for (const row of state.rows) {
    checkRow(row, state.templates, apartmentObjects);
  }
  const numbers = state.rows.map((row) => JSON.stringify([row.obj, String(row.number)]));
  const externalIds = state.rows.map((row) => row.externalId).filter((value) => value != null);
  if (
    new Set(numbers).size !== numbers.length ||
    new Set(externalIds).size !== externalIds.length ||
    (state.apartmentCounter !== undefined && !Number.isSafeInteger(state.apartmentCounter)) ||
    (state.registryAudit !== undefined && !Array.isArray(state.registryAudit))
  ) {
    fail();
  }
  const jobs = state.rows.filter((row) => row.changeWork).map((row) => row.changeWork!.id);
  if (new Set(jobs).size !== jobs.length) {
    fail();
  }
  if (!checkServiceState(state)) {
    fail();
  }
  return state;
}
