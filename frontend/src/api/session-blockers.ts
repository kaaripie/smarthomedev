// Структурные блокировки паузы и продолжения работы (сессии наладчика).
// Сервер возвращает блокировку целиком: код, текст для экрана и того, кто её снимает.
// Текст message совпадает с прежними строковыми причинами, поэтому экраны и тесты,
// которые читают строку, ведут себя как раньше.
import type { Role } from '../types/domain.ts';

export type SessionBlockerCode =
  | 'UNKNOWN_ACTOR'
  | 'NOT_FOUND'
  | 'REASSIGNMENT_REQUIRED'
  | 'NOT_ASSIGNEE'
  | 'UNKNOWN_ACTION'
  | 'SERVICE_CONTEXT'
  | 'KIT_FINISHED'
  | 'CHANGE_CONTEXT'
  | 'NOT_STARTED'
  | 'INVALID_STATE'
  | 'SAFE_POINT'
  | 'ALREADY_PAUSED'
  | 'NOT_PAUSED'
  | 'NO_PUBLISHED_TEMPLATE'
  | 'TEMPLATE_DECISION_REQUIRED'
  | 'OTHER_ACTIVE_APARTMENT'
  | 'WORK_REASON_REQUIRED'
  | 'WORK_PAUSED'
  | 'SHIPPED_NO_SERVICE'
  | 'RESIDENT'
  | 'REPLACE_UNAVAILABLE'
  | 'HEAD_HAS_DEPENDENTS';

/** Действие кабинета, которое снимает блокировку (кнопка или ссылка в плашке карточки). */
export type SessionResolverAction =
  | { kind: 'assignWorker' }
  | { kind: 'templateDecision'; version: number }
  | { kind: 'openApartment'; rowId: string; number: string };

export interface SessionResolver {
  /** Роли, которые снимают блокировку; пусто — снимает только процесс, а не человек. */
  roles: Role[];
  /** Подпись для «Снимает: …». */
  label: string;
  action: SessionResolverAction | null;
}

export interface SessionBlocker {
  code: SessionBlockerCode;
  message: string;
  resolver: SessionResolver;
}

const resolver = (
  label: string,
  roles: Role[] = [],
  action: SessionResolverAction | null = null,
): SessionResolver => ({ roles, label, action });

const ASSIGN = resolver('администратор или РП', ['admin', 'rp'], { kind: 'assignWorker' });
const PROCESS = resolver('не снимается вручную');

/** Р-132: причина под кнопкой «Заменить устройство» головного с подчинёнными. */
export const HEAD_DEPENDENTS_TEXT = 'Сначала отвяжите подчинённые устройства';

