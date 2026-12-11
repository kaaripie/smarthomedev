// Контракт ответа публичной навигационной страницы жителя (документ v8.12, 9.5).
// Сервер возвращает готовое состояние; клиент дополнительно пропускает ответ через
// белый список полей, чтобы на страницу никогда не попали данные жителя, внутренние
// идентификаторы, коды приглашений, причины работ или авторы действий.

export class ResidentApiError extends Error {
  code: string;
  retryAfter: number | null;
  status: number;
  supportCode: string | null;
  constructor(
    code: string,
    message: string,
    {
      retryAfter = null,
      status = 0,
      supportCode = null,
    }: { retryAfter?: number | null; status?: number; supportCode?: unknown } = {},
  ) {
    super(message);
    this.name = 'ResidentApiError';
    this.code = code;
    this.retryAfter = retryAfter;
    this.status = status;
    // Безопасный код для поддержки (NP-35): без токенов и имён систем.
    this.supportCode = safeSupportCode(supportCode);
  }
}

export const RESIDENT_STATES: readonly string[] = Object.freeze([
  'NP-01',
  'NP-10',
  'NP-11',
  'NP-12',
  'NP-20',
  'NP-21',
  'NP-30',
  'NP-31',
  'NP-32',
  'NP-40',
]);

const WITH_INVITATION_EXPIRY = new Set(['NP-10', 'NP-30', 'NP-31', 'NP-32']);
const DEFAULT_TIME_ZONE = 'Europe/Moscow';
const LIMITS = {
  number: 20,
  address: 300,
  floor: 20,
  section: 20,
  extra: 200,
  name: 80,
  phone: 30,
  email: 120,
  hours: 80,
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\+?[\d\s()\-.]+$/;

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const contractError = () =>
  new ResidentApiError('CONTRACT', 'Некорректный ответ сервера навигационной страницы');

function line(value: unknown, limit: number) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string') return '';
  // Управляющие символы недопустимы в отображаемых строках.
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return clean.length > limit ? '' : clean;
}

function instant(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function timeZone(value: unknown) {
  if (typeof value !== 'string' || !value) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone: value });
    return value;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

function apartment(value: unknown) {
  if (!record(value)) throw contractError();
  const result = {
    number: line(value.number, LIMITS.number),
    address: line(value.address, LIMITS.address),
    floor: line(value.floor, LIMITS.floor),
    section: line(value.section, LIMITS.section),
    extra: line(value.extra, LIMITS.extra),
  };
  if (!result.number) throw contractError();
  return result;
}

function phoneOk(value: string) {
  if (!PHONE.test(value)) return false;
  const digits = value.replace(/\D/g, '').length;
  return digits >= 10 && digits <= 15;
}

// Контакты ответственного менеджера — единственные сведения о людях на странице.
// Без телефона и e-mail контакт не показывается (как в прототипе).
function manager(value: unknown) {
  if (!record(value)) return null;
  const name = line(value.name, LIMITS.name);
  const phone = line(value.phone, LIMITS.phone);
  const email = line(value.email, LIMITS.email);
  const result = {
    name,
    ...(value.kind === 'organization' ? { kind: 'organization' } : {}),
    phone: phone && phoneOk(phone) ? phone : '',
    email: email && EMAIL.test(email) ? email : '',
    hours: line(value.hours, LIMITS.hours),
  };
  return result.name && (result.phone || result.email) ? result : null;
}

// Ссылка получения дома: внешняя https-ссылка (приложение Салют) или, в демо, маршрут
// эмуляции в том же документе. Иные схемы (javascript:, data:, http:) отклоняются.
export function safeReceiptUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  if (/^#\/?receive\/[A-Za-z0-9_-]{32,128}$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function receipt(value: unknown) {
  if (!record(value)) throw contractError();
  const url = safeReceiptUrl(value.url);
  const validUntil = instant(value.validUntil);
  if (!url || !validUntil) throw contractError();
  return { url, validUntil };
}

function seconds(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Квартира на публичной странице: только отображаемые строки. */
export type ResidentApartment = ReturnType<typeof apartment>;
/** Контакт ответственного менеджера (без телефона и e-mail не показывается). */
export type ResidentManager = NonNullable<ReturnType<typeof manager>>;

/** Страница жителя после белого списка (NP-01 — только состояние). */
export interface ResidentPageView {
  state: string;
  apartment?: ResidentApartment;
  manager?: ResidentManager | null;
  timeZone?: string;
  invitationValidUntil?: string | null;
  receipt?: { url: string; validUntil: string };
  pollAfter?: number;
}

/** Демо-эмуляция PWA по ссылке получения: тот же белый список. */
export interface ResidentReceiptView {
  state: string;
  apartment?: ResidentApartment;
  manager?: ResidentManager | null;
  timeZone?: string;
  invitationUrl?: string | null;
  invitationValidUntil?: string | null;
  authenticated?: boolean;
  validUntil?: string | null;
}

export function projectResidentPage(body: unknown): ResidentPageView {
  if (!record(body) || !RESIDENT_STATES.includes(body.state as string)) throw contractError();
  const state = body.state as string;
  if (state === 'NP-01') return { state };
  const page: ResidentPageView = {
    state,
    apartment: apartment(body.apartment),
    manager: manager(body.manager),
    timeZone: timeZone(body.timeZone),
  };
  if (WITH_INVITATION_EXPIRY.has(state)) {
    if (body.invitationValidUntil == null && state !== 'NP-10') {
      page.invitationValidUntil = null;
    } else {
      page.invitationValidUntil = instant(body.invitationValidUntil);
      if (!page.invitationValidUntil) throw contractError();
    }
  }
  if (state === 'NP-31') page.receipt = receipt(body.receipt);
  if (state === 'NP-20') page.pollAfter = seconds(body.pollAfter, 5, 3600) ?? 60;
  return page;
}

export function safeSupportCode(value: unknown) {
  return typeof value === 'string' && /^[A-Z0-9-]{4,24}$/.test(value) ? value : null;
}

// Эмуляция PWA «Салют» по ссылке получения (только демо): тот же белый список полей.
export const RECEIPT_STATES: readonly string[] = Object.freeze([
  'ready',
  'receipt-expired',
  'NP-01',
  'NP-10',
  'NP-11',
  'NP-12',
  'NP-20',
  'NP-21',
  'NP-40',
]);

export function projectResidentReceipt(body: unknown): ResidentReceiptView {
  if (!record(body) || !RECEIPT_STATES.includes(body.state as string)) throw contractError();
  const state = body.state as string;
  if (state === 'NP-01') return { state };
  const result: ResidentReceiptView = {
    state,
    apartment: apartment(body.apartment),
    manager: manager(body.manager),
    timeZone: timeZone(body.timeZone),
    invitationUrl:
      typeof body.invitationUrl === 'string' &&
      /^#\/?resident\/[A-Za-z0-9_-]{32,128}$/.test(body.invitationUrl)
        ? body.invitationUrl
        : null,
  };
  if (state === 'NP-10') {
    result.invitationValidUntil = instant(body.invitationValidUntil);
    if (!result.invitationValidUntil) throw contractError();
  }
  if (state === 'ready') {
    result.authenticated = body.authenticated === true;
    result.validUntil = instant(body.validUntil);
    if (!result.validUntil) throw contractError();
  }
  return result;
}

export function retryAfterSeconds(value: unknown) {
  return seconds(typeof value === 'string' ? Number(value) : value, 1, 3600) ?? 600;
}
