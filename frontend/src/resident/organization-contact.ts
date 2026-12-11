import type { CabinetObject, CabinetState, OrganizationContact } from '../types/domain.ts';
// Keep organization settings separate from employee profiles. Where the prototype has no
// customer identifier yet, use its organization name, never its apartment or manager id.
const orgKey = (o: (CabinetObject & { customerId?: string }) | null | undefined) =>
  String(o?.customerId || o?.customer || '')
    .trim()
    .toLowerCase();
export function organizationContact(state: CabinetState, object: CabinetObject | null | undefined) {
  const key = orgKey(object);
  return key ? state.residentOrganizations?.find((r) => r.key === key)?.contact || null : null;
}
export function setOrganizationContact(
  state: CabinetState,
  object: CabinetObject,
  contact: OrganizationContact,
) {
  const key = orgKey(object);
  if (!key) throw new Error('Не указана организация застройщика');
  state.residentOrganizations = [
    ...(state.residentOrganizations || []).filter((r) => r.key !== key),
    { key, contact },
  ];
}
