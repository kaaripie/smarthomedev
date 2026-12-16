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

// Р-131: заявок нет – только начатый «Вернуть в работу» К9 сервис и завершённый.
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
        sealed: false,
        started: true,
        paused: true,
      }),
      kit('a032', '032', t2, { ...shipped, worker: 'tech2' }),
      kit('a033', '033', t1, { ...shipped }),
      kit('a034', '034', t2, {
        ...shipped,
        worker: 'tech2',
        sealed: false,
        started: true,
        paused: false,
      }),
      kit('a017', '017', t2, { shipped: true, resident: true, shipdate: '2026-11-10' }),
      kit('a045', '045', t1, { worker: 'tech', sealed: false, started: true }),
      kit('a049', '049', t1, { worker: 'tech' }),
    ],
    services: [
      {
        id: 'SRV-102',
        kind: 'request',
        apt: 'a032',
        status: 'Завершена',
        origin: 'Интегратор',
        by: 'rp1',
        byName: 'Олег Проектов',
        at: '2026-11-18T07:00:00.000Z',
        problem: 'Тестовый сервис: заменить выключатель S2.',
        stage: 'devices',
        worker: 'tech2',
        startedAt: '2026-11-18T07:00:00.000Z',
        startedBy: 'rp1',
        completion: 'Тестовое завершение: проверки пройдены повторно.',
        completedAt: '2026-11-19T10:10:00.000Z',
        completedBy: 'tech2',
      },
      {
        id: 'SRV-104',
        kind: 'request',
        apt: 'a034',
        status: 'Работы начаты',
        origin: 'Интегратор',
        by: 'rp1',
        byName: 'Олег Проектов',
        at: '2026-11-25T11:10:00.000Z',
        problem: 'Тестовый сервис: повторно загрузить сценарии.',
        stage: 'tests',
        worker: 'tech2',
        startedAt: '2026-11-25T11:10:00.000Z',
        startedBy: 'rp1',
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
        problem: 'Тестовый сервис: заменить датчик Ws1.',
        stage: 'devices',
        worker: 'tech',
        startedAt: '2026-11-24T08:40:00.000Z',
        startedBy: 'admin1',
      },
    ],
  };
  // Частичное состояние стенда (без objects и т. п.): syncServiceMirror читает только rows/services.
  for (const row of state.rows) syncServiceMirror(state as unknown as CabinetState, row.id);
  return state;
}
