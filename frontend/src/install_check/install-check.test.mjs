// Р-138 «Проверка монтажа»: шаг застройщика, ярлык «Проверен», блокировка приглашения, сброс.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshCabinetState } from '../demo/initial-state.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { workspaceMatches } from '../api/assembly-workspace-contract.ts';
import { kitBadges } from '../registry-view.ts';
import { inviteBlocker } from '../resident/invitation-rules.ts';
import { INSTALL_NOT_CHECKED, installCheckReasons } from './install-check.ts';

const KEY = 'smarthome-sdds-registry-v1';
function demo(patch) {
  const state = freshCabinetState();
  patch?.(state);
  const map = new Map([[KEY, JSON.stringify(state)]]);
  const api = createDemoApplicationApi({
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  });
  const row = (id) => JSON.parse(map.get(KEY)).rows.find((r) => r.id === id);
  const stored = () => JSON.parse(map.get(KEY));
  return { api, row, stored };
}
const as = async (api, actorId) => {
  await api.switchDemoAccount({ actorId });
  return api.getRegistry({ objectId: 'o1' });
};
const mark = async (api, apartmentId, value) => {
  const { revision } = await api.getRegistry({ objectId: 'o1' });
  return api.setInstallCheck({ objectId: 'o1', apartmentId, value, expectedRevision: revision });
};

test('демо: 302 с отметкой, 303 отгружена без отметки; шаг – только у admin и manager', async () => {
  const { api } = demo();
  for (const actorId of ['admin', 'manager', 'rp', 'engineer', 'w2']) {
    const registry = await as(api, actorId);
    const req = { objectId: 'o1', rowId: 'a6' };
    const dto = await api.getApartmentWorkspace(req);
    assert.equal(workspaceMatches(dto, req, registry.session), true, actorId);
    const side = ['admin', 'manager'].includes(actorId);
    assert.equal(dto.installCheck !== null, side, actorId);
    // Ярлык «Проверен» – у всех ролей с «Статусом комплекта», только слово; дата и автор – в шаге 6.
    const badge = kitBadges(registry.rows.find((r) => r.id === 'a6')).find(
      (b) => b.key === 'installCheck',
    );
    assert.equal(badge.text, 'Проверен', actorId);
    assert.equal(
      kitBadges(registry.rows.find((r) => r.id === 'a12')).some((b) => b.key === 'installCheck'),
      false,
    );
  }
  await as(api, 'manager');
  const open = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a12' });
  assert.deepEqual(open.installCheck, {
    checked: false,
    at: null,
    by: '',
    allowed: true,
    reason: '',
  });
});

test('менеджер и администратор ставят и снимают отметку; интегратор – FORBIDDEN; журнал', async () => {
  const { api, row, stored } = demo();
  for (const actorId of ['rp', 'engineer', 'w2']) {
    await as(api, actorId);
    await assert.rejects(mark(api, 'a12', true), { code: 'FORBIDDEN' });
  }
  await as(api, 'manager');
  await mark(api, 'a12', true);
  assert.equal(row('a12').installCheck.by, 'manager');
  assert.ok(Number.isFinite(Date.parse(row('a12').installCheck.at)));
  assert.equal(stored().audit[0].text, 'Монтаж подтверждён: квартира 303');
  await as(api, 'admin');
  await mark(api, 'a12', false);
  assert.equal(row('a12').installCheck, undefined);
  assert.equal(stored().audit[0].text, 'Снята отметка «Монтаж подтверждён»: квартира 303');
  assert.deepEqual(
    row('a12')
      .finishJournal.filter((e) => e.key === 'install-check')
      .map((e) => e.by),
    ['manager', 'admin'],
  );
  // Неотгруженная квартира: отметка недоступна.
  await assert.rejects(mark(api, 'a10', true), {
    code: 'BLOCKED',
    message: installCheckReasons.NOT_SHIPPED,
  });
  const { revision } = await api.getRegistry({ objectId: 'o1' });
  await assert.rejects(
    api.setInstallCheck({
      objectId: 'o1',
      apartmentId: 'a12',
      value: 'yes',
      expectedRevision: revision,
    }),
    { code: 'VALIDATION' },
  );
});

test('снять отметку нельзя, пока выпущено приглашение; сервис (возврат в работу) её сбрасывает', async () => {
  const { api, row } = demo((state) => {
    state.residentInvitations = [
      {
        rowId: 'a6',
        lifetime: 'month',
        createdAt: '2026-12-01T09:00:00Z',
        expiresAt: '2027-01-01T09:00:00Z',
      },
    ];
  });
  await as(api, 'manager');
  const view = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a6' });
  assert.equal(view.installCheck.allowed, false);
  assert.equal(view.installCheck.reason, installCheckReasons.INVITATION_ISSUED);
  await assert.rejects(mark(api, 'a6', false), { code: 'BLOCKED' });
  await as(api, 'rp');
  const { revision } = await api.getRegistry({ objectId: 'o1' });
  await api.returnToWork({
    objectId: 'o1',
    rowId: 'a6',
    expectedRevision: revision,
    reason: 'Не работает выключатель в прихожей',
    workerId: 'w2',
  });
  assert.equal(row('a6').installCheck, undefined);
  assert.ok(row('a6').finishJournal.some((e) => e.key === 'install-check-reset'));
});

test('приглашение жителю – только после отметки, с понятной причиной', () => {
  const directory = { managers: [{ id: 'm1', name: 'Менеджер', active: true, member: true }] };
  const row = { id: 'x', responsible: 'm1', shipped: true, sealed: true };
  const ctx = { role: 'manager', actorId: 'm1', directory };
  assert.deepEqual(inviteBlocker(row, ctx), {
    reason: 'INSTALL_NOT_CHECKED',
    message: INSTALL_NOT_CHECKED,
  });
  assert.equal(
    inviteBlocker({ ...row, installCheck: { at: '2026-12-18T12:00:00Z', by: 'm1' } }, ctx),
    null,
  );
});

test('авто-выбор шага: отгруженный комплект у admin и manager – «Проверка монтажа», у интегратора – прежний', async () => {
  const { api } = demo();
  for (const actorId of ['admin', 'manager', 'rp', 'engineer', 'w2']) {
    const registry = await as(api, actorId);
    for (const rowId of ['a6', 'a12']) {
      const req = { objectId: 'o1', rowId };
      const dto = await api.getApartmentWorkspace(req);
      assert.equal(workspaceMatches(dto, req, registry.session), true, `${actorId} ${rowId}`);
      const side = ['admin', 'manager'].includes(actorId);
      assert.equal(dto.openStage, side ? 'install' : dto.current, `${actorId} ${rowId}`);
      if (!side) assert.equal(dto.current, 'packing', `${actorId} ${rowId}`);
    }
  }
  // У жителя (401) – активный этап и у застройщика.
  await as(api, 'admin');
  const resident = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a7' });
  assert.equal(resident.openStage, resident.current);
});
