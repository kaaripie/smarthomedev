// Итоговые проверки комплекта (UC-09, шаг «Проверка комплекта»).
// Чистая модель без UI и хранилища: эталон — flowFinalRows / flowFinalAllowed /
// flowFinalRequirement / flowFinalSet / flowFinalRun / flowFinalFail / flowFinalRetry /
// flowFinalClearFrom / flowFinalReady из LK v8.12 (proto.js).
//
// Модель никогда не выдаёт успешный результат сама: «Запустить» лишь фиксирует,
// что команда отправлена (с подтверждением транспорта УД), а «сработал» ставит
// только человек отдельным действием после наблюдения.

import type { EngineerCheck, ScenarioAction, ScenarioCondition } from '../types/domain.ts';
import { conflict, invalid } from './errors.ts';
import { FINAL_TEXT } from '../scenarios/texts.ts';

/** Сценарий строки в той мере, в какой его читает модель итоговых проверок. */
export interface FinalScenarioRef {
  id?: string;
  name: string;
  mode?: string;
  invalid?: boolean;
  conditions?: ScenarioCondition[];
  actions?: ScenarioAction[];
  deviceLinks?: string[];
  [extra: string]: unknown;
}

/** Идентичность строки-доказательства (scenarios/final.ts или запасная rowIdentity). */
export interface ProofIdentity {
  templateId: string | null;
  version: number | null;
  subject: string;
  fingerprint: string;
}

/** Строка итоговых проверок (flowFinalRows). */
export interface FinalCheckRow {
  key: string;
  name: string;
  description: string;
  kind: string;
  section?: string;
  scenario?: FinalScenarioRef;
  offline?: boolean;
  engineer?: boolean;
  /** Подпись галочки пункта подготовки стенда. */
  confirm?: string;
  identity?: ProofIdentity | null;
}

/** Подтверждение, запуск или провал строки: запись со ссылкой на identity. */
export interface FinalProof {
  identity?: ProofIdentity | null;
  by?: string;
  at?: string;
  [extra: string]: unknown;
}

export interface FinalRun extends FinalProof {
  requested?: boolean;
  operationId?: string | null;
  emulated?: boolean;
}

export interface FinalFailure extends FinalProof {
  detail?: string;
}

/** Результаты итоговых проверок квартиры (row.finalChecks.results). */
export interface FinalResults {
  finalCount: string | number;
  checks: Record<string, FinalProof>;
  runs: Record<string, FinalRun>;
  failures: Record<string, FinalFailure>;
  routerOff: boolean;
  [extra: string]: unknown;
}

/** Комплект в форме модели (assembly_finish/projection.finishKit или тестовый). */
export interface FinalKit {
  rows?: FinalCheckRow[];
  scenarios?: FinalScenarioRef[];
  engineerChecks?: EngineerCheck[];
  legacyIssues?: Record<string, { detail: string }> | null;
  positions?: Array<{ code: string; type?: string; [extra: string]: unknown }>;
  /** Группы устройств снимка: резервный scenarioBound раскрывает действия «группа». */
  groups?: Array<{ id: string; members: string[] }>;
  bound?: Record<string, string>;
  extras?: number;
  templateId?: string | null;
  version?: number | null;
  logicalCount?: number | null;
  isScenarioBound?: (scenario: FinalScenarioRef | undefined) => unknown;
  proofMatchesRow?: (proof: FinalProof, row: FinalCheckRow) => unknown;
  runDetail?: (scenario: FinalScenarioRef) => string;
  [extra: string]: unknown;
}

/** Контекст команды: этап активен, исполнитель и время. */
export interface FinalCtx {
  active?: boolean;
  actor?: string;
  now?: string;
}

/** Ответ транспорта УД на запуск сценария. */
export interface ScenarioDispatch {
  accepted?: boolean;
  operationId?: string | null;
  emulated?: boolean;
}

type ResultsInput = Partial<FinalResults> | null | undefined;

export const ONLINE_DESCRIPTION =
  'С интернетом: запустите из ЛК, проверьте команды, задержки и получение уведомлений из ТОГДА.';
export const OFFLINE_DESCRIPTION =
  'Без интернета выполните условия ЕСЛИ и подтвердите всю последовательность ТОГДА.';

