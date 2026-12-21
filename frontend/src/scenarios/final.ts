// Стык UC-09 «Проверка комплекта на стенде» со сценариями и проверками инженера.
// Перенос из прототипа v8.12: flowFinalRows (состав и порядок строк), scenarioBound,
// данные журнала запуска. Состояние прохождения (checks, finalRuns, failures, routerOff)
// и сама отправка запуска — зона assembly_finish; запуск сценария в УД здесь не реализуется:
// в контракте HoReCa нет ручки запуска сценария.

import type { EngineerCheck, ScenarioAction, ScenarioInput, Template } from '../types/domain.ts';
import { engineerChecks } from './checks.ts';
import type { NormalizedScenario, ScenarioModel, ScenarioTemplate } from './model.ts';
import { FINAL_TEXT, MODE } from './texts.ts';

/** Шаблон квартиры в той мере, в какой его читает итоговая проверка. */
export type FinalTemplate = ScenarioTemplate &
  Partial<Pick<Template, 'id' | 'version' | 'engineerChecks' | 'offlineChecks' | 'extra'>>;

/** Идентичность строки UC-09 (row.identity). */
export interface FinalRowIdentity {
  templateId: string;
  version: number | null;
  subject: string;
  fingerprint: string;
}

/** Строка итоговой проверки до identity. */
export interface FinalRowDraft {
  key: string;
  name: string;
  description: string;
  kind: string;
  section?: string;
  scenario?: NormalizedScenario;
  offline?: boolean;
  engineer?: boolean;
  checkId?: string;
  checkMode?: string;
  /** Подпись галочки пункта подготовки стенда. */
  confirm?: string;
}

export interface FinalRow extends FinalRowDraft {
  identity: FinalRowIdentity;
}

/** Привязки код позиции → id экземпляра. */
type BoundMap = Record<string, string> | null | undefined;

const engineerKey = (x: EngineerCheck) => x.key || 'final_engineer_' + x.id;

/** FNV-1a 32-бит, hex из 8 символов. Детерминирован и не зависит от среды. */
export function fnv1a(text: string) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Отпечаток смысла сценария: имя, условия, связи И/ИЛИ, шаги ТОГДА (после нормализации). */
export const scenarioFingerprint = (
  sc: Pick<NormalizedScenario, 'name' | 'conditions' | 'deviceLinks' | 'actions'>,
) =>
  fnv1a(
    JSON.stringify({
      name: sc.name,
      conditions: sc.conditions,
      deviceLinks: sc.deviceLinks,
      actions: sc.actions,
    }),
  );
const checkFingerprint = (x: { title: string; text: string; mode?: string }) =>
  fnv1a(JSON.stringify({ title: x.title, text: x.text, mode: x.mode }));

/**
 * Идентичность строки UC-09 для доказательств. row.key (по индексу) — только отображение;
 * подтверждение действительно, пока совпадают шаблон, версия, субъект и отпечаток содержимого.
 */
function withIdentity(t: FinalTemplate, row: FinalRowDraft): FinalRow {
  const subject = row.scenario
    ? 'scenario:' + row.scenario.id
    : row.engineer
      ? 'check:' + (row.checkId || row.key)
      : row.key;
  const fingerprint = row.scenario
    ? scenarioFingerprint(row.scenario)
    : row.engineer
      ? checkFingerprint({ title: row.name, text: row.description, mode: row.checkMode })
      : fnv1a(JSON.stringify({ name: row.name, description: row.description }));
  return {
    ...row,
    identity: { templateId: String(t.id ?? ''), version: t.version ?? null, subject, fingerprint },
  };
}

/** Строковая форма identity: 'v8:<templateId>@<version>:<subject>:<fingerprint>'. */
export const identityKey = (row: FinalRow) => {
  const x = row.identity;
  return 'v8:' + x.templateId + '@' + x.version + ':' + x.subject + ':' + x.fingerprint;
};

/** Доказательство относится к этой строке: identity совпадает полностью. Без identity — нет. */
type IdentityLike = Record<keyof FinalRowIdentity, unknown>;

export function proofMatchesRow(
  proof: { identity?: IdentityLike | null } | null | undefined,
  row: { identity?: IdentityLike | null } | null | undefined,
) {
  const a = proof?.identity;
  const b = row?.identity;
  return (
    !!a &&
    !!b &&
    a.templateId === b.templateId &&
    a.version === b.version &&
    a.subject === b.subject &&
    a.fingerprint === b.fingerprint
  );
}

