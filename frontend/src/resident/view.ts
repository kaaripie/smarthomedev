// Модель экрана навигационной страницы жителя. Тексты рабочих состояний — дословно из
// прототипа v8.12 (renderResidentPage); технические NP-50/51/52 — из документа v8.12, 9.5.

import type { ResidentPageView, ResidentReceiptView } from './contract.ts';

/** Ответ страницы или эмуляции PWA после белого списка (contract.ts). */
export type ScreenPage = { state: string } & Partial<Omit<ResidentPageView, 'state'>> &
  Partial<Omit<ResidentReceiptView, 'state'>>;
type Moment = string | number | Date;

export interface ScreenNotice {
  kind: string;
  text: string;
}
export interface ScreenAction {
  id: string;
  label: string;
  view: string;
  busyLabel?: string;
  autoFocus?: boolean;
}
/** Модель экрана страницы жителя для ResidentPage.jsx. */
export interface ResidentScreen {
  state: string;
  title: string;
  busy: boolean;
  apartment: { number: string; address: string; meta: string } | null;
  notice: ScreenNotice | null;
  heading: string | null;
  paragraphs: string[];
  muted: string[];
  receipt: { url: string; label: string; validUntil: string; until: string } | null;
  expiry: string | null;
  actions: ScreenAction[];
  backLink: { url: string; label: string } | null;
  contacts: { head: string; manager: ScreenPage['manager'] } | null;
}

export const CONTACTS_UNAVAILABLE =
  'Контакты менеджера пока не указаны. Обратитесь к тому, кто передал вам эту ссылку.';
export const DEMO_NOTE =
  'Демонстрация: вызовы бекенда УД, вход в PWA и получение дома эмулируются. Это не реальная передача.';
const HELP_HEAD = 'Что-то не получается?';
const CONTACT_MANAGER =
  'Эта ссылка больше не действует. Свяжитесь с ответственным менеджером, чтобы уточнить детали и получить новую ссылку.';
const NOT_READY =
  'Подготовка умного дома ещё не завершена, получить дом сейчас нельзя. Свяжитесь с ответственным менеджером.';

export function formatDateTime(iso: Moment, timeZone = 'Europe/Moscow') {
  return new Date(iso).toLocaleString('ru-RU', { timeZone });
}

export function formatTime(iso: Moment, timeZone = 'Europe/Moscow') {
  return new Date(iso).toLocaleTimeString('ru-RU', { timeZone });
}

