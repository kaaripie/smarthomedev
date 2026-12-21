// «Проверка монтажа» (G03.7 ТЗ, Р-138): шаг стороны застройщика в карточке квартиры.
// Монтажник отмечает результат в бумажной таблице комплекта; в ЛК администратор или менеджер
// ставит галочку «Монтаж подтверждён». Без отметки приглашение жителю не выпускается.
// Общие правила клиента и эмулятора сервера; команда повторяет все проверки в момент записи.
import type { CabinetState, Person, Row, StoreDeps } from '../types/domain.ts';
import { DEVELOPER_SIDE_ROLES } from '../api/types/session.ts';
import { serviceOpenFor } from '../shipments_service/service-rules.ts';
import { formatCompactDate } from '../cabinet-dates.ts';

export const INSTALL_CHECK_ROLES: readonly string[] = DEVELOPER_SIDE_ROLES;

export const installCheckTexts = Object.freeze({
  title: 'Проверка монтажа',
  description:
    'Монтажник отмечает результат по каждой позиции в бумажной таблице, которая идёт с комплектом. Таблица проверяется во внутреннем процессе застройщика.',
  documentHint: 'Документация комплекта: состав, маркировка и коды устройств.',
  noDocument: 'Документация комплекта не сохранена в снимке готовности.',
  confirm: 'Монтаж подтверждён',
  badge: 'Проверен',
  stageDone: 'Подтверждено',
  stageOpen: 'Не подтверждено',
  forbidden: 'Отметку ставят администратор или менеджер',
  invalid: 'Некорректная команда',
  stale: 'Данные изменились. Обновите карточку.',
  audit: { set: 'Монтаж подтверждён', unset: 'Снята отметка «Монтаж подтверждён»' },
  reset: 'Отметка «Монтаж подтверждён» сброшена: комплект возвращён в работу',
});

export const installCheckReasons: Readonly<Record<string, string>> = Object.freeze({
  NOT_SHIPPED: 'Отметка доступна после отгрузки застройщику',
  ALREADY_RECEIVED: 'Квартира уже передана жителю',
  SERVICE_OPEN: 'Сначала завершите сервис',
  KIT_NOT_READY: 'Комплект не готов: отметка доступна для опломбированного комплекта',
  INVITATION_ISSUED: 'Приглашение жителю уже выпущено: снять отметку нельзя',
});

/** Причина в приглашении жителя, пока монтаж не подтверждён (inviteBlocker). */
export const INSTALL_NOT_CHECKED = 'Сначала подтвердите монтаж в шаге «Проверка монтажа»';

export interface InstallCheckMark {
  at: string;
  by: string;
}

export interface InstallCheckView {
  checked: boolean;
  at: string | null;
  by: string;
  allowed: boolean;
  reason: string;
}

export const canMarkInstall = (role: unknown) => INSTALL_CHECK_ROLES.includes(role as string);

const validMark = (mark: unknown): mark is InstallCheckMark =>
  Boolean(mark) &&
  typeof (mark as InstallCheckMark).at === 'string' &&
  typeof (mark as InstallCheckMark).by === 'string';

export const installChecked = (row: Row | null | undefined) => validMark(row?.installCheck);

// Выпущенное приглашение: текущее, не отозванное и не истёкшее (снять отметку нельзя).
function invitationIssued(state: CabinetState, row: Row, now: number) {
  return (state.residentInvitations || []).some(
    (item) =>
      item.rowId === row.id &&
      !item.replacedAt &&
      !item.revokedAt &&
      !(item.expiresAt && now >= new Date(item.expiresAt).getTime()),
  );
}

/** Причина, по которой отметку нельзя поставить (value) или снять (!value); '' – можно. */
export function installCheckBlocker(
  state: CabinetState,
  row: Row,
  value: boolean,
  now: number = Date.now(),
) {
  if (row.resident) return 'ALREADY_RECEIVED';
  if (!row.shipped) return 'NOT_SHIPPED';
  if (serviceOpenFor(row, state.services || []) || row.service) return 'SERVICE_OPEN';
  if (!row.sealed) return 'KIT_NOT_READY';
  if (!value && invitationIssued(state, row, now)) return 'INVITATION_ISSUED';
  return '';
}

const nameOf = (state: CabinetState, id: string) =>
  (state.people || []).find((p: Person) => p.id === id)?.name || '';

/** Подпись отметки в шаге «Проверка монтажа»: «Проверен · дата, время · кто отметил». */
export function installCheckLabel(state: CabinetState, row: Row) {
  if (!validMark(row.installCheck)) return undefined;
  return { at: row.installCheck.at, byName: nameOf(state, row.installCheck.by) };
}

export const installBadgeText = (mark: { at?: string; byName?: string }) =>
  [installCheckTexts.badge, formatCompactDate(mark.at), mark.byName].filter(Boolean).join(' · ');

