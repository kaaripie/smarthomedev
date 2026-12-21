// Эмулятор API ЛК: приглашения жителя (UC-19), публичная навигационная страница (9.5) и
// эмуляция получения дома в PWA (UC-20/21). Работает над ТЕМ ЖЕ состоянием реестра, что и
// остальной демо-API ЛК (read/save из api/demo.ts), поэтому выдача и отзыв менеджером
// сразу видны на публичной странице. Публичные методы не принимают роль, актора или
// сессию: единственный идентификатор доступа — длинный навигационный токен (или токен
// ссылки получения для эмуляции PWA). Наружу публичные методы отдают только поля контракта.
import type {
  ApiErrorClass,
  ApiErrorInstance,
  CabinetState,
  ResidentInvitation,
  Row,
  StoreDeps,
} from '../types/domain.ts';
import type { ResidentDirectory } from './directory.ts';
import {
  INVITATION_LIFETIMES,
  INVITE_ROLES,
  RECEIPT_TTL_MS,
  addLifetime,
  currentInvitation,
  handoffState,
  inviteBlocker,
  invitationStatus,
  isInvitationOwner,
  managerOf,
  navigationState,
  usableInvitation,
} from './invitation-rules.ts';
import { residentDirectory } from './directory.ts';
import { organizationContact } from './organization-contact.ts';
import { serviceOpenInState } from '../shipments_service/service-rules.ts';

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 3;
const RATE_LOCK_MS = 10 * 60 * 1000;
const POLL_AFTER = 60;

const defaultRandom = (bytes: Uint8Array<ArrayBuffer>) => globalThis.crypto.getRandomValues(bytes);

// navRandomToken прототипа: 18 случайных байт → 36 hex-символов.
export function randomToken(random = defaultRandom) {
  const bytes = new Uint8Array(18);
  random(bytes);
  return Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('');
}

const iso = (ms: number | string) => new Date(ms).toISOString();
const invitations = (state: CabinetState) => (state.residentInvitations ||= []);
const audit = (state: CabinetState) => (state.residentAudit ||= []);

function bump(state: CabinetState, ApiError: ApiErrorClass) {
  if (!Number.isSafeInteger(state.revision + 1)) {
    throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
  }
  state.revision++;
}

function checkRevision(
  state: CabinetState,
  expectedRevision: number | undefined,
  ApiError: ApiErrorClass,
) {
  if (expectedRevision !== undefined && expectedRevision !== state.revision) {
    throw new ApiError('CONFLICT', 'Данные изменились. Обновите карточку и повторите.');
  }
}

function blocked(ApiError: ApiErrorClass, blocker: { reason: string; message: string }) {
  const code = ['NO_INVITE_RIGHTS', 'NOT_RESPONSIBLE'].includes(blocker.reason)
    ? 'FORBIDDEN'
    : 'BLOCKED';
  const error: ApiErrorInstance & { reason?: string } = new ApiError(code, blocker.message);
  error.reason = blocker.reason;
  return error;
}

// Открытое сервисное обращение (UC-18) определяет владелец сервиса (shipments_service):
// открытая заявка в state.services или legacy-признак — fail closed. Правила получают копию
// строки с вычисленным service, исходная строка не меняется.
type ServiceOpenFor = (row: Row, state: CabinetState) => unknown;

const ruleRow = (serviceOpenFor: ServiceOpenFor, state: CabinetState, row: Row) =>
  row ? { ...row, service: Boolean(serviceOpenFor(row, state)) } : row;

function addAudit(
  state: CabinetState,
  {
    rowId,
    number,
    actor,
    text,
    at,
  }: { rowId: string; number: string | number; actor: string; text: string; at: string },
) {
  // В журнале нет токенов и персональных данных жителя.
  audit(state).unshift({ at, rowId, actor, text: `Квартира ${number} · ${text}` });
}