export function countdownText(validUntil: Moment, now = Date.now()) {
  const secs = Math.max(0, Math.ceil((new Date(validUntil).getTime() - now) / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} осталось`;
}

export function apartmentMeta({
  floor,
  section,
  extra,
}: {
  floor?: string | number | null;
  section?: string | number | null;
  extra?: string | null;
}) {
  const parts: string[] = [];
  if (floor !== '' && floor != null) parts.push(`этаж ${floor}`);
  if (section !== '' && section != null) parts.push(`секция ${section}`);
  let text = parts.join(', ');
  if (extra) text += (text ? ' · ' : '') + extra;
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

export function telHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

export function invitationExpiryText(page: Pick<ScreenPage, 'invitationValidUntil' | 'timeZone'>) {
  return page.invitationValidUntil
    ? `Действует до ${formatDateTime(page.invitationValidUntil, page.timeZone)}`
    : 'Срок действия не ограничен';
}

function contacts(page: ScreenPage, head?: string) {
  return {
    head:
      head ||
      (page.manager?.kind === 'organization'
        ? 'Контакты застройщика'
        : page.manager
          ? 'Ответственный менеджер'
          : 'Нужна помощь?'),
    manager: page.manager,
  };
}

function base(page: ScreenPage, title: string): ResidentScreen {
  return {
    state: page.state,
    title,
    busy: false,
    apartment: page.apartment
      ? {
          number: page.apartment.number,
          address: page.apartment.address,
          meta: apartmentMeta(page.apartment),
        }
      : null,
    notice: null,
    heading: null,
    paragraphs: [],
    muted: [],
    receipt: null,
    expiry: null,
    actions: [],
    backLink: null,
    contacts: null,
  };
}

const errorScreen = (page: ScreenPage, title: string, text: string): ResidentScreen => ({
  ...base(page, title),
  notice: { kind: 'error', text },
  contacts: contacts(page),
});

// Технические состояния: квартира и контакты не показываются.
export function technicalScreen(kind: string, retryAfter = 600): ResidentScreen {
  const screen = base({ state: kind }, '');
  if (kind === 'NP-50') {
    return {
      ...screen,
      title: 'Проверяем ссылку…',
      busy: true,
      paragraphs: ['Это займёт несколько секунд.'],
    };
  }
  if (kind === 'NP-52') {
    return {
      ...screen,
      title: 'Слишком много попыток',
      notice: {
        kind: 'warning',
        text: 'Повторите через ' + Math.max(1, Math.ceil(retryAfter || 600)) + ' с.',
      },
    };
  }
  return {
    ...screen,
    state: 'NP-51',
    title: 'Не удаётся загрузить страницу',
    notice: {
      kind: 'error',
      text: 'Проверьте подключение к интернету и обновите страницу. Ваше приглашение при этом не пострадало.',
    },
    actions: [{ id: 'reload', label: 'Обновить страницу', view: 'primary' }],
  };
}

export function residentScreen(page: ScreenPage): ResidentScreen {
  switch (page.state) {
    case 'NP-01':
      return {
        ...base({ state: 'NP-01' }, 'Ссылка не работает'),
        notice: {
          kind: 'error',
          text: 'Мы не нашли приглашение по этой ссылке. Проверьте, что ссылка скопирована полностью. Если не получается, обратитесь к тому, кто вам её передал.',
        },
      };
    case 'NP-40':
      return {
        ...base(page, 'Дом уже получен'),
        notice: { kind: 'success', text: '✓ Дом уже получен' },
        paragraphs: [
          'Умный дом передан жителю. Новые ссылки получения больше не выдаются.',
          'Если дом получили не вы или у вас не получается завершить настройку, свяжитесь с ответственным менеджером.',
        ],
        contacts: contacts(page),
      };
    case 'NP-11':
      return errorScreen(page, 'Приглашение отозвано', CONTACT_MANAGER);
    case 'NP-12':
      return errorScreen(
        page,
        'Приглашение отозвано',
        `Вы ответили, что это не ваша квартира. ${CONTACT_MANAGER}`,
      );
    case 'NP-10':
      return errorScreen(
        page,
        'Срок приглашения истёк',
        `Приглашение действовало до ${formatDateTime(page.invitationValidUntil!, page.timeZone)}. Получить дом по этой ссылке больше нельзя. Попросите ответственного менеджера выдать новое приглашение.`,
      );
    case 'NP-21':
      return errorScreen(page, 'Квартира пока не готова', NOT_READY);
    case 'NP-20':
      return errorScreen(
        page,
        'Получение дома временно недоступно',
        'По квартире сейчас выполняются работы. Пока они не закончены, получить дом нельзя. Приглашение сохранено, срок его действия не продлевается. Когда работы закончатся, эта же ссылка снова предложит получить дом. Узнать сроки можно у ответственного менеджера.',
      );
    case 'NP-30':
      return {
        ...base(page, 'Получение умного дома'),
        paragraphs: [
          'Проверьте номер квартиры и адрес. Если всё верно, нажмите «Да, это моя квартира»: мы покажем ссылку для входа в Салют. Эта кнопка ничего не передаёт — дом перейдёт к вам только после входа в Салют и подтверждения.',
        ],
        muted: [
          'Для получения нужен аккаунт Салют. Если его нет, вы сможете создать его на следующем шаге.',
        ],
        actions: [
          {
            id: 'confirm',
            label: 'Да, это моя квартира',
            busyLabel: 'Получаем ссылку…',
            view: 'primary',
          },
          { id: 'reject', label: 'Нет, это не моя квартира', view: 'secondary' },
        ],
        expiry: invitationExpiryText(page),
        contacts: contacts(page, HELP_HEAD),
      };
    case 'NP-31':
      return {
        ...base(page, 'Получение умного дома'),
        notice: { kind: 'success', text: 'Адрес подтверждён' },
        heading: 'Получите дом в течение 10 минут',
        paragraphs: [
          'Нажмите кнопку или отсканируйте QR-код, войдите в аккаунт Салют (если его нет, создайте) и подтвердите получение дома.',
        ],
        // NP-31: receipt обязателен (projectResidentPage), NP-10: invitationValidUntil.
        receipt: {
          url: page.receipt!.url,
          label: 'Открыть Салют и получить дом',
          validUntil: page.receipt!.validUntil,
          until: `Ссылка действительна до ${formatTime(page.receipt!.validUntil, page.timeZone)}`,
        },
        actions: [{ id: 'reject', label: 'Нет, это не моя квартира', view: 'secondary' }],
        expiry: invitationExpiryText(page),
        contacts: contacts(page, HELP_HEAD),
      };
    case 'NP-32':
      return {
        ...base(page, 'Получение умного дома'),
        notice: {
          kind: 'warning',
          text: 'Прошло больше 10 минут: предыдущая ссылка получения дома истекла. Приглашение продолжает действовать — получите новую ссылку.',
        },
        actions: [
          {
            id: 'renew',
            label: 'Получить новую ссылку',
            busyLabel: 'Получаем ссылку…',
            view: 'primary',
          },
          { id: 'reject', label: 'Нет, это не моя квартира', view: 'secondary' },
        ],
        expiry: invitationExpiryText(page),
        contacts: contacts(page, HELP_HEAD),
      };
    default:
      return technicalScreen('NP-51');
  }
}

// Когда страницу нужно перечитать без действий жителя (мс до события) или null.
export function refreshDelay(page: ScreenPage, now = Date.now()) {
  const moments: number[] = [];
  if (page.state === 'NP-20') moments.push(now + (page.pollAfter ?? 60) * 1000);
  if (page.invitationValidUntil && ['NP-30', 'NP-31', 'NP-32'].includes(page.state)) {
    moments.push(new Date(page.invitationValidUntil).getTime());
  }
  if (page.state === 'NP-31') moments.push(new Date(page.receipt!.validUntil).getTime());
  if (!moments.length) return null;
  // setTimeout ограничен 2^31-1 мс; дальние сроки перепроверяются раз в сутки.
  return Math.min(Math.max(0, Math.min(...moments) - now) + 250, 24 * 60 * 60 * 1000);
}

// NP-33 (прототип: navWrongAsk) — подтверждение отказа «не моя квартира».
export function wrongApartmentScreen(page: ScreenPage): ResidentScreen {
  return {
    ...base(page, 'Получение умного дома'),
    heading: 'Это не ваша квартира?',
    paragraphs: [
      'Если вы подтвердите, приглашение будет отозвано и получить дом по этой ссылке станет нельзя. Ответственный менеджер увидит, что приглашение отозвано, и сможет выдать правильное.',
      'Если вы нажали случайно, вернитесь на страницу.',
    ],
    actions: [
      { id: 'reject-cancel', label: 'Вернуться', view: 'primary', autoFocus: true },
      { id: 'reject-confirm', label: 'Да, отозвать приглашение', view: 'danger' },
    ],
  };
}

// NP-35 (документ v8.12, 9.5) — платформа не выдала ссылку получения.
export function receiptFailureScreen(
  page: ScreenPage,
  supportCode?: string | null,
): ResidentScreen {
  const tail = supportCode
    ? `Если ошибка повторяется, сообщите ответственному менеджеру код: ${supportCode}.`
    : 'Если ошибка повторяется, сообщите об этом ответственному менеджеру.';
  return {
    ...base(page, 'Не удалось получить ссылку'),
    state: 'NP-35',
    notice: {
      kind: 'error',
      text: `Это временная проблема. Подождите минуту и нажмите «Повторить». Приглашение продолжает действовать. ${tail}`,
    },
    actions: [{ id: 'retry', label: 'Повторить', busyLabel: 'Получаем ссылку…', view: 'primary' }],
    contacts: contacts(page, HELP_HEAD),
  };
}

const BACK_LABEL = 'Вернуться к приглашению';

// Эмуляция PWA «Салют» по ссылке получения (#/receive/<token>), прототип renderResidentPage.
export function receiptScreen(receipt: ScreenPage): ResidentScreen {
  const back = receipt.invitationUrl ? { url: receipt.invitationUrl, label: BACK_LABEL } : null;
  switch (receipt.state) {
    case 'ready': {
      const common = {
        ...base(receipt, 'Получение дома в Салют'),
        state: receipt.authenticated ? 'PWA-AUTH' : 'PWA-LOGIN',
        // ready: validUntil обязателен (projectResidentReceipt).
        expiry: `До ${formatTime(receipt.validUntil!, receipt.timeZone)}`,
        contacts: contacts(receipt, HELP_HEAD),
      };
      return receipt.authenticated
        ? {
            ...common,
            paragraphs: [
              'Вы авторизованы в PWA Салют (эмуляция).',
              'Получение дома закрепит его за вашим аккаунтом. Рабочий доступ организаций к квартире прекратится.',
            ],
            actions: [{ id: 'receive', label: 'Получить дом (эмуляция)', view: 'primary' }],
          }
        : {
            ...common,
            paragraphs: [
              'Войдите в Салют, чтобы получить дом. Если аккаунта нет, его можно создать здесь же. Ссылка действует 10 минут с момента выдачи.',
            ],
            actions: [{ id: 'login', label: 'Авторизоваться в PWA (эмуляция)', view: 'primary' }],
          };
    }
    case 'receipt-expired':
      return {
        ...errorScreen(
          receipt,
          'Ссылка получения дома истекла',
          'Ссылка получения дома действует 10 минут и уже истекла. Вернитесь на страницу приглашения и получите новую ссылку.',
        ),
        state: 'PWA-EXPIRED',
        backLink: back,
      };
    case 'NP-20':
    case 'NP-21':
      return { ...residentScreen(receipt), backLink: back };
    default:
      return residentScreen(receipt);
  }
}
