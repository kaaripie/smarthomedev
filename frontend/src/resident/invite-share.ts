// Материалы приглашения для сотрудника: текст, .txt, PNG 800×1000 с QR и копирование
// в буфер обмена. Только браузерные функции; данные — из карточки приглашения API ЛК
// (share доступен только ответственному менеджеру).
import { paintQr, qrMatrix } from './qr.ts';
import { invitationExpiryText, residentInviteText } from './invitation-rules.ts';
import type { InvitationShare, InvitationSummary } from '../api/types/index.ts';

/** Карточка приглашения с материалами (share есть только у ответственного менеджера). */
export interface ShareableInvitation {
  number: string;
  share: InvitationShare;
  invitation?: Pick<InvitationSummary, 'expiresAt'> | null;
}
type Measure = (text: string) => number;

// Контекст 2d нового canvas в браузере есть всегда.
const context2d = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!;

export function absoluteLink(url: string, base = globalThis.location?.href ?? '') {
  return url.startsWith('#') ? `${base.split('#')[0]}${url}` : url;
}

export function shareText(view: ShareableInvitation) {
  return residentInviteText({
    address: view.share.address,
    number: view.number,
    link: absoluteLink(view.share.url),
    expiryText: invitationExpiryText(
      view.invitation?.expiresAt ? { expiresAt: view.invitation.expiresAt } : null,
      view.share.timeZone,
    ),
  });
}

// Строки текста по ширине: жадный перенос по словам, не больше `limit` строк (последняя —
// с многоточием). Возвращает массив строк; рисует вызывающий.
export function fitLines(measure: Measure, text: unknown, width: number, limit: number) {
  const lines: string[] = [];
  let current = '';
  for (const word of String(text ?? '')
    .split(/\s+/)
    .filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && measure(candidate) > width) {
      lines.push(current);
      current = word;
    } else current = candidate;
  }
  if (current) lines.push(current);
  if (lines.length <= limit) return lines;
  const kept = lines.slice(0, limit);
  let last = kept[limit - 1];
  while (last && measure(`${last}…`) > width) last = last.slice(0, -1);
  kept[limit - 1] = `${last.trimEnd()}…`;
  return kept;
}

// Печатная карточка приглашения 800×1000 (PNG): шапка, адрес и номер квартиры, QR навигационной
// ссылки в рамке, подсказка и срок действия. Палитра — нейтральные и акцентный цвета темы
// SDDS Serv (светлая), чтобы карточка совпадала с кабинетом; QR — тёмный по белому.
const CARD: Readonly<
  Record<'width' | 'height' | 'pad', number> &
    Record<'page' | 'ink' | 'muted' | 'accent' | 'frame' | 'font', string>
> = Object.freeze({
  width: 800,
  height: 1000,
  pad: 56,
  page: '#f9f9f9',
  ink: '#171717',
  muted: '#5c5c5c',
  accent: '#1a9e32',
  frame: '#e3e3e3',
  font: '"SB Sans Text", Arial, sans-serif',
});

export function drawInviteCanvas(view: ShareableInvitation) {
  const canvas = document.createElement('canvas');
  canvas.width = CARD.width;
  canvas.height = CARD.height;
  const ctx = context2d(canvas);
  const inner = CARD.width - CARD.pad * 2;
  const text = (
    value: unknown,
    {
      size,
      weight = 400,
      color = CARD.ink,
      top,
      limit = 1,
      leading = 1.35,
    }: {
      size: number;
      weight?: number;
      color?: string;
      top: number;
      limit?: number;
      leading?: number;
    },
  ) => {
    ctx.font = `${weight} ${size}px ${CARD.font}`;
    ctx.fillStyle = color;
    const lines = fitLines((line) => ctx.measureText(line).width, value, inner, limit);
    lines.forEach((line, i) => ctx.fillText(line, CARD.pad, top + i * Math.round(size * leading)));
    return top + lines.length * Math.round(size * leading);
  };

  ctx.fillStyle = CARD.page;
  ctx.fillRect(0, 0, CARD.width, CARD.height);
  ctx.fillStyle = CARD.accent;
  ctx.fillRect(0, 0, CARD.width, 12);
  ctx.textBaseline = 'top';

  let top = text('Ваш умный дом', { size: 34, weight: 700, top: 52 });
  top = text(view.share.address, { size: 22, color: CARD.muted, top: top + 14, limit: 2 });
  text(`Квартира ${view.number}`, { size: 30, weight: 700, top: top + 18 });

  const side = 420;
  const qrTop = 300;
  const qrLeft = (CARD.width - side) / 2;
  ctx.fillStyle = CARD.frame;
  ctx.fillRect(qrLeft - 2, qrTop - 2, side + 4, side + 4);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(qrLeft, qrTop, side, side);
  paintQr(ctx, qrMatrix(absoluteLink(view.share.url)), {
    x: qrLeft,
    y: qrTop,
    side,
    dark: CARD.ink,
  });

  top = text(
    'Отсканируйте QR и проверьте адрес квартиры. На странице получите ссылку для входа в PWA Салют.',
    { size: 21, top: qrTop + side + 36, limit: 3 },
  );
  text(
    invitationExpiryText(
      view.invitation?.expiresAt ? { expiresAt: view.invitation.expiresAt } : null,
      view.share.timeZone,
    ),
    { size: 19, color: CARD.muted, top: top + 16, limit: 2 },
  );
  text('Демонстрация приглашения · SberDevices', {
    size: 16,
    color: CARD.muted,
    top: CARD.height - CARD.pad,
  });
  return canvas;
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export const inviteFileName = (view: Pick<ShareableInvitation, 'number'>, ext: string) =>
  `Приглашение-квартира-${view.number}.${ext}`;

export function saveInviteText(view: ShareableInvitation) {
  downloadBlob(
    inviteFileName(view, 'txt'),
    new Blob([shareText(view)], { type: 'text/plain;charset=utf-8' }),
  );
}

export function saveInviteImage(view: ShareableInvitation) {
  return new Promise<boolean>((resolve) => {
    drawInviteCanvas(view).toBlob((blob) => {
      if (blob) downloadBlob(inviteFileName(view, 'png'), blob);
      resolve(Boolean(blob));
    }, 'image/png');
  });
}

// Копирование: Clipboard API, при отказе — выделение текста и execCommand (старые браузеры,
// http без защищённого контекста). Возвращает true при успехе.
export async function copyText(
  text: string,
  fallbackElement?: HTMLInputElement | HTMLTextAreaElement | null,
) {
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Переходим к запасному способу.
  }
  if (!fallbackElement) return false;
  try {
    fallbackElement.focus();
    fallbackElement.select();
    return document.execCommand('copy');
  } catch {
    return false;
  }
}
