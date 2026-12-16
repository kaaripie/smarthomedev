// Содержимое документов упаковки (UC-10): пломба комплекта и PDF квартиры.
// Чистая серверная проекция: строки и таблицы вычисляются из текущих row + snapshot + справочников.
// Браузер только рисует их (kit-pdf.ts) и не досчитывает состав сам.
// Тексты — дословно из прототипа v8.12 (packingSeal, packingMeta, buildKitDocumentPDF).

import type { CabinetObject, CabinetState, Position, Row, Template } from '../types/domain.ts';
import { configuration } from '../template-versions.ts';
import { workers } from '../domain.ts';
import {
  catalogV812,
  categoryOf,
  model,
  typeName,
  type Catalog,
} from '../template_editor/catalog.ts';
import {
  channelLabel,
  ensureChannels,
  physicalChannels,
  roomName,
} from '../template_editor/compatibility.ts';

let catalog: Catalog | null = null;
const cat = () => (catalog ||= catalogV812());

export const SEAL_TITLE = 'КОМПЛЕКТ УМНОЙ КВАРТИРЫ';
export const DOCUMENT_TITLE = 'Комплект и схема размещения';
export const PROCEDURE = Object.freeze([
  'До монтажа сверьте квартиру, количество приборов, коды и S/N со списком.',
  'Размещайте приборы по кодам схемы. Если кода нет на плане или данные расходятся, уточните у ответственного инженера; не выбирайте место самостоятельно.',
  'После установки сверьте коды и комнаты; проверьте монтаж по утверждённой проектной документации и инструкциям конкретных моделей.',
  'Этот лист фиксирует подготовленный комплект, но не подтверждает выполненный монтаж или приёмку и не заменяет инструкции производителей.',
]);

export const sealFileName = (number: string | number) => 'KIT-' + number + '-seal.pdf';
export const documentFileName = (number: string | number) => 'KIT-' + number + '-document.pdf';

const vlab = (t: Pick<Template, 'version' | 'rev'>) => 'v' + t.version + (t.rev ? '.' + t.rev : '');

export function objectOf(
  state: CabinetState,
  row: Row,
): Partial<Pick<CabinetObject, 'id' | 'name' | 'address'>> {
  // На сервере — state.objects; в DTO реестра — objectInfo текущего объекта (те же поля).
  const found = (state.objects || []).find((o) => o?.id === row?.obj);
  if (found) return found;
  return state.objectInfo && state.objectInfo.id === row?.obj ? state.objectInfo : {};
}

/** Имя сборщика из справочника людей ЛК; без справочника — идентификатор, а не выдуманное имя. */
export function personName(state: CabinetState, id: string | null | undefined) {
  const list = [
    ...(state.people || []),
    ...(state.workers || []),
    ...(state.cardPeople || []),
    ...workers,
  ];
  return list.find((p) => p?.id === id)?.name || id || 'Не указан';
}

const modelName = (p: Position) => model(cat(), p.model)?.name || p.model;
const showIdentity = (p: Position) => ['head', 'switch'].includes(categoryOf(cat(), p));

/** S/N экземпляра: только из подтверждённых привязок assembly_flow. */
function serial(row: Row, code: string) {
  const b = row.headBindings?.[code];
  if (b?.status === 'confirmed' && b.sn) return b.sn;
  const d = row.deviceBindings?.[code];
  if (d?.sn) return d.sn;
  return row.bound?.[code] ? 'Не сохранён' : 'Не назначен';
}

export type SealModel = NonNullable<ReturnType<typeof sealModel>>;
export type KitDocument = NonNullable<ReturnType<typeof kitDocumentModel>>;

/** Строки пломбы (packingSeal). Не хватает этажа/секции — как в эталоне, это зафиксированный риск. */
export function sealModel(state: CabinetState, row: Row) {
  const t = configuration(row, state.templates);
  if (!t) return null;
  const o = objectOf(state, row);
  return {
    title: SEAL_TITLE,
    lines: [
      o.name || '',
      o.address || '',
      'Квартира ' + row.number + ' · KIT-' + row.number,
      'Физических приборов: ' + (t.positions || []).length,
      'Сборщик: ' + personName(state, row.worker),
    ],
    fileName: sealFileName(row.number),
    alt: 'Пломба комплекта квартиры ' + row.number,
  };
}

