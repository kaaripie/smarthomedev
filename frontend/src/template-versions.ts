import type { CabinetState, Role, Row, ServiceRequest, Template } from './types/domain.ts';
import { engineerCapable } from './users_object/rules.ts';

/**
 * Р-133: назначается шаблон, а не версия. Квартира до начала сборки (К1, К2) сама идёт за
 * последней опубликованной версией; при «Начать работу» версия фиксируется снимком и дальше
 * не меняется – решений по версии («Обновить» / «Оставить как было») и работ по обновлению нет.
 */
export const templateStates: Record<string, string> = {
  none: 'Не назначен',
  applied: 'Применён',
  frozen: 'Зафиксирован у жителя',
};

const clone = <T>(value: T): T => structuredClone(value);

export function configuration(row: Row, templates: Template[]) {
  const current =
    row.snapshot || templates.find((item) => item.id === row.tpl && item.version === row.version);
  return current?.published === true &&
    current.obj === row.obj &&
    current.id === row.tpl &&
    current.version === row.version
    ? current
    : null;
}

export function latestPublishedVersion(templates: Template[], obj: string, family: string) {
  return templates
    .filter((item) => item.published === true && item.obj === obj && item.family === family)
    .reduce<Template | null>(
      (latest, item) => (!latest || item.version > latest.version ? item : latest),
      null,
    );
}

export function projectTemplateState(row: Row, templates: Template[]) {
  const current = configuration(row, templates);
  const key = !current ? 'none' : row.resident ? 'frozen' : 'applied';
  return { key, label: templateStates[key], version: current?.version ?? null };
}

/** proto `hasBegun(a)` дословно. */
export function hasBegun(row: Row) {
  return Boolean(
    row.started ||
      row.sealed ||
      row.shipped ||
      Object.keys(row.bound || {}).length ||
      Object.keys(row.workflow?.steps || {}).length,
  );
}

const closedService = ['Закрыто', 'Отозвано', 'Завершена', 'Отклонена', 'Отозвана', 'Отменена'];

/**
 * proto `serviceFor(a)`: открытая заявка этой квартиры в журнале state.services. В модели
 * кабинета то же представлено флагом/объектом row.service.
 */
export function serviceOpenFor(row: Row, services: ServiceRequest[] = []) {
  // Журнал читается всегда (как serviceFor); проекция строки – дополнительный признак.
  const ledger = (Array.isArray(services) ? services : []).some(
    (item) => item?.apt === row.id && !closedService.includes(item.status),
  );
  if (ledger) return true;
  if (row.service && typeof row.service === 'object')
    return !closedService.includes(row.service.status as string);
  return Boolean(row.service);
}

/**
 * Р-133: автообновление до начала сборки – не у жителя, сборка не начата (!hasBegun), нет
 * открытого сервиса (журнал, строка или workCase). Начатые комплекты остаются на своей версии.
 */
export function mayAutoUpdate(row: Row, services: ServiceRequest[] = []) {
  const caseOpen = Boolean(row.workCase && !closedService.includes(row.workCase.status as string));
  return !row.resident && !hasBegun(row) && !serviceOpenFor(row, services) && !caseOpen;
}

/** proto `assignConfig(a, t, false)`. */
export function assignUnstarted(row: Row, t: Template) {
  row.tpl = t.id;
  row.version = t.version;
  row.snapshot = clone(t);
  delete row.snapshot.revision;
  delete row.workflow;
  row.bound = {};
  row.checks = {};
  row.physicalIdentities = {};
  row.started = false;
  row.paused = false;
  row.sealed = false;
}

/**
 * proto `syncUnstartedConfigurations`, ограниченный объектом и семейством выпуска:
 * чужие объекты и семейства не трогаются.
 */
export function synchronizeUnstarted(
  state: CabinetState,
  { objectId, family }: { objectId: unknown; family: unknown },
) {
  if (typeof objectId !== 'string' || typeof family !== 'string')
    throw new Error('Не указан объект или семейство');
  const next = clone(state);
  for (const row of next.rows) {
    if (row.obj !== objectId) continue;
    const current = configuration(row, next.templates);
    if (!current || current.family !== family || !mayAutoUpdate(row, next.services)) continue;
    const latest = latestPublishedVersion(next.templates, row.obj, current.family);
    if (!latest || latest.version <= current.version) continue;
    assignUnstarted(row, latest);
  }
  return next;
}

function authorize(role: Role, roles?: readonly Role[]) {
  if (!engineerCapable({ role, roles })) throw new Error('Публикация доступна только инженеру');
}

export function publishVersion(
  state: CabinetState,
  { role, templateId }: { role: Role; templateId: string },
) {
  authorize(role);
  const next = clone(state);
  const draft = next.templates.find((item) => item.id === templateId);
  if (!draft || draft.published !== false) throw new Error('Выберите черновик');
  if (!draft.obj || !draft.family || !Number.isSafeInteger(draft.version) || draft.version < 1)
    throw new Error('Некорректная версия');
  const latest = latestPublishedVersion(next.templates, draft.obj, draft.family);
  if (latest && draft.version <= latest.version) throw new Error('Версия должна возрастать');
  draft.published = true;
  return synchronizeUnstarted(next, { objectId: draft.obj, family: draft.family });
}
