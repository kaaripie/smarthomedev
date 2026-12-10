// Keep organization settings separate from employee profiles. Where the prototype has no
// customer identifier yet, use its organization name, never its apartment or manager id.
const orgKey = (o) =>
  String(o?.customerId || o?.customer || '')
    .trim()
    .toLowerCase();
export function organizationContact(state, object) {
  const key = orgKey(object);
  return key ? state.residentOrganizations?.find((r) => r.key === key)?.contact || null : null;
}
export function setOrganizationContact(state, object, contact) {
  const key = orgKey(object);
  if (!key) throw new Error('Не указана организация застройщика');
  state.residentOrganizations = [
    ...(state.residentOrganizations || []).filter((r) => r.key !== key),
    { key, contact },
  ];
}