// Операции сотрудника. Идентичность (actorId, role) и объект (objectId) берутся из сессии ЛК:
// в демо их подставляет адаптер кабинета, в HTTP — сервер из cookie-сессии. Клиент их не
// передаёт. Квартира должна принадлежать объекту сессии, иначе NOT_FOUND.
/** Общие зависимости методов приглашений (хранилище демо и швы правил). */
export interface InvitationDeps extends StoreDeps {
  directoryOf?: (state: CabinetState, objectId: string) => ResidentDirectory;
  serviceOpenFor?: ServiceOpenFor;
  now?: () => number;
  random?: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;
}

/** Сессия ЛК (actorId/role/objectId от доверенного слоя) и тело команды. */
export interface InvitationSession {
  role: string;
  actorId: string;
  objectId: string;
  rowId?: unknown;
  rowIds?: unknown;
  lifetime?: unknown;
  replace?: boolean;
  managerId?: string | null;
  expectedRevision?: number;
}

/** Публичная навигационная страница / состояние PWA (поля контракта). */
export interface ResidentPage {
  state: string;
  apartment?: {
    number: string | number;
    address: string;
    floor: string | number;
    section: string | number;
    extra: string;
  };
  manager?: unknown;
  timeZone?: string;
  invitationValidUntil?: string | null;
  receipt?: { url: string; validUntil: string };
  pollAfter?: number;
  authenticated?: boolean;
  validUntil?: string;
  invitationUrl?: string;
}

export interface RateLimiter {
  misses: number[];
  until: number;
}

interface InvitationMatch {
  row: Row;
  invitation: ResidentInvitation;
}