export const MESSAGES = Object.freeze({
  COUNT_MISMATCH: 'Количество должно совпасть с составом шаблона',
  SCENARIO_NOT_RUN: 'Сначала запустите сценарий и наблюдайте результат',
  CHECK_NOT_PREPARED: 'Проверка не подготовлена',
  DETAIL_REQUIRED: 'Опишите фактический результат',
  STEP_NOT_ACTIVE: 'Этап проверки комплекта сейчас недоступен',
  PREVIOUS_ROWS_OPEN: 'Сначала подтвердите предыдущие проверки',
  ROW_FAILED: 'Проверка не пройдена: сначала устраните причину и повторите',
  ROUTER_OFF: 'Интернет отключён: онлайн-сценарии запускаются до отключения роутера',
  SCENARIO_NOT_BOUND: 'Не все устройства сценария назначены',
  ALREADY_CONFIRMED: 'Проверка уже подтверждена',
  DISPATCH_NOT_CONFIRMED: 'Команда не отправлена: нет подтверждения от умного дома',
  UNKNOWN_ROW: 'Проверка не найдена',
  REPEAT_NOT_ALLOWED:
    'Повторить итоговые проверки можно только после завершения этапа и до пломбирования',
});

export const AUDIT = Object.freeze({
  confirmed: 'Подтверждена итоговая проверка',
  unconfirmed: 'Подтверждение итоговой проверки снято',
  run: 'Отправлен запуск сценария',
  failed: 'Итоговая проверка не пройдена',
  retry: 'Начата повторная итоговая проверка',
});

export const emptyFinalResults = (): FinalResults => ({
  finalCount: '',
  checks: {},
  runs: {},
  failures: {},
  routerOff: false,
});

const isLocal = (scenario: FinalScenarioRef | undefined) => scenario?.mode === 'Локальный';
const engineerKey = (check: EngineerCheck) => check.key || 'final_engineer_' + check.id;

/** Строки итоговых проверок строго в порядке прототипа. */
export function finalCheckRows(kit: FinalKit): FinalCheckRow[] {
  if (Array.isArray(kit.rows)) return kit.rows;
  const scenarios = kit.scenarios || [];
  const engineer = kit.engineerChecks || [];
  const locals = scenarios.map((x, i) => ({ x, i })).filter((o) => isLocal(o.x));
  const offlineCustom = engineer.filter((x) => x.mode === 'offline');
  const onlineCustom = engineer.filter((x) => x.mode === 'online');
  const rows: FinalCheckRow[] = [
    {
      key: 'final_count',
      name: 'Итоговое количество',
      description:
        'Пересчитайте физические приборы, включая головы. Две клавиши или два канала одного прибора считаются как один предмет в коробке.',
      kind: 'count',
    },
  ];
  for (const [key, issue] of Object.entries(kit.legacyIssues || {})) {
    rows.push({
      key,
      name: 'Ранее зафиксированная проблема',
      description: issue.detail,
      kind: 'manual',
    });
  }
  scenarios.forEach((x, i) => {
    if (!isLocal(x)) {
      rows.push({
        key: 'final_online_' + i,
        name: x.name,
        description: ONLINE_DESCRIPTION,
        kind: 'scenario',
        section: 'online',
        scenario: x,
        offline: false,
      });
    }
  });
  for (const x of onlineCustom) {
    rows.push({
      key: engineerKey(x),
      name: x.title,
      description: x.text,
      kind: 'manual',
      section: 'online',
      engineer: true,
    });
  }
  for (const [i, step] of FINAL_TEXT.standContext.entries())
    rows.push({ ...step, kind: 'offline-context', ...(i === 0 ? { section: 'offline' } : {}) });
  if (!locals.length && !offlineCustom.length) {
    rows.push({
      key: 'final_local_plan',
      name: 'Нужен локальный перечень от инженера',
      description:
        'В шаблоне нет локальных сценариев или конкретных локальных проверок. Нельзя подтвердить неподготовленный тест.',
      kind: 'missing',
    });
  }
  for (const { x, i } of locals) {
    rows.push({
      key: 'final_offline_' + i,
      name: x.name + ' · без роутера',
      description: OFFLINE_DESCRIPTION,
      kind: 'local-scenario',
      scenario: x,
      offline: true,
    });
  }
  for (const x of offlineCustom) {
    rows.push({
      key: engineerKey(x),
      name: x.title,
      description: x.text,
      kind: 'manual',
      offline: true,
      engineer: true,
    });
  }
  rows.push({
    key: 'final_restore',
    name: 'Сеть и рабочее состояние восстановлены',
    description:
      'Роутер включён, устройства снова доступны, тестовые состояния сняты. После завершения этапа можно снимать комплект со стенда.',
    kind: 'restore',
  });
  for (const x of engineer.filter((c) => c.mode === 'additional')) {
    rows.push({
      key: engineerKey(x),
      name: x.title,
      description: x.text,
      kind: 'manual',
      section: 'additional',
      engineer: true,
    });
  }
  return rows;
}

