// Справочник приглашений для квартиры объекта. Он строится из общего состояния ЛК:
// state.people и state.objects (домен users_object). Копий менеджеров и контактов здесь нет.
// Модуль чистый, правила те же, что должен повторить сервер Go:
// - ответственный (row.responsible) хранится как id человека. Он отображается, только пока
//   аккаунт активен (responsibleOf прототипа), иначе «Не назначен»;
// - действовать как ответственный (выдавать, отзывать, получать ссылку) может только
//   активный менеджер с доступом к объекту (access() прототипа). Менеджер, у которого
//   отозван доступ к объекту, остаётся в строке, но команды ему недоступны;
// - контакты для жителя берутся из clientContact профиля менеджера.
import type { CabinetState, Person } from '../types/domain.ts';
import { context, hasObjectAccess } from '../users_object/rules.ts';

export const DEFAULT_TIME_ZONE = 'Europe/Moscow';

const trim = (value: unknown) => String(value ?? '').trim();

export function contactOf(person: Person) {
  const c = person?.clientContact || {};
  return { name: trim(c.name), phone: trim(c.phone), email: trim(c.email), hours: trim(c.hours) };
}

export type ResidentDirectory = ReturnType<typeof residentDirectory>;
export type DirectoryManager = ResidentDirectory['managers'][number];

export function residentDirectory(state: CabinetState, objectId: string) {
  const object = (state.objects || []).find((item) => item.id === objectId) || null;
  const people = state.people || [];
  const member = (person: Person) =>
    Boolean(person.active && hasObjectAccess(context(state, person.id, objectId)));
  return {
    object: {
      id: objectId,
      address: trim(object?.address),
      timeZone: object?.timeZone || DEFAULT_TIME_ZONE,
    },
    managers: people
      .filter((person) => person.roles?.includes('manager'))
      .map((person) => ({
        id: person.id,
        name: person.name,
        active: Boolean(person.active),
        member: member(person),
        contact: contactOf(person),
      })),
    developers: people
      .filter((person) => person.roles?.includes('admin'))
      .map((person) => ({
        id: person.id,
        name: person.name,
        active: Boolean(person.active),
        member: member(person),
      })),
  };
}