export function createResidentInvitationMethods({
  read,
  save,
  ApiError,
  directoryOf = residentDirectory,
  serviceOpenFor = serviceOpenInState,
  now = Date.now,
  random = defaultRandom,
  publicUrl = (token: string) => `#/resident/${token}`,
}: InvitationDeps & { publicUrl?: (token: string) => string }) {
  const rr = (state: CabinetState, row: Row) => ruleRow(serviceOpenFor, state, row);
  const context = (state: CabinetState, { role, actorId, objectId }: InvitationSession) => ({
    role,
    actorId,
    catalog: state.templates,
    directory: directoryOf(state, objectId),
  });
  const objectRows = (state: CabinetState, objectId: string) =>
    state.rows.filter((row) => row.obj === objectId);
  const findRow = (state: CabinetState, objectId: string, rowId: unknown) => {
    if (typeof rowId !== 'string' || !rowId) throw new ApiError('VALIDATION', 'Укажите квартиру');
    const row = objectRows(state, objectId).find((item) => item.id === rowId);
    if (!row) throw new ApiError('NOT_FOUND', 'Квартира не найдена');
    return row;
  };
  const rowIdList = (rowIds: unknown) => {
    if (
      !Array.isArray(rowIds) ||
      !rowIds.length ||
      rowIds.length > 500 ||
      rowIds.some((id) => typeof id !== 'string' || !id)
    ) {
      throw new ApiError('VALIDATION', 'Выберите квартиры');
    }
    return [...new Set(rowIds as string[])];
  };
  // Сотрудник застройщика (менеджер или Администратор) с доступом к объекту.
  const staffOnly = (state: CabinetState, session: InvitationSession) => {
    const directory = directoryOf(state, session.objectId);
    const me = [...directory.managers, ...directory.developers].find(
      (person) => person.id === session.actorId && person.member,
    );
    if (!INVITE_ROLES.includes(session.role) || !me) {
      throw new ApiError('FORBIDDEN', 'Нет права выдавать приглашения в этом объекте');
    }
    return directory;
  };
  const actorName = (directory: ResidentDirectory, actorId: string) =>
    directory.managers.find((m) => m.id === actorId)?.name ||
    directory.developers.find((m) => m.id === actorId)?.name ||
    actorId;

  function responsibleView(directory: ResidentDirectory, row: Row, actorId: string) {
    const manager = managerOf(directory, row);
    if (!manager) return null;
    const c = manager.contact;
    return {
      id: manager.id,
      name: manager.name,
      hasContacts: Boolean(c && (c.phone || c.email)),
      isMe: manager.id === actorId,
    };
  }

  // Карточка приглашения для сотрудника. Токен и ссылка — только ответственному менеджеру.
  function invitationView(
    state: CabinetState,
    row: Row,
    session: InvitationSession,
    { withShare = true } = {},
  ) {
    const at = now();
    const ctx = context(state, session);
    const invitation = currentInvitation(state, row.id);
    const blocker = inviteBlocker(rr(state, row), ctx);
    const owner = isInvitationOwner(row, ctx);
    const status = invitationStatus(rr(state, row), invitation, state.templates, at);
    const view: Record<string, unknown> & { share?: unknown } = {
      rowId: row.id,
      objectId: row.obj,
      number: row.number,
      status,
      handoff: handoffState(rr(state, row), invitation, ctx, at),
      blocker,
      responsible: responsibleView(ctx.directory, row, session.actorId),
      // У квартиры жителя (замороженный архив) ответственного не берут и не меняют.
      canTake:
        session.role === 'manager' && !row.responsible && Boolean(row.shipped) && !row.resident,
      canAssign: session.role === 'admin' && Boolean(row.shipped) && !row.resident,
      canIssue: !blocker,
      canRevoke: Boolean(owner && invitation && !row.resident && !invitation.revokedAt),
      usable: usableInvitation(rr(state, row), invitation, ctx, at),
      invitation: invitation
        ? {
            lifetime: invitation.lifetime,
            createdAt: invitation.createdAt,
            expiresAt: invitation.expiresAt ? iso(invitation.expiresAt) : null,
            revokedAt: invitation.revokedAt,
            revokedByResident: invitation.revokedBy?.kind === 'resident',
          }
        : null,
      serviceOpen: Boolean(serviceOpenFor(row, state)),
    };
    if (withShare && invitation && owner) {
      view.share = {
        url: publicUrl(invitation.navToken),
        address: ctx.directory.object.address,
        timeZone: ctx.directory.object.timeZone,
      };
    }
    return view;
  }

  // Квартира у жителя — замороженный архив: ответственного не берут и не меняют (fail closed,
  // вся команда отклоняется, ничего не записывается).
  function frozenGuard(rows: Row[]) {
    if (rows.some((row) => row.resident)) {
      throw new ApiError('FORBIDDEN', 'Проект принят жителем. Изменения запрещены.');
    }
    return rows;
  }

  // Явный scope ответа (по образцу archiveProjection): объект и сотрудник — из сессии ЛК.
  const scopeOf = (session: InvitationSession) => ({
    objectId: session.objectId,
    actorId: session.actorId,
    role: session.role,
  });

  function requireRevision(state: CabinetState, expectedRevision: number | undefined) {
    if (!Number.isSafeInteger(expectedRevision)) {
      throw new ApiError('VALIDATION', 'Не указана ревизия данных');
    }
    checkRevision(state, expectedRevision, ApiError);
  }

  return {
    async getInvitationOverview(session: InvitationSession) {
      const state = read();
      const directory = staffOnly(state, session);
      const me = directory.managers.find((m) => m.id === session.actorId);
      return {
        ...scopeOf(session),
        revision: state.revision,
        lifetimes: INVITATION_LIFETIMES,
        // Кандидаты в ответственные: активные менеджеры с доступом к объекту.
        managers: directory.managers
          .filter((m) => m.member)
          .map((m) => ({
            id: m.id,
            name: m.name,
            hasContacts: Boolean(m.contact.phone || m.contact.email),
          })),
        myContactsMissing: Boolean(me && !(me.contact.phone || me.contact.email)),
        rows: objectRows(state, session.objectId)
          .filter((row) => row.shipped || row.resident)
          // В обзоре (и значит в поиске реестра) нет ссылок: ссылку отдаёт только карточка.
          .map((row) => invitationView(state, row, session, { withShare: false })),
      };
    },

    async getApartmentInvitation(session: InvitationSession) {
      const state = read();
      staffOnly(state, session);
      return {
        ...scopeOf(session),
        revision: state.revision,
        ...invitationView(state, findRow(state, session.objectId, session.rowId), session),
      };
    },

    // issueResidentInvite прототипа: формирование или перевыпуск (replace) приглашения.
    async issueApartmentInvitation(session: InvitationSession) {
      const { rowId, lifetime, replace = false, expectedRevision } = session;
      const state = read();
      const directory = staffOnly(state, session);
      if (!Object.hasOwn(INVITATION_LIFETIMES, lifetime as string)) {
        throw new ApiError('VALIDATION', 'Выберите срок навигационной ссылки');
      }
      requireRevision(state, expectedRevision);
      const row = findRow(state, session.objectId, rowId);
      const blocker = inviteBlocker(rr(state, row), context(state, session));
      if (blocker) throw blocked(ApiError, blocker);
      const prev = currentInvitation(state, row.id);
      if (prev && replace !== true) {
        throw new ApiError('CONFLICT', 'Приглашение уже сформировано. Подтвердите перевыпуск.');
      }
      const at = now();
      bump(state, ApiError);
      if (prev) {
        prev.revokedAt ||= iso(at);
        prev.revokeReason ||= 'Заменено новым приглашением';
        prev.replacedAt = iso(at);
        prev.receipt = null;
      }
      invitations(state).push({
        id: `inv-${randomToken(random).slice(0, 12)}`,
        rowId: row.id,
        navToken: randomToken(random),
        lifetime: lifetime as string,
        createdAt: iso(at),
        expiresAt: addLifetime(lifetime, at),
        author: session.actorId,
        revokedAt: null,
        revokedBy: null,
        revokeReason: null,
        replacedAt: null,
        receipt: null,
      });
      addAudit(state, {
        rowId: row.id,
        number: row.number,
        actor: actorName(directory, session.actorId),
        text: `${prev ? 'Перевыпущено' : 'Сформировано'} навигационное приглашение; срок ${INVITATION_LIFETIMES[lifetime as keyof typeof INVITATION_LIFETIMES].toLowerCase()}`,
        at: iso(at),
      });
      save(state);
      return { revision: state.revision, ...invitationView(state, row, session) };
    },

    // revokeResidentInvite прототипа: только ответственный менеджер, до получения дома.
    async revokeApartmentInvitation(session: InvitationSession) {
      const state = read();
      const directory = staffOnly(state, session);
      requireRevision(state, session.expectedRevision);
      const row = findRow(state, session.objectId, session.rowId);
      if (!isInvitationOwner(row, context(state, session))) {
        throw new ApiError('FORBIDDEN', 'Отозвать приглашение может только ответственный менеджер');
      }
      const invitation = currentInvitation(state, row.id);
      if (row.resident) throw new ApiError('BLOCKED', 'Квартира уже передана жителю');
      if (!invitation || invitation.revokedAt) {
        throw new ApiError('BLOCKED', 'Нет действующего приглашения');
      }
      const at = now();
      bump(state, ApiError);
      invitation.revokedAt = iso(at);
      invitation.revokedBy = { kind: 'staff', id: session.actorId };
      invitation.revokeReason = 'Отозвано ответственным менеджером';
      addAudit(state, {
        rowId: row.id,
        number: row.number,
        actor: actorName(directory, session.actorId),
        text: 'Отозвано навигационное приглашение',
        at: iso(at),
      });
      save(state);
      return { revision: state.revision, ...invitationView(state, row, session) };
    },

    // takeApartments/takeRows прототипа: менеджер закрепляет свободные отгруженные квартиры
    // своего объекта. Уже закреплённые (за ним или другим) пропускаются.
    async takeResponsibleApartments(session: InvitationSession) {
      const state = read();
      const directory = staffOnly(state, session);
      const me = directory.managers.find((m) => m.id === session.actorId && m.member);
      if (session.role !== 'manager' || !me) {
        throw new ApiError('FORBIDDEN', 'Взять квартиру может только менеджер застройщика');
      }
      const ids = rowIdList(session.rowIds);
      requireRevision(state, session.expectedRevision);
      const rows = frozenGuard(ids.map((id) => findRow(state, session.objectId, id)));
      const free = rows.filter((row) => !row.responsible && row.shipped);
      const skipped = rows
        .filter((row) => !free.includes(row))
        .map((row) => ({ rowId: row.id, mine: row.responsible === session.actorId }));
      if (free.length) {
        const at = iso(now());
        bump(state, ApiError);
        for (const row of free) {
          row.responsibleLog = [
            ...(row.responsibleLog || []),
            { at, by: session.actorId, from: null, to: session.actorId },
          ];
          row.responsible = session.actorId;
        }
        audit(state).unshift({
          at,
          rowId: null,
          objectId: session.objectId,
          actor: me.name,
          text: `Менеджер ${me.name} взял квартир: ${free.length}`,
        });
        save(state);
      }
      return {
        revision: state.revision,
        changedIds: free.map((row) => row.id),
        skipped,
        contactsMissing: !(me.contact.phone || me.contact.email),
      };
    },

    // commitAssignResponsible прототипа: Администратор назначает или снимает менеджера.
    async assignResponsibleManager(session: InvitationSession) {
      const state = read();
      const directory = staffOnly(state, session);
      if (session.role !== 'admin') {
        throw new ApiError('FORBIDDEN', 'Назначает ответственного администратор');
      }
      const ids = rowIdList(session.rowIds);
      const { managerId } = session;
      const to =
        managerId === null
          ? null
          : directory.managers.find((m) => m.id === managerId && m.member)?.id;
      if (to === undefined) throw new ApiError('VALIDATION', 'Выберите менеджера');
      requireRevision(state, session.expectedRevision);
      const rows = frozenGuard(ids.map((id) => findRow(state, session.objectId, id))).filter(
        (row) => row.shipped && (row.responsible || null) !== to,
      );
      if (rows.length) {
        const at = iso(now());
        bump(state, ApiError);
        for (const row of rows) {
          row.responsibleLog = [
            ...(row.responsibleLog || []),
            { at, by: session.actorId, from: (row.responsible as string) || null, to },
          ];
          if (to) row.responsible = to;
          else delete row.responsible;
        }
        const who = actorName(directory, session.actorId);
        audit(state).unshift({
          at,
          rowId: null,
          objectId: session.objectId,
          actor: who,
          text: `${to ? `Назначен ответственный менеджер ${actorName(directory, to)}` : 'Снят ответственный менеджер'}: квартир ${rows.length}`,
        });
        save(state);
      }
      return { revision: state.revision, changedIds: rows.map((row) => row.id) };
    },

    async getResidentAudit(session: InvitationSession) {
      const state = read();
      staffOnly(state, session);
      const rowIds = new Set(objectRows(state, session.objectId).map((row) => row.id));
      return {
        revision: state.revision,
        entries: audit(state)
          .filter((entry) =>
            entry.rowId === null ? entry.objectId === session.objectId : rowIds.has(entry.rowId),
          )
          .slice(0, 200),
      };
    },
  };
}

