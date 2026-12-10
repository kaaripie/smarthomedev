// Эмулятор API ЛК: приглашения жителя (UC-19), публичная навигационная страница (9.5) и
// эмуляция получения дома в PWA (UC-20/21). Работает над ТЕМ ЖЕ состоянием реестра, что и
// остальной демо-API ЛК (read/save из api/demo.mjs), поэтому выдача и отзыв менеджером
// сразу видны на публичной странице. Публичные методы не принимают роль, актора или
// сессию: единственный идентификатор доступа — длинный навигационный токен (или токен
// ссылки получения для эмуляции PWA). Наружу публичные методы отдают только поля контракта.
import {
  INVITATION_LIFETIMES,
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
} from './invitation-rules.mjs';
import { residentDirectory } from './directory.mjs';
import { organizationContact } from './organization-contact.mjs';
import { serviceOpenInState } from '../shipments_service/service-rules.mjs';

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 3;
const RATE_LOCK_MS = 10 * 60 * 1000;
const POLL_AFTER = 60;

const defaultRandom = (bytes) => globalThis.crypto.getRandomValues(bytes);

// navRandomToken прототипа: 18 случайных байт → 36 hex-символов.
export function randomToken(random = defaultRandom) {
  const bytes = new Uint8Array(18);
  random(bytes);
  return Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('');
}

const iso = (ms) => new Date(ms).toISOString();
const invitations = (state) => (state.residentInvitations ||= []);
const audit = (state) => (state.residentAudit ||= []);

function bump(state, ApiError) {
  if (!Number.isSafeInteger(state.revision + 1)) {
    throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
  }
  state.revision++;
}

function checkRevision(state, expectedRevision, ApiError) {
  if (expectedRevision !== undefined && expectedRevision !== state.revision) {
    throw new ApiError('CONFLICT', 'Данные изменились. Обновите карточку и повторите.');
  }
}

function blocked(ApiError, blocker) {
  const code = ['NO_INVITE_RIGHTS', 'NOT_RESPONSIBLE'].includes(blocker.reason)
    ? 'FORBIDDEN'
    : 'BLOCKED';
  const error = new ApiError(code, blocker.message);
  error.reason = blocker.reason;
  return error;
}

// Открытое сервисное обращение (UC-18) определяет владелец сервиса (shipments_service):
// открытая заявка в state.services или legacy-признак — fail closed. Правила получают копию
// строки с вычисленным service, исходная строка не меняется.
const ruleRow = (serviceOpenFor, state, row) =>
  row ? { ...row, service: Boolean(serviceOpenFor(row, state)) } : row;

function addAudit(state, { rowId, number, actor, text, at }) {
  // В журнале нет токенов и персональных данных жителя.
  audit(state).unshift({ at, rowId, actor, text: `Квартира ${number} · ${text}` });
}

