import type { KitStatus, Role, Row } from './types/domain.ts';
import { safePointReason } from './api/pairing-pause.ts';
import { demoBuild } from './build-mode.ts';
import { projectKitFlags } from './api/kit-lifecycle.ts';

export const roles = {
  engineer: 'Инженер',
  rp: 'РП интегратора',
  admin: 'Администратор',
  tech: 'Наладчик',
  dev: 'РП застройщика',
  manager: 'Менеджер застройщика',
};
export const stages = {
  design: 'Не готов к сборке',
  ready: 'Не начат',
  assembly: 'В работе',
  pause: 'Приостановлен',
  longPause: 'Приостановлен – долго',
  packed: 'Собран',
};
export const templates = [
  { id: 't1', name: 'Однокомнатная', version: 2 },
  { id: 't2', name: 'Двухкомнатная', version: 1 },
];
export const workers = demoBuild
  ? [
      { id: 'w1', name: 'Наладчик 1' },
      { id: 'w2', name: 'Наладчик 2' },
    ]
  : [];
/** Строка демо-реестра: часть полей Row без объекта (объект назначает registry-state). */
export type SeedRow = Partial<Row> & { id: string; kitStatus: KitStatus; number: string };

export const seed = (
  [
    { id: 'a1', kitStatus: 'K1', number: '101', floor: 1, section: 1 },
    {
      id: 'a2',
      kitStatus: 'K2',
      number: '102',
      floor: 1,
      section: 1,
      tpl: 't1',
      version: 2,
      worker: 'w1',
    },
    {
      id: 'a3',
      kitStatus: 'K3',
      number: '201',
      floor: 2,
      section: 1,
      tpl: 't1',
      version: 2,
      worker: 'w1',
    },
    {
      id: 'a4',
      kitStatus: 'K4',
      number: '202',
      floor: 2,
      section: 1,
      tpl: 't2',
      version: 1,
      worker: 'w2',
    },
    {
      id: 'a5',
      kitStatus: 'K5',
      number: '301',
      floor: 3,
      section: 1,
      tpl: 't2',
      version: 1,
      worker: 'w1',
    },
    {
      id: 'a6',
      kitStatus: 'K9',
      number: '302',
      floor: 3,
      section: 1,
      tpl: 't1',
      version: 2,
      worker: 'w2',
    },
    {
      id: 'a7',
      kitStatus: 'K14',
      number: '401',
      worker: 'w2',
      floor: 4,
      section: 1,
      tpl: 't1',
      version: 2,
    },
    {
      id: 'a8',
      kitStatus: 'K4',
      number: '402',
      worker: 'w2',
      floor: 4,
      section: 1,
      tpl: 't2',
      version: 1,
    },
    {
      id: 'a9',
      kitStatus: 'K11',
      number: '501',
      floor: 5,
      section: 1,
      tpl: 't1',
      version: 2,
      worker: 'w1',
    },
    {
      id: 'a10',
      // Собран и опломбирован; демо-сид открывает по нему доработку (seedManualRework).
      kitStatus: 'K5',
      number: '502',
      worker: 'w2',
      floor: 5,
      section: 1,
      tpl: 't2',
      version: 1,
    },
    {
      id: 'a11',
      kitStatus: 'K4',
      number: '503',
      worker: 'w1',
      floor: 5,
      section: 1,
      tpl: 't1',
      version: 2,
    },
    {
      id: 'a12',
      // Отгружен застройщику; по подтверждённой заявке SRV-104 работы ещё не начаты (K11).
      kitStatus: 'K11',
      number: '303',
      worker: 'w2',
      floor: 3,
      section: 1,
      tpl: 't2',
      version: 1,
    },
  ] satisfies SeedRow[] as SeedRow[]
).map(projectKitFlags);
export const can = (role: Role, kind: string) =>
  ['template', 'clear-template'].includes(kind)
    ? role === 'engineer'
    : ['worker', 'release-worker'].includes(kind) && ['engineer', 'rp', 'admin'].includes(role);
export const templateOf = (a: Partial<Row>) =>
  templates.find((t) => t.id === a.tpl && t.version === a.version);
export const stage = (a: Partial<Row>) =>
  !templateOf(a)
    ? 'design'
    : a.resident || a.shipped || a.sealed || a.rework
      ? 'packed'
      : a.paused
        ? 'pause'
        : a.started
          ? 'assembly'
          : 'ready';
export const delivery = (a: Partial<Row>) =>
  a.resident ? 'У жителя' : a.shipped ? 'У застройщика' : 'Не отгружен';
export function reason(a: Row, kind: string) {
  if (a.resident) return 'Комплект у жителя';
  if (kind === 'release-worker' || kind === 'clear-template') {
    if (a.started || a.paused || a.sealed || a.rework || a.shipped || a.service)
      return 'После начала работы наладчика можно только сменить';
    return (kind === 'release-worker' ? a.worker : a.tpl) ? '' : 'Назначение отсутствует';
  }
  if (kind === 'template') {
    if (a.shipped) return 'Отгружен: только через сервис';
    if (a.sealed || a.rework) return 'Работа начата или комплект упакован: нужна доработка';
    if (a.started) return 'Сборка уже начата: шаблон не меняется';
    return '';
  }
  if (a.service || a.changeWork) return 'Назначение в сервисе/изменении пока не перенесено';
  if (a.shipped) return 'Назначение через сервисное обращение';
  if (a.sealed) return 'Комплект уже собран';
  if (safePointReason(null, a)) return safePointReason(null, a);
  if (a.started && !a.paused) return 'Сначала безопасная пауза';
  return '';
}
export function inTab(a: Partial<Row>, tab: string) {
  return (
    tab === 'all' ||
    (tab === 'work' && !a.shipped && !a.resident) ||
    (tab === 'handed' && a.shipped && !a.resident) ||
    (tab === 'service' && (a.service || a.rework)) ||
    (tab === 'archive' && a.resident)
  );
}
export function applyBatch(
  rows: Row[],
  ids: Iterable<string>,
  kind: string,
  value: unknown,
  role: Role,
) {
  if (!can(role, kind)) throw new Error('Нет права на операцию');
  const target: { id: string; version?: number } | undefined = (
    kind === 'template' ? templates : workers
  ).find((x) => x.id === value);
  if (!target && !['release-worker', 'clear-template'].includes(kind))
    throw new Error('Выберите допустимое значение');
  const selected = new Set(ids);
  let count = 0;
  const next = rows.map((a) => {
    if (!selected.has(a.id) || reason(a, kind)) return a;
    count++;
    if (kind === 'release-worker') return { ...a, worker: null };
    if (kind === 'clear-template') return { ...a, tpl: null, version: null, snapshot: null };
    if (kind === 'worker') return { ...a, worker: target!.id };
    return { ...a, tpl: target!.id, version: target!.version, started: false, paused: false };
  });
  return { rows: next, count };
}