// ---------- Публичная часть: только токен, только поля контракта ----------

export function createResidentPublicMethods({
  read,
  save,
  ApiError,
  directoryOf = residentDirectory,
  serviceOpenFor = serviceOpenInState,
  now = Date.now,
  random = defaultRandom,
  receiptUrl = (token: string) => `#/receive/${token}`,
  rateStore,
}: InvitationDeps & {
  receiptUrl?: (token: string) => string;
  rateStore?: { get(): RateLimiter | null; set(value: RateLimiter): void };
}) {
  const rr = (state: CabinetState, row: Row) => ruleRow(serviceOpenFor, state, row);
  let limiter: RateLimiter = { misses: [], until: 0 };
  const persist = () => rateStore?.set(limiter);
  function limited() {
    const at = now();
    if (rateStore) limiter = rateStore.get() || { misses: [], until: 0 };
    limiter.misses = limiter.misses.filter((t) => at - t < RATE_WINDOW_MS);
    if (limiter.until <= at && limiter.misses.length >= RATE_LIMIT) {
      limiter = { misses: [], until: at + RATE_LOCK_MS };
      persist();
    }
    if (limiter.until > at) {
      const error: ApiErrorInstance & { retryAfter?: number } = new ApiError(
        'RATE_LIMITED',
        'Слишком много попыток',
      );
      error.retryAfter = Math.ceil((limiter.until - at) / 1000);
      throw error;
    }
  }
  const miss = () => {
    limiter.misses.push(now());
    persist();
  };

  function byNavToken(state: CabinetState, token: string) {
    const invitation = invitations(state).find((item) => item.navToken === token);
    const row = invitation && state.rows.find((item) => item.id === invitation.rowId);
    return row ? { row, invitation } : null;
  }
  // Как navContext прототипа: ссылка получения ищется только в текущих приглашениях.
  function byReceiptToken(state: CabinetState, token: string) {
    const invitation = invitations(state).find(
      (item) => !item.replacedAt && item.receipt?.token === token,
    );
    const row = invitation && state.rows.find((item) => item.id === invitation.rowId);
    return row ? { row, invitation } : null;
  }

  function lookup(
    token: unknown,
    find: (state: CabinetState, token: string) => InvitationMatch | null,
  ) {
    limited();
    if (typeof token !== 'string' || !TOKEN.test(token)) {
      miss();
      return null;
    }
    const state = read();
    const found = find(state, token);
    if (!found) miss();
    return found ? { state, ...found } : null;
  }

  const dirOf = (state: CabinetState, row: Row) => directoryOf(state, row.obj);

  function contact(state: CabinetState, row: Row) {
    const manager = managerOf(dirOf(state, row), row);
    if (!manager) {
      const object = state.objects?.find((o) => o.id === row.obj);
      const c = organizationContact(state, object);
      return c && (c.phone || c.email)
        ? {
            kind: 'organization',
            // Контакт организации есть только у найденного объекта.
            name: object!.customer,
            phone: c.phone || '',
            email: c.email || '',
            hours: c.hours || '',
          }
        : null;
    }
    const c = manager?.contact;
    if (!c || !(c.phone || c.email)) return null;
    return {
      name: c.name || manager.name,
      phone: c.phone || '',
      email: c.email || '',
      hours: c.hours || '',
    };
  }

  // Проекция: номер/этаж/секция/доп. сведения, адрес объекта, контакт менеджера, сроки.
  function page(state: CabinetState, row: Row, invitation: ResidentInvitation): ResidentPage {
    const at = now();
    const npState = navigationState(rr(state, row), invitation, state.templates, at);
    if (npState === 'NP-01') return { state: 'NP-01' };
    const directory = dirOf(state, row);
    const body: ResidentPage = {
      state: npState,
      apartment: {
        number: row.number,
        address: directory.object.address,
        floor: row.floor ?? '',
        section: row.section ?? '',
        extra: row.residentExtra || '',
      },
      manager: contact(state, row),
      timeZone: directory.object.timeZone,
    };
    if (['NP-10', 'NP-30', 'NP-31', 'NP-32'].includes(npState)) {
      body.invitationValidUntil = invitation.expiresAt ? iso(invitation.expiresAt) : null;
    }
    if (npState === 'NP-31') {
      body.receipt = {
        // NP-31: действующая ссылка получения существует.
        url: receiptUrl(invitation.receipt!.token),
        validUntil: iso(invitation.receipt!.expiresAt),
      };
    }
    if (npState === 'NP-20') body.pollAfter = POLL_AFTER;
    return body;
  }

  function residentAudit(state: CabinetState, row: Row, text: string) {
    addAudit(state, {
      rowId: row.id,
      number: row.number,
      actor: 'Житель (эмуляция)',
      text,
      at: iso(now()),
    });
  }

  // Состояние PWA по ссылке получения: navState(ctx, short=true) прототипа.
  function receipt(state: CabinetState, row: Row, invitation: ResidentInvitation) {
    const at = now();
    const base = page(state, row, invitation);
    const npState = navigationState(rr(state, row), invitation, state.templates, at);
    const result: ResidentPage = { ...base, state: npState === 'NP-31' ? 'ready' : npState };
    delete result.receipt;
    if (npState !== 'NP-10') delete result.invitationValidUntil;
    if (['NP-30', 'NP-32'].includes(npState)) result.state = 'receipt-expired';
    if (result.state === 'ready') {
      // ready = NP-31: ссылка получения существует.
      result.authenticated = Boolean(invitation.receipt!.authenticated);
      result.validUntil = iso(invitation.receipt!.expiresAt);
    }
    // Ссылка возврата к приглашению (как в прототипе), кроме отозванных и истёкших.
    if (!['NP-10', 'NP-11', 'NP-12', 'NP-40'].includes(npState)) {
      result.invitationUrl = `#/resident/${invitation.navToken}`;
    }
    return result;
  }

  const npKeys = ['NP-30', 'NP-31', 'NP-32'];

  return {
    async getResidentPage({ token }: { token?: unknown }) {
      const found = lookup(token, byNavToken);
      return found ? page(found.state, found.row, found.invitation) : { state: 'NP-01' };
    },

    // navConfirmApartment прототипа: выдаёт ссылку получения на 10 минут (идемпотентно,
    // пока текущая не истекла).
    async confirmResidentApartment({ token }: { token?: unknown }) {
      const found = lookup(token, byNavToken);
      if (!found) return { state: 'NP-01' };
      const { state, row, invitation } = found;
      const at = now();
      if (!npKeys.includes(navigationState(rr(state, row), invitation, state.templates, at))) {
        return page(state, row, invitation);
      }
      if (!invitation.receipt || invitation.receipt.expiresAt <= at) {
        bump(state, ApiError);
        invitation.receipt = {
          token: randomToken(random),
          createdAt: at,
          expiresAt: at + RECEIPT_TTL_MS,
          authenticated: false,
        };
        invitation.addressConfirmedAt = iso(at);
        residentAudit(
          state,
          row,
          'Адрес подтверждён; выдана ссылка получения дома на 10 минут (демо)',
        );
        save(state);
      }
      return page(state, row, invitation);
    },

    // navWrongApartment прототипа: житель отзывает приглашение («это не моя квартира»).
    async rejectResidentApartment({ token }: { token?: unknown }) {
      const found = lookup(token, byNavToken);
      if (!found) return { state: 'NP-01' };
      const { state, row, invitation } = found;
      if (npKeys.includes(navigationState(rr(state, row), invitation, state.templates, now()))) {
        bump(state, ApiError);
        invitation.revokedAt = iso(now());
        invitation.revokedBy = { kind: 'resident' };
        invitation.revokeReason = 'Житель указал: это не моя квартира';
        invitation.receipt = null;
        residentAudit(
          state,
          row,
          'Навигационное приглашение автоматически отозвано: квартира не моя',
        );
        save(state);
      }
      return page(state, row, invitation);
    },

    // ---- Эмуляция PWA Салют (только демо; в продукте это внешний сервис УД) ----
    async getResidentReceipt({ token }: { token?: unknown }) {
      const found = lookup(token, byReceiptToken);
      return found ? receipt(found.state, found.row, found.invitation) : { state: 'NP-01' };
    },

    async loginResidentReceipt({ token }: { token?: unknown }) {
      const found = lookup(token, byReceiptToken);
      if (!found) return { state: 'NP-01' };
      const { state, row, invitation } = found;
      const current = invitation.receipt!;
      if (receipt(state, row, invitation).state === 'ready' && !current.authenticated) {
        bump(state, ApiError);
        current.authenticated = true;
        current.demoAccount = 'resident-demo';
        save(state);
      }
      return receipt(state, row, invitation);
    },

    async receiveResidentHome({ token }: { token?: unknown }) {
      const found = lookup(token, byReceiptToken);
      if (!found) return { state: 'NP-01' };
      const { state, row, invitation } = found;
      const view = receipt(state, row, invitation);
      if (view.state === 'ready' && invitation.receipt!.authenticated) {
        const at = iso(now());
        bump(state, ApiError);
        row.resident = true;
        row.residentReceivedAt = at;
        row.residentAccount = 'resident-demo';
        invitation.receivedAt = at;
        invitation.receipt!.usedAt = at;
        residentAudit(state, row, 'Дом успешно получен в PWA (эмуляция)');
        // Снимок факта передачи для архива УК (archive_handoff): записывается атомарно вместе
        // с получением, имя ответственного фиксируется на момент передачи. Без токенов и id
        // приглашения.
        row.handoffReceipt = {
          receivedAt: at,
          responsibleName: (state.people || []).find((p) => p.id === row.responsible)?.name || null,
          invitationIssuedAt: invitation.createdAt || null,
        };
        save(state);
      }
      return receipt(state, row, invitation);
    },
  };
}