/**
 * Коды устройств, на которые ссылается сценарий: устройства условий и действий, участники
 * групп-целей (ключ «код~канал» → код) и колонка-цель, как scenarioReferences модели сценариев.
 */
export function scenarioReferences(
  scenario: FinalScenarioRef | null | undefined,
  groups: FinalKit['groups'] = [],
) {
  const codes = new Set<string>();
  const add = (code: unknown) => {
    if (typeof code === 'string' && code) codes.add(code);
  };
  for (const item of [...(scenario?.conditions || []), ...(scenario?.actions || [])])
    add(item?.device);
  for (const action of scenario?.actions || []) {
    if (action?.kind === 'group') {
      const group = (groups || []).find((g) => g.id === action.group);
      for (const key of group?.members || []) add(String(key).split('~')[0]);
    }
    if (action?.kind === 'speaker' && action.target !== 'all') add(action.target);
  }
  return [...codes];
}

/**
 * Эталон scenarioBound: сценарий валиден, все устройства назначены, для «все колонки» — хотя бы
 * одна голова. Проекция может передать kit.isScenarioBound (модель сценариев шаблона).
 */
export function scenarioBound(kit: FinalKit, scenario: FinalScenarioRef | undefined) {
  if (typeof kit.isScenarioBound === 'function') return Boolean(kit.isScenarioBound(scenario));
  if (!scenario || scenario.invalid) return false;
  const bound = kit.bound || {};
  // Цель «группа» без группы в снимке не проверить – сценарий не готов (как scenarioErrors модели).
  const groupIds = new Set((kit.groups || []).map((g) => g.id));
  if ((scenario.actions || []).some((x) => x.kind === 'group' && !groupIds.has(x.group as string)))
    return false;
  if (!scenarioReferences(scenario, kit.groups).every((code) => Boolean(bound[code]))) return false;
  const needsSpeaker = (scenario.actions || []).some(
    (x) => x.kind === 'speaker' && x.target === 'all',
  );
  if (!needsSpeaker) return true;
  return (kit.positions || []).some(
    (p) => String(p.type || '').startsWith('head') && bound[p.code],
  );
}

const physicalPositions = (kit: FinalKit) => kit.positions || [];

/** Все пункты подготовки стенда (интернет отключён, питание перезапущено) отмечены. */
const standReady = (results: FinalResults) =>
  FINAL_TEXT.standContext.every((step) => Boolean(results.checks[step.key]));

/** Предусловие подтверждения строки (flowFinalRequirement). */
export function finalRequirement(kit: FinalKit, results: FinalResults, row: FinalCheckRow) {
  if (row.offline && !standReady(results)) return false;
  if (row.kind === 'missing') return false;
  if (row.kind === 'count') {
    const n = String(results.finalCount ?? '').trim();
    const ids = physicalPositions(kit).map((p) => (kit.bound || {})[p.code]);
    return (
      /^\d+$/.test(n) &&
      Number(n) === physicalPositions(kit).length &&
      ids.every(Boolean) &&
      new Set(ids).size === ids.length &&
      !(kit.extras || 0)
    );
  }
  if (row.kind === 'scenario') {
    const run = results.runs?.[row.key];
    return Boolean(run && run.requested && scenarioBound(kit, row.scenario));
  }
  if (row.kind === 'local-scenario') {
    return Boolean(
      standReady(results) &&
        scenarioBound(kit, row.scenario) &&
        // Без сценария scenarioBound выше уже ложно.
        (row.scenario!.conditions || []).length,
    );
  }
  return true;
}

