/**
 * Синтетическое состояние эмулятора для тестов области «Шаблоны» (форма registry-state:
 * rows/templates + objects/people/templateFamilies). Имена, контакты и даты вымышлены;
 * структура (семейства, версии, статусы, назначения, этапы квартир) повторяет случаи сида 8.12:
 * две версии одного семейства, «оставить прежнюю» (keep), квартира, ждущая решения, черновики,
 * снимки у жителя, отгруженные и упакованные комплекты.
 */
const ENGINEER = { id: 'u-eng', name: 'Инженер Демо', email: 'engineer@demo.invalid' };

const stamp = (day: number, hour: number, minute = 0) => {
  const at = `2026-01-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`;
  return {
    createdAt: at,
    createdBy: ENGINEER.id,
    createdByName: ENGINEER.name,
    updatedAt: at,
    updatedBy: ENGINEER.id,
    updatedByName: ENGINEER.name,
    updatedByEmail: ENGINEER.email,
  };
};

const positions = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ code: `P${index + 1}` }));

const template = (
  id: string,
  family: string,
  name: string,
  version: number,
  published: boolean,
  count: number,
  at: ReturnType<typeof stamp>,
  obj = 'o1',
) => ({
  id,
  family,
  obj,
  name,
  version,
  published,
  positions: positions(count),
  scenarios: [],
  ...at,
});

const snapshot = (id: string, family: string, name: string, version: number) => ({
  id,
  family,
  name,
  version,
  obj: 'o1',
  published: true,
});

const row = (id: string, tpl?: string, extra: Record<string, unknown> = {}) => {
  const versions: Record<string, [string, string, number]> = {
    tA2: ['fA', 'Шаблон A', 2],
    tA1: ['fA', 'Шаблон A', 1],
    tB1: ['fB', 'Шаблон B', 1],
    tC1: ['fC', 'Шаблон C', 1],
    tE1: ['fE', 'Шаблон E', 1],
  };
  if (!tpl) return { id, number: id.slice(1), obj: 'o1', ...extra };
  const [family, name, version] = versions[tpl];
  return {
    id,
    number: id.slice(1),
    obj: 'o1',
    tpl,
    version,
    snapshot: snapshot(tpl, family, name, version),
    ...extra,
  };
};

export function templatesState() {
  return structuredClone({
    schema: 2,
    revision: 7,
    workSequence: 0,
    objects: [
      { id: 'o1', name: 'Объект 1', type: 'apt' },
      { id: 'o2', name: 'Объект 2', type: 'apt' },
      { id: 'o3', name: 'Отель 1', type: 'hotel' },
    ],
    people: [
      { ...ENGINEER, roles: ['engineer'], objects: ['o1', 'o2'], active: true },
      {
        id: 'u-adm',
        name: 'Администратор Демо',
        email: 'admin@demo.invalid',
        roles: ['admin'],
        objects: ['o1', 'o2', 'o3'],
        active: true,
      },
      {
        id: 'u-rp',
        name: 'РП Демо',
        email: 'rp@demo.invalid',
        roles: ['rp'],
        objects: ['o1', 'o2'],
        active: true,
      },
      {
        id: 'u-rptech',
        name: 'РП и наладчик Демо',
        email: 'rptech@demo.invalid',
        roles: ['rp', 'tech'],
        objects: ['o1'],
        active: true,
      },
      {
        id: 'u-tech',
        name: 'Наладчик Демо',
        email: 'tech@demo.invalid',
        roles: ['tech'],
        objects: ['o1'],
        active: true,
      },
      {
        id: 'u-dev',
        name: 'Застройщик Демо',
        email: 'dev@demo.invalid',
        roles: ['dev'],
        objects: ['o1'],
        active: true,
      },
      {
        id: 'u-man',
        name: 'Менеджер Демо',
        email: 'manager@demo.invalid',
        roles: ['manager'],
        objects: ['o1'],
        active: true,
      },
    ],
    templates: [
      template('tA2', 'fA', 'Шаблон A', 2, true, 5, stamp(10, 9, 45)),
      template('tA1', 'fA', 'Шаблон A', 1, true, 5, stamp(10, 6, 45)),
      template('tB1', 'fB', 'Шаблон B', 1, true, 3, stamp(11, 6, 45)),
      template('tC1', 'fC', 'Шаблон C', 1, true, 19, stamp(12, 6, 45)),
      template('tD1', 'fD', 'Шаблон D • черновик', 1, false, 5, stamp(13, 6, 30)),
      template('tE1', 'fE', 'Шаблон E', 1, true, 7, stamp(14, 6, 45)),
      template('tX1', 'tX1', 'Примеры', 1, false, 5, stamp(15, 6, 30)),
      template('tY1', 'tY1', 'Примеры', 1, false, 5, stamp(16, 6, 30), 'o2'),
    ],
    templateFamilies: {
      'o1:fA': stamp(10, 9, 45),
      'o1:fB': stamp(11, 6, 45),
    },
    rows: [
      row('a01'),
      row('a02', 'tA2'),
      row('a03', 'tB1'),
      row('a04', 'tA2', { started: true }),
      row('a05', 'tC1', { started: true }),
      row('a06', 'tA1', {
        started: true,
        templateDecision: 'keep',
        templateDecisionVersion: 2,
        templateReason: 'Согласовано',
      }),
      row('a07', 'tB1', { sealed: true }),
      row('a08', 'tA2', { sealed: true }),
      row('a09', 'tA1', {
        started: true,
        templateDecision: 'rework',
        templateDecisionVersion: 2,
        targetTpl: 'tA2',
      }),
      row('a10', 'tA2'),
      row('a11', 'tB1'),
      row('a12', 'tA2', { sealed: true }),
      row('a13', 'tA2', { started: true, shipped: true }),
      row('a14', 'tB1', { sealed: true, shipped: true }),
      row('a15', 'tC1', { sealed: true, shipped: true }),
      row('a16', 'tA2', { sealed: true, shipped: true }),
      row('a17', 'tA2', { sealed: true, shipped: true, resident: true }),
      row('a18', 'tB1', { sealed: true, shipped: true, resident: true }),
      row('a19', 'tC1', { sealed: true, shipped: true, resident: true }),
      row('a20', 'tE1'),
      row('a21', 'tE1'),
    ],
  });
}
