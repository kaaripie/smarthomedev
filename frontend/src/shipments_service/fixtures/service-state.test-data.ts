// Тестовые данные модуля (только node --test; в сборку не попадают).
import type { CabinetState, Template } from '../../types/domain.ts';
import { syncServiceMirror } from '../service-rules.ts';
// Демоданные стенда области «Отгрузки» (по сиду прототипа v8.12, объект o1).
// Фикстура: шаблон без позиций (как в исходных данных теста), отсюда приведение к Template.
const tpl = (id: string, name: string, version: number) =>
  ({ id, family: id, name, obj: 'o1', version, published: true }) as Template;
export const harnessTemplates = [tpl('t1', 'Однокомнатная', 2), tpl('t2', 'Двухкомнатная', 1)];

const [t1, t2] = harnessTemplates;
const kit = (id: string, number: string, template: Template, extra = {}) => ({
  id,
  number,
  floor: Number(number.slice(0, 2)) || 1,
  section: 1,
  obj: 'o1',
  tpl: template.id,
  version: template.version,
  snapshot: { ...template },
  sealed: true,
  ...extra,
});
const shipped = { shipped: true, shipdate: '2026-11-16' };

export const servicePeople = [
  { id: 'admin1', name: 'Ирина Админова' },
  { id: 'rp1', name: 'Олег Проектов' },
  { id: 'dev1', name: 'Мария Застройщикова' },
  { id: 'manager1', name: 'Павел Менеджеров' },
  { id: 'tech', name: 'Сергей Наладчиков' },
  { id: 'tech2', name: 'Анна Монтажникова' },
];

export function serviceHarnessState() {
  const state = {
    revision: 1,
    templates: harnessTemplates,
    people: servicePeople,
    serviceSequence: 105,
    rows: [
      kit('a030', '030', t1, { ...shipped, worker: 'tech2' }),
      kit('a031', '031', t1, {
        ...shipped,
        worker: 'tech',
        service: true,
        sealed: false,
        started: true,
        paused: true,
      }),
      kit('a032', '032', t2, { ...shipped, worker: 'tech2' }),
      kit('a033', '033', t1, { ...shipped, service: true }),
      kit('a034', '034', t2, { ...shipped, worker: 'tech', service: true }),
      kit('a017', '017', t2, { shipped: true, resident: true, shipdate: '2026-11-10' }),
      kit('a045', '045', t1, { worker: 'tech', sealed: false, started: true }),
      kit('a049', '049', t1, { worker: 'tech' }),
    ],
    services: [
      {
        id: 'SRV-101',
        kind: 'request',
        apt: 'a032',
        status: 'Отклонена',
        origin: 'Застройщик',
        by: 'dev1',
        byName: 'Мария Застройщикова',
        at: '2026-11-17T06:45:00.000Z',
        problem: 'Уточнить положение колонки на кухне (демо).',
        place: 'Квартира',
        worker: null,
        managed: false,
        decision: {
          result: 'Отклонена',
          by: 'rp1',
          byName: 'Олег Проектов',
          at: '2026-11-17T09:00:00.000Z',
          comment: 'Положение колонки выбирает житель; к составу комплекта не относится (демо).',
        },
      },
      {
        id: 'SRV-102',
        kind: 'request',
        apt: 'a032',
        status: 'Завершена',
        origin: 'Застройщик',
        by: 'dev1',
        byName: 'Мария Застройщикова',
        at: '2026-11-18T07:00:00.000Z',
        problem: 'Тестовая заявка: заменить выключатель S2.',
        place: 'Квартира',
        worker: 'tech2',
        managed: false,
        decision: {
          result: 'Подтверждена',
          by: 'rp1',
          byName: 'Олег Проектов',
          at: '2026-11-18T08:00:00.000Z',
          comment: 'Подтверждено.',
        },
        startedAt: '2026-11-19T07:30:00.000Z',
        startedBy: 'tech2',
        completion: 'Тестовое завершение: проверки пройдены повторно.',
        completedAt: '2026-11-19T10:10:00.000Z',
        completedBy: 'tech2',
      },
      {
        id: 'SRV-103',
        kind: 'request',
        apt: 'a033',
        status: 'На подтверждении',
        origin: 'Застройщик',
        by: 'dev1',
        byName: 'Мария Застройщикова',
        at: '2026-11-26T05:20:00.000Z',
        problem: 'Тестовая заявка: проверить выключатель S1 (синтетика).',
        place: 'Квартира',
        worker: null,
        managed: false,
      },
      {
        id: 'SRV-104',
        kind: 'request',
        apt: 'a034',
        status: 'Подтверждена',
        origin: 'Интегратор',
        by: 'rp1',
        byName: 'Олег Проектов',
        at: '2026-11-25T11:10:00.000Z',
        problem: 'Тестовая заявка: повторно загрузить сценарии.',
        place: 'Стенд',
        worker: 'tech',
        managed: false,
        // В эталонном сиде решение записано за manager (особенность данных прототипа).
        decision: {
          result: 'Подтверждена',
          by: 'manager1',
          byName: 'Павел Менеджеров',
          at: '2026-11-25T13:05:00.000Z',
          comment: 'Тестовое решение: доступ обеспечен.',
        },
      },
      {
        id: 'SRV-105',
        kind: 'request',
        apt: 'a031',
        status: 'Работы начаты',
        origin: 'Интегратор',
        by: 'admin1',
        byName: 'Ирина Админова',
        at: '2026-11-24T08:40:00.000Z',
        problem: 'Тестовая заявка: заменить датчик Ws1.',
        place: 'Квартира',
        worker: 'tech',
        managed: false,
        decision: {
          result: 'Подтверждена',
          by: 'dev1',
          byName: 'Мария Застройщикова',
          at: '2026-11-24T09:15:00.000Z',
          comment: 'Тестовое решение: визит согласуем.',
        },
        startedAt: '2026-11-25T07:30:00.000Z',
        startedBy: 'tech',
      },
    ],
  };
  // Частичное состояние стенда (без objects и т. п.): syncServiceMirror читает только rows/services.
  for (const row of state.rows) syncServiceMirror(state as unknown as CabinetState, row.id);
  return state;
}