/** FNV-1a 32 бит (как в scenarios/final.ts) — только для запасной идентичности строки. */
function fnv(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Идентичность строки-доказательства UC-09. Основной источник — row.identity из
 * scenarios/final.ts ({templateId, version, subject, fingerprint}); пока его нет — запасной
 * вариант по смысловому содержимому строки. Индекс в ключе (final_online_i) не идентичность.
 */
export function rowIdentity(kit: FinalKit, row: FinalCheckRow): ProofIdentity {
  if (row.identity && typeof row.identity === 'object') return row.identity;
  const meaning = {
    name: row.name,
    description: row.description,
    kind: row.kind,
    scenario: row.scenario
      ? {
          id: row.scenario.id ?? null,
          name: row.scenario.name,
          conditions: row.scenario.conditions || [],
          actions: row.scenario.actions || [],
          deviceLinks: row.scenario.deviceLinks || null,
        }
      : null,
  };
  return {
    templateId: kit.templateId ?? null,
    version: kit.version ?? null,
    subject: row.scenario?.id ? 'scenario:' + row.scenario.id : row.key,
    fingerprint: fnv(JSON.stringify(meaning)),
  };
}

const sameIdentity = (a: ProofIdentity, b: ProofIdentity) =>
  Boolean(a && b) &&
  a.templateId === b.templateId &&
  a.version === b.version &&
  a.subject === b.subject &&
  a.fingerprint === b.fingerprint;

/** Доказательство действительно только для той же строки (proofMatchesRow). Без identity — нет. */
export function proofMatchesRow(
  kit: FinalKit,
  proof: FinalProof | null | undefined,
  row: FinalCheckRow,
) {
  if (!proof || !proof.identity) return false;
  if (typeof kit.proofMatchesRow === 'function') return Boolean(kit.proofMatchesRow(proof, row));
  return sameIdentity(proof.identity, rowIdentity(kit, row));
}

/**
 * Сверка сохранённых результатов с текущими строками: первая строка с чужим/старым
 * доказательством и все последующие считаются неподтверждёнными (flowFinalClearFrom).
 * Чужие запуски и несоответствия удаляются. Возвращает новый объект.
 */
export function reconcileFinalResults(kit: FinalKit, input: ResultsInput): FinalResults {
  const results: FinalResults = { ...emptyFinalResults(), ...clone(input || {}) };
  results.checks ||= {};
  results.runs ||= {};
  results.failures ||= {};
  const rows = finalCheckRows(kit);
  const keys = new Set(rows.map((r) => r.key));
  for (const bag of [results.checks, results.runs, results.failures] as Record<string, unknown>[]) {
    for (const key of Object.keys(bag)) if (!keys.has(key)) delete bag[key];
  }
  for (const row of rows) {
    if (results.failures[row.key] && !proofMatchesRow(kit, results.failures[row.key], row))
      delete results.failures[row.key];
    if (results.runs[row.key] && !proofMatchesRow(kit, results.runs[row.key], row))
      delete results.runs[row.key];
  }
  const broken = rows.findIndex(
    (row) => results.checks[row.key] && !proofMatchesRow(kit, results.checks[row.key], row),
  );
  if (broken >= 0) clearFrom(kit, results, rows[broken].key);
  return results;
}

const rowIndex = (rows: FinalCheckRow[], key: string) => rows.findIndex((r) => r.key === key);

/** Строку можно трогать: этап активен и все предыдущие строки подтверждены (flowFinalAllowed). */
export function finalAllowed(kit: FinalKit, results: FinalResults, key: string, active: unknown) {
  const rows = finalCheckRows(kit);
  const i = rowIndex(rows, key);
  return i >= 0 && Boolean(active) && rows.slice(0, i).every((r) => results.checks[r.key]);
}

/** Этап готов: все строки подтверждены, требования выполнены, нет провалов (flowFinalReady). */
export function finalReady(kit: FinalKit, results: FinalResults) {
  return (
    finalCheckRows(kit).every((r) => results.checks[r.key] && finalRequirement(kit, results, r)) &&
    !Object.keys(results.failures || {}).length
  );
}

/** Представление для UI/API: строки со статусами, счётчик «Подтверждено X из N». */
export function finalChecksView(kit: FinalKit, results: FinalResults, active: unknown) {
  const rows = finalCheckRows(kit);
  const view = rows.map((row, index) => ({
    ...row,
    number: index + 1,
    checked: Boolean(results.checks[row.key]),
    confirmation: results.checks[row.key] || null,
    run: results.runs?.[row.key] || null,
    failure: results.failures?.[row.key] || null,
    allowed: finalAllowed(kit, results, row.key, active),
    requirementMet: finalRequirement(kit, results, row),
  }));
  return {
    rows: view,
    confirmed: view.filter((r) => r.checked).length,
    total: view.length,
    routerOff: Boolean(results.routerOff),
    finalCount: results.finalCount ?? '',
    noScenarios: !(kit.scenarios || []).length,
    noOnlineScenarios: !(kit.scenarios || []).some((x) => !isLocal(x)),
    ready: finalReady(kit, results),
  };
}

const clone = <T>(value: T): T => structuredClone(value);

function clearFrom(kit: FinalKit, results: FinalResults, key: string) {
  const rows = finalCheckRows(kit);
  const i = rowIndex(rows, key);
  if (i < 0) return;
  for (const row of rows.slice(i)) {
    delete results.checks[row.key];
    delete results.runs[row.key];
  }
  if (i === 0) results.routerOff = false;
  if (rows.slice(i).some((r) => r.key === 'final_router_off')) results.routerOff = false;
}

function requireRow(kit: FinalKit, key: string) {
  const row = finalCheckRows(kit).find((r) => r.key === key);
  if (!row) throw invalid('UNKNOWN_ROW', MESSAGES.UNKNOWN_ROW, { key });
  return row;
}

function requireAllowed(kit: FinalKit, results: FinalResults, key: string, ctx: FinalCtx) {
  if (!ctx.active) throw conflict('STEP_NOT_ACTIVE', MESSAGES.STEP_NOT_ACTIVE);
  if (!finalAllowed(kit, results, key, true)) {
    throw conflict('PREVIOUS_ROWS_OPEN', MESSAGES.PREVIOUS_ROWS_OPEN, { key });
  }
}

const stamp = (ctx: FinalCtx) => ({ by: ctx.actor, at: ctx.now });

/** Ввод фактического количества на стенде. */
export function setFinalCount(kit: FinalKit, input: FinalResults, value: unknown, ctx: FinalCtx) {
  if (!ctx.active) throw conflict('STEP_NOT_ACTIVE', MESSAGES.STEP_NOT_ACTIVE);
  const results = clone(input);
  results.finalCount = String(value ?? '');
  return { results, record: null };
}

/**
 * Фиксация отправки сценария. dispatch — ответ транспорта УД
 * ({ accepted: true, operationId }). Без подтверждённой отправки ничего не пишется.
 */
export function recordScenarioRun(
  kit: FinalKit,
  input: FinalResults,
  key: string,
  ctx: FinalCtx,
  dispatch: ScenarioDispatch | null | undefined,
) {
  const row = requireRow(kit, key);
  if (row.kind !== 'scenario') throw conflict('CHECK_NOT_PREPARED', MESSAGES.CHECK_NOT_PREPARED);
  requireAllowed(kit, input, key, ctx);
  if (input.routerOff) throw conflict('ROUTER_OFF', MESSAGES.ROUTER_OFF);
  if (input.checks[key]) throw conflict('ALREADY_CONFIRMED', MESSAGES.ALREADY_CONFIRMED);
  if (input.failures?.[key]) throw conflict('ROW_FAILED', MESSAGES.ROW_FAILED);
  if (!scenarioBound(kit, row.scenario))
    throw conflict('SCENARIO_NOT_BOUND', MESSAGES.SCENARIO_NOT_BOUND);
  if (!dispatch || dispatch.accepted !== true) {
    throw conflict('DISPATCH_NOT_CONFIRMED', MESSAGES.DISPATCH_NOT_CONFIRMED);
  }
  const results = clone(input);
  results.runs[key] = {
    requested: true,
    at: ctx.now,
    by: ctx.actor,
    operationId: dispatch.operationId || null,
    emulated: dispatch.emulated === true,
    identity: rowIdentity(kit, row),
    scenario: clone(row.scenario),
    instanceIds: clone(kit.bound || {}),
  };
  return {
    results,
    record: {
      key: key + 'run',
      text: AUDIT.run,
      // Строка вида scenario всегда несёт сценарий (finalCheckRows).
      detail: kit.runDetail ? kit.runDetail(row.scenario!) : row.scenario!.name,
      ...stamp(ctx),
    },
  };
}

/** Подтвердить или снять строку (flowFinalSet). Снятие очищает эту и все следующие строки. */
export function setFinalCheck(
  kit: FinalKit,
  input: FinalResults,
  key: string,
  value: unknown,
  ctx: FinalCtx,
) {
  const row = requireRow(kit, key);
  requireAllowed(kit, input, key, ctx);
  if (input.failures?.[key]) throw conflict('ROW_FAILED', MESSAGES.ROW_FAILED);
  if (value && !finalRequirement(kit, input, row)) {
    if (row.kind === 'count') throw conflict('COUNT_MISMATCH', MESSAGES.COUNT_MISMATCH);
    if (row.kind === 'scenario') throw conflict('SCENARIO_NOT_RUN', MESSAGES.SCENARIO_NOT_RUN);
    throw conflict('CHECK_NOT_PREPARED', MESSAGES.CHECK_NOT_PREPARED);
  }
  const results = clone(input);
  if (!value) clearFrom(kit, results, key);
  if (value) {
    const proof: {
      configuration: unknown;
      count?: unknown;
      scenario?: FinalScenarioRef;
      method?: string;
    } = {
      configuration: {
        template: kit.templateId ?? null,
        version: kit.version ?? null,
        instances: clone(kit.bound || {}),
      },
    };
    if (row.kind === 'count') {
      proof.count = {
        physicalPlanned: physicalPositions(kit).length,
        physicalObserved: Number(results.finalCount),
        logicalExpected: kit.logicalCount ?? null,
      };
    }
    if (row.scenario) {
      proof.scenario = clone(row.scenario);
      if (row.kind === 'local-scenario')
        proof.method = 'Ручное подтверждение голосового запуска без интернета';
    }
    results.checks[key] = { ...stamp(ctx), identity: rowIdentity(kit, row), proof };
  } else {
    delete results.checks[key];
  }
  if (key === 'final_router_off') results.routerOff = Boolean(value);
  if (key === 'final_restore' && value) results.routerOff = false;
  const detail = row.name + (row.kind === 'count' ? ' · ' + results.finalCount + ' устройств' : '');
  return {
    results,
    record: { key, text: value ? AUDIT.confirmed : AUDIT.unconfirmed, detail, ...stamp(ctx) },
  };
}

/** «Не соответствует» → «Зафиксировать» (flowFinalFail). */
export function failFinalCheck(
  kit: FinalKit,
  input: FinalResults,
  key: string,
  detail: unknown,
  ctx: FinalCtx,
) {
  const row = requireRow(kit, key);
  requireAllowed(kit, input, key, ctx);
  const text = String(detail ?? '').trim();
  if (!text) throw invalid('DETAIL_REQUIRED', MESSAGES.DETAIL_REQUIRED);
  const results = clone(input);
  clearFrom(kit, results, key);
  results.failures[key] = { detail: text, identity: rowIdentity(kit, row), ...stamp(ctx) };
  return {
    results,
    record: { key: key + 'failed', text: AUDIT.failed, detail: text, ...stamp(ctx) },
  };
}

/** «Причина устранена — повторить» (flowFinalRetry). */
export function retryFinalCheck(kit: FinalKit, input: FinalResults, key: string, ctx: FinalCtx) {
  requireRow(kit, key);
  requireAllowed(kit, input, key, ctx);
  if (!input.failures?.[key]) throw conflict('CHECK_NOT_PREPARED', MESSAGES.CHECK_NOT_PREPARED);
  const results = clone(input);
  delete results.failures[key];
  clearFrom(kit, results, key);
  return { results, record: { key: key + 'retry', text: AUDIT.retry, detail: key, ...stamp(ctx) } };
}

/**
 * «Повторить итоговые проверки» → «Снять результаты и повторить» (flowCommitRepeatTests).
 * Снимает все итоговые результаты; упаковку вызывающая сторона сбрасывает через packing.invalidatePacking.
 */
export function repeatFinalChecks(
  ctx: unknown,
  { testsDone, sealed, canWork }: { testsDone?: unknown; sealed?: unknown; canWork?: unknown },
) {
  if (!canWork || sealed || !testsDone)
    throw conflict('REPEAT_NOT_ALLOWED', MESSAGES.REPEAT_NOT_ALLOWED);
  return { results: emptyFinalResults(), invalidatePacking: true, record: null };
}