// Операции сотрудника. Идентичность (actorId, role) и объект (objectId) берутся из сессии ЛК:
// в демо их подставляет адаптер кабинета, в HTTP — сервер из cookie-сессии. Клиент их не
// передаёт. Квартира должна принадлежать объекту сессии, иначе NOT_FOUND.
export function createResidentInvitationMethods({
  read,
  save,
  ApiError,
  directoryOf = residentDirectory,
  serviceOpenFor = serviceOpenInState,
  now = Date.now,
  random = defaultRandom,
  publicUrl = (token) => `#/resident/${token}`,
}) {
  const rr = (state, row) => ruleRow(serviceOpenFor, state, row);
  const context = (state, { role, actorId, objectId }) => ({
    role,
    actorId,
    catalog: state.templates,
    directory: directoryOf(state, objectId),
  });
  const objectRows = (state, objectId) => state.rows.filter((row) => row.obj === objectId);
  const findRow = (state, objectId, rowId) => {
    if (typeof rowId !== 'string' || !rowId) throw new ApiError('VALIDATION', 'Укажите квартиру');
    const row = objectRows(state, objectId).find((item) => item.id === rowId);
    if (!row) throw new ApiError('NOT_FOUND', 'Квартира не найдена');
    return row;
  };
  const rowIdList = (rowIds) => {
    if (
      !Array.isArray(rowIds) ||
      !rowIds.length ||
      rowIds.length > 500 ||
      rowIds.some((id) => typeof id !== 'string' || !id)
    ) {
      throw new ApiError('VALIDATION', 'Выберите квартиры');
    }
    return [...new Set(rowIds)];
  };
  // Сотрудник застройщика (менеджер или РП застройщика) с доступом к объекту.
  const staffOnly = (state, session) => {
    const directory = directoryOf(state, session.objectId);
    const me = [...directory.managers, ...directory.developers].find(
      (person) => person.id === session.actorId && person.member,
    );
    if (!['manager', 'dev'].includes(session.role) || !me) {
      throw new ApiError('FORBIDDEN', 'Нет права выдавать приглашения в этом объекте');
    }
    return directory;
  };
  const actorName = (directory, actorId) =>
    directory.managers.find((m) => m.id === actorId)?.name ||
    directory.developers.find((m) => m.id === actorId)?.name ||
    actorId;

  function responsibleView(directory, row, actorId) {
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
  function invitationView(state, row, session, { withShare = true } = {}) {
    const at = now();
    const ctx = context(state, session);
    const invitation = currentInvitation(state, row.id);
    const blocker = inviteBlocker(rr(state, row), ctx);
    const owner = isInvitationOwner(row, ctx);
    const status = invitationStatus(rr(state, row), invitation, state.templates, at);
    const view = {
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
      canAssign: session.role === 'dev' && Boolean(row.shipped) && !row.resident,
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
  function frozenGuard(rows) {
    if (rows.some((row) => row.resident)) {
      throw new ApiError('FORBIDDEN', 'Проект принят жителем. Изменения запрещены.');
    }
    return rows;
  }

  // Явный scope ответа (по образцу archiveProjection): объект и сотрудник — из сессии ЛК.
  const scopeOf = (session) => ({
    objectId: session.objectId,
    actorId: session.actorId,
    role: session.role,
  });

  function requireRevision(state, expectedRevision) {
    if (!Number.isSafeInteger(expectedRevision)) {
      throw new ApiError('VALIDATION', 'Не указана ревизия данных');
    }
    checkRevision(state, expectedRevision, ApiError);
  }

  return {
    async getInvitationOverview(session) {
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

    async getApartmentInvitation(session) {
      const state = read();
      staffOnly(state, session);
      return {
        ...scopeOf(session),
        revision: state.revision,
        ...invitationView(state, findRow(state, session.objectId, session.rowId), session),
      };
    },

    // issueResidentInvite прототипа: формирование или перевыпуск (replace) приглашения.
    async issueApartmentInvitation(session) {
      const { rowId, lifetime, replace = false, expectedRevision } = session;
      const state = read();
      const directory = staffOnly(state, session);
      if (!Object.hasOwn(INVITATION_LIFETIMES, lifetime)) {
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
        lifetime,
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
        text: `${prev ? 'Перевыпущено' : 'Сформировано'} навигационное приглашение; срок ${INVITATION_LIFETIMES[lifetime].toLowerCase()}`,
        at: iso(at),
      });
      save(state);
      return { revision: state.revision, ...invitationView(state, row, session) };
    },

    // revokeResidentInvite прототипа: только ответственный менеджер, до получения дома.
    async revokeApartmentInvitation(session) {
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
    async takeResponsibleApartments(session) {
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

    // commitAssignResponsible прототипа: РП застройщика назначает или снимает менеджера.
    async assignResponsibleManager(session) {
      const state = read();
      const directory = staffOnly(state, session);
      if (session.role !== 'dev') {
        throw new ApiError('FORBIDDEN', 'Назначает ответственного РП застройщика');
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
            { at, by: session.actorId, from: row.responsible || null, to },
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

    async getResidentAudit(session) {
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
  receiptUrl = (token) => `#/receive/${token}`,
  rateStore,
}) {
  const rr = (state, row) => ruleRow(serviceOpenFor, state, row);
  let limiter = { misses: [], until: 0 };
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
      const error = new ApiError('RATE_LIMITED', 'Слишком много попыток');
      error.retryAfter = Math.ceil((limiter.until - at) / 1000);
      throw error;
    }
  }
  const miss = () => {
    limiter.misses.push(now());
    persist();
  };

  function byNavToken(state, token) {
    const invitation = invitations(state).find((item) => item.navToken === token);
    const row = invitation && state.rows.find((item) => item.id === invitation.rowId);
    return row ? { row, invitation } : null;
  }
  // Как navContext прототипа: ссылка получения ищется только в текущих приглашениях.
  function byReceiptToken(state, token) {
    const invitation = invitations(state).find(
      (item) => !item.replacedAt && item.receipt?.token === token,
    );
    const row = invitation && state.rows.find((item) => item.id === invitation.rowId);
    return row ? { row, invitation } : null;
  }

  function lookup(token, find) {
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

  const dirOf = (state, row) => directoryOf(state, row.obj);

  function contact(state, row) {
    const manager = managerOf(dirOf(state, row), row);
    if (!manager) {
      const object = state.objects?.find((o) => o.id === row.obj);
      const c = organizationContact(state, object);
      return c && (c.phone || c.email)
        ? {
            kind: 'organization',
            name: object.customer,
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
  function page(state, row, invitation) {
    const at = now();
    const npState = navigationState(rr(state, row), invitation, state.templates, at);
    if (npState === 'NP-01') return { state: 'NP-01' };
    const directory = dirOf(state, row);
    const body = {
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
        url: receiptUrl(invitation.receipt.token),
        validUntil: iso(invitation.receipt.expiresAt),
      };
    }
    if (npState === 'NP-20') body.pollAfter = POLL_AFTER;
    return body;
  }

  function residentAudit(state, row, text) {
    addAudit(state, {
      rowId: row.id,
      number: row.number,
      actor: 'Житель (эмуляция)',
      text,
      at: iso(now()),
    });
  }

  // Состояние PWA по ссылке получения: navState(ctx, short=true) прототипа.
  function receipt(state, row, invitation) {
    const at = now();
    const base = page(state, row, invitation);
    const npState = navigationState(rr(state, row), invitation, state.templates, at);
    const result = { ...base, state: npState === 'NP-31' ? 'ready' : npState };
    delete result.receipt;
    if (npState !== 'NP-10') delete result.invitationValidUntil;
    if (['NP-30', 'NP-32'].includes(npState)) result.state = 'receipt-expired';
    if (result.state === 'ready') {
      result.authenticated = Boolean(invitation.receipt.authenticated);
      result.validUntil = iso(invitation.receipt.expiresAt);
    }
    // Ссылка возврата к приглашению (как в прототипе), кроме отозванных и истёкших.
    if (!['NP-10', 'NP-11', 'NP-12', 'NP-40'].includes(npState)) {
      result.invitationUrl = `#/resident/${invitation.navToken}`;
    }
    return result;
  }

  const npKeys = ['NP-30', 'NP-31', 'NP-32'];

  return {
    async getResidentPage({ token }) {
      const found = lookup(token, byNavToken);
      return found ? page(found.state, found.row, found.invitation) : { state: 'NP-01' };
    },

    // navConfirmApartment прототипа: выдаёт ссылку получения на 10 минут (идемпотентно,
    // пока текущая не истекла).
    async confirmResidentApartment({ token }) {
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
    async rejectResidentApartment({ token }) {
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
    async getResidentReceipt({ token }) {
      const found = lookup(token, byReceiptToken);
      return found ? receipt(found.state, found.row, found.invitation) : { state: 'NP-01' };
    },

    async loginResidentReceipt({ token }) {
      const found = lookup(token, byReceiptToken);
      if (!found) return { state: 'NP-01' };
      const { state, row, invitation } = found;
      if (receipt(state, row, invitation).state === 'ready' && !invitation.receipt.authenticated) {
        bump(state, ApiError);
        invitation.receipt.authenticated = true;
        invitation.receipt.demoAccount = 'resident-demo';
        save(state);
      }
      return receipt(state, row, invitation);
    },

    async receiveResidentHome({ token }) {
      const found = lookup(token, byReceiptToken);
      if (!found) return { state: 'NP-01' };
      const { state, row, invitation } = found;
      const view = receipt(state, row, invitation);
      if (view.state === 'ready' && invitation.receipt.authenticated) {
        const at = iso(now());
        bump(state, ApiError);
        row.resident = true;
        row.residentReceivedAt = at;
        row.residentAccount = 'resident-demo';
        invitation.receivedAt = at;
        invitation.receipt.usedAt = at;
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
