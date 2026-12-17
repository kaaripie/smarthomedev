/**
 * Р-133 · Блокировка редактора черновика шаблона. Черновик правит один инженер: при открытии
 * редактора он берёт блокировку, остальные видят уведомление «Редактирует <ФИО>» и работают только
 * на чтение. Блокировка снимается при выходе из редактора, публикации, удалении черновика или по
 * таймауту без активности; администратор может снять её вручную. Конфликта ревизий нет: запись
 * разрешена только держателю блокировки.
 */
import type { CabinetState, Person, TemplateEditorLock } from '../types/domain.ts';

/** Таймаут блокировки без активности (продление – открытие, сохранение, резерв кода, пульс). */
export const EDITOR_LOCK_TTL_MS = 15 * 60 * 1000;
/** Пульс открытого редактора: продлевает блокировку, пока страница открыта. */
export const EDITOR_LOCK_HEARTBEAT_MS = 4 * 60 * 1000;

export const EDITOR_LOCK_TEXT = Object.freeze({
  notice: (name: string) => `Редактирует ${name}`,
  readOnly: 'Черновик открыт только на чтение, пока его редактирует другой инженер.',
  release: 'Снять блокировку',
  released: 'Блокировка снята',
});

const expired = (lock: TemplateEditorLock, now: string) =>
  !(Date.parse(lock.expiresAt) > Date.parse(now));

/** Действующая блокировка черновика или null (истёкшая не действует). */
export function liveLock(
  state: Pick<CabinetState, 'templateLocks'>,
  templateId: string,
  now: string,
) {
  const lock = state.templateLocks?.[templateId];
  return lock && !expired(lock, now) ? lock : null;
}

/** Держатель действующей блокировки – другой сотрудник. */
export function lockedByOther(
  state: Pick<CabinetState, 'templateLocks'>,
  templateId: string,
  actorId: string,
  now: string,
) {
  const lock = liveLock(state, templateId, now);
  return lock && lock.by !== actorId ? lock : null;
}

/** Взять или продлить блокировку (мутирует state); null – занято другим. */
export function claimLock(
  state: Pick<CabinetState, 'templateLocks'>,
  templateId: string,
  person: Person,
  now: string,
) {
  if (lockedByOther(state, templateId, person.id, now)) return null;
  const current = liveLock(state, templateId, now);
  const lock: TemplateEditorLock = {
    by: person.id,
    byName: person.name,
    since: current?.since || now,
    expiresAt: new Date(Date.parse(now) + EDITOR_LOCK_TTL_MS).toISOString(),
  };
  (state.templateLocks ||= {})[templateId] = lock;
  return lock;
}

/** Снять блокировку черновика (мутирует state). */
export function dropLock(state: Pick<CabinetState, 'templateLocks'>, templateId: string) {
  if (!state.templateLocks?.[templateId]) return false;
  delete state.templateLocks[templateId];
  return true;
}
