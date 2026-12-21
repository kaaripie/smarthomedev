import type { Person, Role } from '../../types/domain.ts';
// Синтетические аккаунты и объекты области «Пользователи / Об объекте» для эмулятора ЛК.
// Структура повторяет seed() прототипа v8.12 (роли, назначения, двойная роль, контакт менеджера),
// имена, адреса и контакты вымышлены. Наладчики совпадают с исполнителями реестра (w1, w2).
// Подключается только в демо-сборке (через состояние эмулятора), в HTTP-сборку не попадает.

export const DEMO_INTEGRATOR = 'ООО «Демо-интегратор»';
// Р-137: Администратор – сотрудник застройщика, заказчика объектов.
export const DEMO_DEVELOPER = 'ООО «СЗ Демо-девелопмент»';

export function usersObjectObjects() {
  return [
    {
      id: 'o1',
      name: 'Объект 1',
      type: 'apt',
      address: 'Демо-город, ул. Примерная, 1',
      customer: DEMO_DEVELOPER,
      integrator: DEMO_INTEGRATOR,
    },
    {
      id: 'o2',
      name: 'Объект 2',
      type: 'apt',
      address: 'Демо-город, ул. Примерная, 2',
      customer: DEMO_DEVELOPER,
      integrator: DEMO_INTEGRATOR,
    },
    {
      id: 'o3',
      name: 'Отель 1',
      type: 'hotel',
      address: 'Демо-город, ул. Примерная, 3',
      customer: DEMO_DEVELOPER,
      integrator: DEMO_INTEGRATOR,
    },
  ];
}

const person = (
  id: string,
  name: string,
  email: string,
  roles: Role[],
  objects: string[],
  extra: Partial<Person> = {},
): Person => ({
  id,
  name,
  email,
  roles,
  objects,
  active: true,
  ...extra,
});

export function usersObjectPeople() {
  return [
    person(
      'admin',
      'Ольга Миронова',
      'o.mironova@developer.invalid',
      ['admin'],
      ['o1', 'o2', 'o3'],
    ),
    person('rp', 'РП Демо', 'rp@demo.invalid', ['rp'], ['o1', 'o2']),
    person('engineer', 'Инженер Демо', 'engineer@demo.invalid', ['engineer'], ['o1', 'o2']),
    person('w1', 'Наладчик 1', 'tech1@demo.invalid', ['tech'], ['o1']),
    person('w2', 'Наладчик 2', 'tech2@demo.invalid', ['tech'], ['o1']),
    person('manager', 'Менеджер Демо', 'manager@demo.invalid', ['manager'], ['o1'], {
      clientContact: {
        name: '',
        phone: '+7 900 000-00-01',
        email: 'contact@demo.invalid',
        hours: 'Пн–Пт, 10:00–18:00',
      },
    }),
    person('manager2', 'Менеджер Демо 2', 'manager2@demo.invalid', ['manager'], ['o1']),
    person('rp2', 'РП и наладчик Демо', 'rptech@demo.invalid', ['rp', 'tech'], ['o1']),
  ];
}

// Порядок аккаунтов прототипа (для сверки): admin, rp, engineer, tech, tech2, manager,
// manager2, rp2 → идентификаторы эмулятора. Роль dev («РП застройщика») слита с admin (Р-137).
export const PROTOTYPE_IDS = Object.freeze({
  admin: 'admin',
  rp: 'rp',
  engineer: 'engineer',
  tech: 'w1',
  tech2: 'w2',
  manager: 'manager',
  manager2: 'manager2',
  rp2: 'rp2',
});

export function usersObjectState() {
  return { counter: 100, objects: usersObjectObjects(), people: usersObjectPeople(), audit: [] };
}