/** Конструкторы блокировок: единственное место, где код связан с текстом и резолвером. */
export const sessionBlockers = {
  unknownActor: (): SessionBlocker => ({
    code: 'UNKNOWN_ACTOR',
    message: 'Неизвестный демоаккаунт наладчика',
    resolver: PROCESS,
  }),
  notFound: (): SessionBlocker => ({
    code: 'NOT_FOUND',
    message: 'Квартира не найдена',
    resolver: PROCESS,
  }),
  reassignment: (): SessionBlocker => ({
    code: 'REASSIGNMENT_REQUIRED',
    message: 'Требует переназначения',
    resolver: ASSIGN,
  }),
  notAssignee: (message = 'Действие доступно только назначенному наладчику'): SessionBlocker => ({
    code: 'NOT_ASSIGNEE',
    message,
    resolver: resolver('назначенный наладчик или смена наладчика администратором или РП', [
      'admin',
      'rp',
    ]),
  }),
  unknownAction: (): SessionBlocker => ({
    code: 'UNKNOWN_ACTION',
    message: 'Неизвестное действие',
    resolver: PROCESS,
  }),
  /** Сервис вне единого контекста (связь с изменением, расхождение назначения). */
  serviceContext: (): SessionBlocker => ({
    code: 'SERVICE_CONTEXT',
    message: 'Работы по изменению и сервису выполняются в отдельном контексте',
    resolver: resolver('назначенный наладчик сервиса', ['tech']),
  }),
  kitFinished: (): SessionBlocker => ({
    code: 'KIT_FINISHED',
    message: 'Обычная сборка уже завершена',
    resolver: resolver('не снимается: комплект упакован, отгружен или у жителя'),
  }),
  changeContext: (): SessionBlocker => ({
    code: 'CHANGE_CONTEXT',
    message: 'Работы по изменению и сервису выполняются в отдельном контексте',
    resolver: resolver('исполнитель работы по изменению на панели «Назначенные работы»', ['tech']),
  }),
  notStarted: (
    message = 'Сборка ещё не начата',
    by: SessionResolver = PROCESS,
  ): SessionBlocker => ({
    code: 'NOT_STARTED',
    message,
    resolver: by,
  }),
  invalidState: (): SessionBlocker => ({
    code: 'INVALID_STATE',
    message: 'Некорректное состояние паузы',
    resolver: PROCESS,
  }),
  safePoint: (message: string): SessionBlocker => ({
    code: 'SAFE_POINT',
    message,
    resolver: resolver('наладчик: дождитесь завершения поиска или операции', ['tech']),
  }),
  alreadyPaused: (): SessionBlocker => ({
    code: 'ALREADY_PAUSED',
    message: 'Работа уже приостановлена',
    resolver: PROCESS,
  }),
  notPaused: (): SessionBlocker => ({
    code: 'NOT_PAUSED',
    message: 'Работа не приостановлена',
    resolver: PROCESS,
  }),
  noTemplate: (): SessionBlocker => ({
    code: 'NO_PUBLISHED_TEMPLATE',
    message: 'Не назначен опубликованный шаблон',
    resolver: resolver('инженер', ['engineer']),
  }),
  /** Решение по новой опубликованной версии ещё не принято. */
  pendingDecision: (version: number): SessionBlocker => ({
    code: 'TEMPLATE_DECISION_REQUIRED',
    message: `Ждём решения инженера по версии шаблона v${version}`,
    resolver: resolver('инженер', ['engineer'], { kind: 'templateDecision', version }),
  }),
  /** Решение «Обновить» принято, но работа по нему ещё не применена. */
  unappliedDecision: (version: number): SessionBlocker => ({
    code: 'TEMPLATE_DECISION_REQUIRED',
    message: 'Сначала решение инженера по версии шаблона',
    resolver: resolver('инженер', ['engineer'], { kind: 'templateDecision', version }),
  }),
  otherApartment: (rowId: string, number: string): SessionBlocker => ({
    code: 'OTHER_ACTIVE_APARTMENT',
    message: `Сначала завершите или приостановите квартиру ${number}`,
    resolver: resolver(`наладчик: приостановите или завершите квартиру ${number}`, ['tech'], {
      kind: 'openApartment',
      rowId,
      number,
    }),
  }),
  /** Работа на паузе: рабочие действия (в т.ч. замена устройства) — после «Продолжить». */
  workPaused: (): SessionBlocker => ({
    code: 'WORK_PAUSED',
    message: 'Работа приостановлена',
    resolver: resolver('назначенный наладчик кнопкой «Продолжить работу»', ['tech']),
  }),
  /** Опломбированный комплект: менять устройства можно только после «Вернуть в работу» (Р-130). */
  sealedKit: (): SessionBlocker => ({
    code: 'KIT_FINISHED',
    message: 'Сборка завершена: комплект опломбирован',
    resolver: resolver('администратор, РП или инженер: «Вернуть в работу»', [
      'admin',
      'rp',
      'engineer',
    ]),
  }),
  /** Отгруженный комплект без начатого сервиса. */
  shippedNoService: (): SessionBlocker => ({
    code: 'SHIPPED_NO_SERVICE',
    message: 'Квартира отгружена: замена доступна только в начатом сервисе',
    resolver: resolver('администратор, РП, инженер: «Вернуть в работу»', [
      'rp',
      'admin',
      'engineer',
    ]),
  }),
  resident: (): SessionBlocker => ({
    code: 'RESIDENT',
    message: 'Комплект у жителя: изменения в кабинете запрещены',
    resolver: resolver('не снимается: комплект передан жителю'),
  }),
  /** Прочая причина недоступности замены (контекст работ, операция стенда). */
  /** Р-132: головное заменяется только без привязанных подчинённых устройств. */
  headHasDependents: (): SessionBlocker => ({
    code: 'HEAD_HAS_DEPENDENTS',
    message: HEAD_DEPENDENTS_TEXT,
    resolver: resolver('назначенный наладчик: «Заменить устройство» у подчинённых', ['tech']),
  }),
  replaceUnavailable: (message: string): SessionBlocker => ({
    code: 'REPLACE_UNAVAILABLE',
    message,
    resolver: PROCESS,
  }),
  /** У работы по изменению нет основания: что менять и почему. */
  reasonRequired: (): SessionBlocker => ({
    code: 'WORK_REASON_REQUIRED',
    message: 'Не указано основание работ: что и почему менять',
    resolver: resolver('администратор или РП', ['admin', 'rp']),
  }),
};

/** Основание работы по изменению задано непустым текстом. */
export const hasWorkReason = (value: unknown) =>
  typeof value === 'string' && value.trim().length > 0;

/** Подсказка недоступной кнопки: «<Действие> нельзя: <причина>. Снимает: <кто>». */
export function blockerHint(action: string, blocker: Pick<SessionBlocker, 'message' | 'resolver'>) {
  return resumeBlockerText(blocker).replace(/^Продолжить нельзя/, action + ' нельзя');
}

/**
 * Текст плашки карточки: «Продолжить нельзя: <причина>. Снимает: <кто>»; для ещё не начатой
 * работы по изменению (action 'start') — «Начать нельзя: …».
 */
export function resumeBlockerText(
  blocker: Pick<SessionBlocker, 'message' | 'resolver'>,
  action: 'start' | 'resume' | null = 'resume',
) {
  const message = blocker.message.replace(/[.\s]+$/, '');
  const reason = /^\p{Lu}\p{Ll}/u.test(message)
    ? message[0].toLocaleLowerCase('ru-RU') + message.slice(1)
    : message;
  const verb = action === 'start' ? 'Начать' : 'Продолжить';
  return `${verb} нельзя: ${reason}. Снимает: ${blocker.resolver.label}.`;
}