/**
 * Строки итоговой проверки в порядке прототипа.
 * Ключи сценарных строк — по индексу сценария (final_online_i / final_offline_i), как в эталоне,
 * только для отображения; доказательства сверяются по row.identity (proofMatchesRow).
 * @param m модель сценариев (createScenarioModel)
 * @param t опубликованная версия шаблона квартиры (cfg(a))
 * @param options.legacyIssues finalLegacyIssues из состояния прохождения квартиры
 */
export function finalRows(
  m: ScenarioModel,
  t: FinalTemplate,
  { legacyIssues = {} }: { legacyIssues?: Record<string, { detail: string }> | null } = {},
) {
  const sc = (t.scenarios || []).map((x) => m.normalizeScenarioData(x, t));
  const locals = sc.map((x, i) => ({ x, i })).filter((o) => o.x.mode === MODE.LOCAL);
  const checks = engineerChecks(t);
  const custom = checks.filter((x) => x.mode === 'offline');
  const onlineCustom = checks.filter((x) => x.mode === 'online');
  const rows: FinalRowDraft[] = [{ key: 'final_count', ...FINAL_TEXT.count, kind: 'count' }];
  for (const [key, f] of Object.entries(legacyIssues || {}))
    rows.push({ key, name: FINAL_TEXT.legacyIssue, description: f.detail, kind: 'manual' });
  for (const [i, x] of sc.entries())
    if (x.mode !== MODE.LOCAL)
      rows.push({
        key: 'final_online_' + i,
        name: x.name,
        description: FINAL_TEXT.online,
        kind: 'scenario',
        section: 'online',
        scenario: x,
        offline: false,
      });
  for (const x of onlineCustom)
    rows.push({
      key: engineerKey(x),
      name: x.title,
      description: x.text,
      kind: 'manual',
      section: 'online',
      engineer: true,
      checkId: x.id,
      checkMode: x.mode,
    });
  for (const [i, step] of FINAL_TEXT.standContext.entries())
    rows.push({ ...step, kind: 'offline-context', ...(i === 0 ? { section: 'offline' } : {}) });
  if (!locals.length && !custom.length)
    rows.push({ key: 'final_local_plan', ...FINAL_TEXT.localPlan, kind: 'missing' });
  for (const { x, i } of locals)
    rows.push({
      key: 'final_offline_' + i,
      name: x.name + FINAL_TEXT.offlineSuffix,
      description: FINAL_TEXT.offline,
      kind: 'local-scenario',
      scenario: x,
      offline: true,
    });
  for (const x of custom)
    rows.push({
      key: engineerKey(x),
      name: x.title,
      description: x.text,
      kind: 'manual',
      offline: true,
      engineer: true,
      checkId: x.id,
      checkMode: x.mode,
    });
  rows.push({ key: 'final_restore', ...FINAL_TEXT.restore, kind: 'restore' });
  for (const x of checks.filter((x2) => x2.mode === 'additional'))
    rows.push({
      key: engineerKey(x),
      name: x.title,
      description: x.text,
      kind: 'manual',
      section: 'additional',
      engineer: true,
      checkId: x.id,
      checkMode: x.mode,
    });
  return rows.map((row) => withIdentity(t, row));
}

/**
 * Сценарий готов к проверке на квартире: он валиден, все его позиции привязаны
 * к экземплярам, а для «Все колонки» привязана хотя бы одна колонка.
 * @param bound привязки код позиции → id экземпляра
 */
export function scenarioBound(
  m: ScenarioModel,
  t: ScenarioTemplate,
  bound: BoundMap,
  raw: ScenarioInput | null | undefined,
) {
  const sc = m.normalizeScenarioData(raw, t);
  const boundSpeaker = m.scenarioSpeakers(t).some((p) => bound?.[p.code]);
  return (
    !m.scenarioErrors(sc, t).length &&
    m.scenarioReferences(sc, t).every((c) => !!bound?.[c]) &&
    (!sc.actions.some((x) => x.kind === 'speaker' && x.target === 'all') || boundSpeaker)
  );
}

/** Локальный сценарий можно подтвердить при привязке и непустом ЕСЛИ (без учёта роутера). */
export const localScenarioReady = (
  m: ScenarioModel,
  t: ScenarioTemplate,
  bound: BoundMap,
  raw: ScenarioInput,
) => scenarioBound(m, t, bound, raw) && m.normalizeScenarioData(raw, t).conditions.length > 0;

/** Текст записи журнала «Отправлен запуск сценария»: имя · шаги ТОГДА через «→». */
export const scenarioRunDetail = (m: ScenarioModel, t: ScenarioTemplate, raw: ScenarioInput) =>
  raw.name +
  ' · ' +
  m
    .normalizeScenarioData(raw, t)
    .actions.map((x: ScenarioAction) => m.scenarioActionText(x))
    .join(' → ');
