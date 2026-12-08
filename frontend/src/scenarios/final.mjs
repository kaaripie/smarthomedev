// Стык UC-09 «Проверка комплекта на стенде» со сценариями и проверками инженера.
// Перенос из прототипа v8.12: flowFinalRows (состав и порядок строк), scenarioBound,
// данные журнала запуска. Состояние прохождения (checks, finalRuns, failures, routerOff)
// и сама отправка запуска — зона assembly_finish; запуск сценария в УД здесь не реализуется:
// в контракте HoReCa нет ручки запуска сценария.

import { engineerChecks } from './checks.mjs';
import { FINAL_TEXT, MODE } from './texts.mjs';

const engineerKey = (x) => x.key || 'final_engineer_' + x.id;

/** FNV-1a 32-бит, hex из 8 символов. Детерминирован и не зависит от среды. */
export function fnv1a(text) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Отпечаток смысла сценария: имя, условия, связи И/ИЛИ, шаги ТОГДА (после нормализации). */
export const scenarioFingerprint = (sc) =>
  fnv1a(
    JSON.stringify({
      name: sc.name,
      conditions: sc.conditions,
      deviceLinks: sc.deviceLinks,
      actions: sc.actions,
    }),
  );
const checkFingerprint = (x) =>
  fnv1a(JSON.stringify({ title: x.title, text: x.text, mode: x.mode }));

/**
 * Идентичность строки UC-09 для доказательств. row.key (по индексу) — только отображение;
 * подтверждение действительно, пока совпадают шаблон, версия, субъект и отпечаток содержимого.
 */
function withIdentity(t, row) {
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
export const identityKey = (row) => {
  const x = row.identity;
  return 'v8:' + x.templateId + '@' + x.version + ':' + x.subject + ':' + x.fingerprint;
};

/** Доказательство относится к этой строке: identity совпадает полностью. Без identity — нет. */
export function proofMatchesRow(proof, row) {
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
 * @param {ReturnType<import('./model.mjs').createScenarioModel>} m
 * @param {object} t опубликованная версия шаблона квартиры (cfg(a))
 * @param {{ legacyIssues?: Record<string, { detail: string }> }} [options]
 *   finalLegacyIssues из состояния прохождения квартиры
 */
export function finalRows(m, t, { legacyIssues = {} } = {}) {
  const sc = (t.scenarios || []).map((x) => m.normalizeScenarioData(x, t));
  const locals = sc.map((x, i) => ({ x, i })).filter((o) => o.x.mode === MODE.LOCAL);
  const checks = engineerChecks(t);
  const custom = checks.filter((x) => x.mode === 'offline');
  const onlineCustom = checks.filter((x) => x.mode === 'online');
  const rows = [{ key: 'final_count', ...FINAL_TEXT.count, kind: 'count' }];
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
  rows.push({
    key: 'final_router_off',
    ...FINAL_TEXT.routerOff,
    kind: 'offline-context',
    section: 'offline',
  });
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
 * @param {Record<string, string>} bound привязки код позиции → id экземпляра
 */
export function scenarioBound(m, t, bound, raw) {
  const sc = m.normalizeScenarioData(raw, t);
  const boundSpeaker = m.scenarioSpeakers(t).some((p) => bound?.[p.code]);
  return (
    !m.scenarioErrors(sc, t).length &&
    m.scenarioReferences(sc).every((c) => !!bound?.[c]) &&
    (!sc.actions.some((x) => x.kind === 'speaker' && x.target === 'all') || boundSpeaker)
  );
}

/** Локальный сценарий можно подтвердить при привязке и непустом ЕСЛИ (без учёта роутера). */
export const localScenarioReady = (m, t, bound, raw) =>
  scenarioBound(m, t, bound, raw) && m.normalizeScenarioData(raw, t).conditions.length > 0;

/** Текст записи журнала «Отправлен запуск сценария»: имя · шаги ТОГДА через «→». */
export const scenarioRunDetail = (m, t, raw) =>
  raw.name +
  ' · ' +
  m
    .normalizeScenarioData(raw, t)
    .actions.map((x) => m.scenarioActionText(x))
    .join(' → ');