/** Шаг карточки: только стороне застройщика (admin, manager); интегратору – null. */
/** Ключ шага «Проверка монтажа» в карточке (после этапов наладки WORKSPACE_STAGE_KEYS). */
export const INSTALL_STAGE_KEY = 'install';

/**
 * Р-138, авто-выбор шага: у администратора и менеджера карточка отгруженного комплекта
 * («У застройщика», снимок только для чтения) открывается на «Проверке монтажа» – с отметкой
 * и без. У жителя, в сервисе и у ролей интегратора – активный этап, как раньше.
 */
export const installCheckOpensCard = (row: Row, role: unknown, frozen: boolean) =>
  canMarkInstall(role) && frozen && Boolean(row.shipped) && !row.resident;

export function installCheckView(
  state: CabinetState,
  row: Row,
  role: string,
  now: number = Date.now(),
): InstallCheckView | null {
  if (!canMarkInstall(role)) return null;
  const checked = installChecked(row);
  const reason = installCheckBlocker(state, row, !checked, now);
  return {
    checked,
    at: checked ? row.installCheck!.at : null,
    by: checked ? nameOf(state, row.installCheck!.by || '') : '',
    allowed: !reason,
    reason: reason ? installCheckReasons[reason] : '',
  };
}

/** Сброс при возврате в работу (К5 → К3, сервис К9 → К12): мутирует строку команды. */
export function resetInstallCheck(row: Row, entry: { by: string; at: string; revision?: number }) {
  if (!row.installCheck) return false;
  delete row.installCheck;
  row.finishJournal = [
    ...(row.finishJournal || []),
    { key: 'install-check-reset', text: installCheckTexts.reset, ...entry },
  ];
  return true;
}

// Тело POST /commands/set-install-check (сессия и роль – только из cookie).
export const installCheckRequestFields = Object.freeze([
  'objectId',
  'apartmentId',
  'value',
  'expectedRevision',
] as const);

const SESSION_FIELDS = ['role', 'actorId', 'displayName', 'objectIds'];

export interface InstallCheckRequest {
  objectId?: unknown;
  apartmentId?: unknown;
  value?: unknown;
  expectedRevision?: unknown;
  role?: unknown;
  actorId?: unknown;
  [field: string]: unknown;
}

// Эмулятор команды. Порядок проверок: право → форма → строка объекта → ревизия → состояние.
export function createInstallCheckMethods({
  read,
  save,
  ApiError,
  now = () => new Date(),
}: StoreDeps & { now?: () => Date }) {
  const refuse = (code: string, message: string, extra?: Record<string, unknown>) =>
    Object.assign(new ApiError(code, message), extra || {});
  return {
    async setInstallCheck(request: InstallCheckRequest = {}) {
      if (!canMarkInstall(request.role) || typeof request.actorId !== 'string')
        throw refuse('FORBIDDEN', installCheckTexts.forbidden);
      const allowed = new Set<string>([...installCheckRequestFields, ...SESSION_FIELDS]);
      if (
        Object.keys(request).some((key) => !allowed.has(key)) ||
        typeof request.apartmentId !== 'string' ||
        typeof request.value !== 'boolean'
      )
        throw refuse('VALIDATION', installCheckTexts.invalid);
      const state = read();
      const row = state.rows.find(
        (item) => item.id === request.apartmentId && item.obj === request.objectId,
      );
      // Неотгруженная квартира для стороны застройщика неотличима от отсутствующей.
      if (!row || (request.role === 'manager' && !row.shipped))
        throw refuse('NOT_FOUND', 'Запись недоступна');
      if (request.expectedRevision !== state.revision)
        throw refuse('CONFLICT', installCheckTexts.stale, { reason: 'REVISION_MISMATCH' });
      const at = now();
      const reason = installCheckBlocker(state, row, request.value, at.getTime());
      if (reason) throw refuse('BLOCKED', installCheckReasons[reason], { reason });
      if (request.value === installChecked(row))
        return {
          revision: state.revision,
          apartmentId: row.id,
          installCheck: row.installCheck || null,
        };
      if (!Number.isSafeInteger(state.revision + 1))
        throw refuse('VALIDATION', 'Исчерпан счётчик ревизий');
      const revision = ++state.revision;
      const by = request.actorId;
      const iso = at.toISOString();
      if (request.value) row.installCheck = { at: iso, by };
      else delete row.installCheck;
      const text = request.value ? installCheckTexts.audit.set : installCheckTexts.audit.unset;
      row.finishJournal = [
        ...(row.finishJournal || []),
        { key: 'install-check', text, by, at: iso, revision },
      ];
      state.audit = [
        { who: by, at: iso, text: `${text}: квартира ${row.number}` },
        ...(state.audit || []),
      ];
      save(state);
      return { revision, apartmentId: row.id, installCheck: row.installCheck || null };
    },
  };
}