/** Реквизиты (packingMeta). */
export function documentMeta(state: CabinetState, row: Row, t: Pick<Template, 'name'>) {
  const o = objectOf(state, row);
  return [
    o.name || '',
    o.address || '',
    'Квартира ' + row.number + ' · этаж ' + (row.floor ?? '—') + ' · секция ' + (row.section ?? 1),
    'Комплект KIT-' + row.number + ' · шаблон ' + (t.name || '') + ' · версия ' + row.version,
    'Сборщик: ' + personName(state, row.worker),
  ];
}

const pinRooms = (t: Template, p: Position) => {
  const q = ensureChannels(cat(), p);
  // При двух и более каналах ensureChannels заполняет channels.
  const ids = physicalChannels(cat(), p) > 1 ? q.channels!.map((c) => c.room) : [p.room];
  return [...new Set(ids.map((id) => roomName(t, id)))].join(', ');
};
const pinDeviceNames = (p: Position) =>
  physicalChannels(cat(), p) > 1
    ? ensureChannels(cat(), p)
        .channels!.map((c) => c.name)
        .join(' / ')
    : p.name;

/** Содержимое PDF квартиры (buildKitDocumentPDF) без рисования. */
export function kitDocumentModel(state: CabinetState, row: Row) {
  const t = configuration(row, state.templates);
  if (!t) return null;
  const positions = t.positions || [];
  const groups = new Map();
  for (const d of positions) {
    const key = typeName(cat(), d) + ' | ' + modelName(d);
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  const pins = Array.isArray(t.pins) ? t.pins : [];
  const notes = pins
    .filter(
      (pin) =>
        typeof pin?.note === 'string' &&
        pin.note.trim() &&
        positions.some((d) => d.code === pin.code),
    )
    .sort(
      (a, b) =>
        positions.findIndex((d) => d.code === a.code) -
        positions.findIndex((d) => d.code === b.code),
    )
    .map((pin) => {
      // Фильтр выше оставил только отметки позиций состава.
      const p = positions.find((d) => d.code === pin.code)!;
      return {
        heading: pin.code + ' · ' + pinRooms(t, p) + ' — ' + pinDeviceNames(p),
        lines: String(pin.note)
          .split('\n')
          .map((x) => x.trim() || ' '),
      };
    });
  return {
    title: DOCUMENT_TITLE,
    subtitle: 'Квартира ' + row.number + ' · KIT-' + row.number,
    meta: documentMeta(state, row, t),
    composition: {
      heading: '1. Физический состав',
      headers: ['Тип', 'Модель', 'Количество'],
      widths: [340, 620, 140],
      rows: [...groups].map(([key, n]) => [...key.split(' | '), String(n)]),
      total: 'Итого физических приборов (позиций в коробке): ' + positions.length,
      note: 'Многоканальный прибор учитывается один раз.',
    },
    layout: {
      heading: '2. Схема размещения',
      revision:
        'Редакция размещения: ' +
        vlab(t) +
        (t.layoutAt ? ' от ' + new Date(t.layoutAt).toLocaleDateString('ru-RU') : ''),
      demoNote: t.image ? '' : 'Демонстрационная схема из прототипа — не рабочий монтажный план.',
      image: t.image || null,
      pins: pins.map((p) => ({ code: p.code, x: Number(p.x), y: Number(p.y) })),
      pinSize: t.pinSize || 'M',
      missing: positions.filter((d) => !pins.some((pin) => pin.code === d.code)).map((d) => d.code),
      notesHeading: 'Комментарии к размещению',
      notes,
    },
    codes: {
      heading: '3. Соответствие кодов и устройств',
      headers: ['Код', 'Тип / модель', 'Комната / каналы', 'Голова', 'S/N'],
      widths: [80, 310, 260, 100, 350],
      rows: positions.map((d) => {
        const multi = physicalChannels(cat(), d) > 1;
        const rooms = multi
          ? ensureChannels(cat(), d)
              .channels!.map(
                (ch) =>
                  channelLabel(cat(), d, ch.index) +
                  ': ' +
                  ch.name +
                  ' (' +
                  roomName(t, ch.room) +
                  ')',
              )
              .join('; ')
          : roomName(t, d.room);
        return [
          d.code,
          typeName(cat(), d) + ' / ' + modelName(d),
          rooms,
          d.parent || '—',
          showIdentity(d) ? serial(row, d.code) : '—',
        ];
      }),
    },
    procedure: { heading: '4. Порядок сверки', lines: [...PROCEDURE] },
    fileName: documentFileName(row.number),
  };
}

export function missingPinsText(codes: string[]) {
  return codes.length
    ? 'Нет отметок на плане: ' + codes.join(', ') + '. Уточните размещение у инженера.'
    : '';
}
