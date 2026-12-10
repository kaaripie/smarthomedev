import test from 'node:test';
import assert from 'node:assert/strict';
import { organizationContact, setOrganizationContact } from './organization-contact.mjs';
test('контакты организации общие только для объектов того же застройщика', () => {
  const s = {},
    contact = { hours: 'По будням' };
  const a = { customer: 'Организация А', customerId: 'org-a' };
  setOrganizationContact(s, a, contact);
  assert.equal(organizationContact(s, { ...a, customer: 'Новое наименование' }), contact);
  assert.equal(organizationContact(s, { customerId: 'org-b', customer: a.customer }), null);
  assert.equal(organizationContact(s, {}), null);
});
