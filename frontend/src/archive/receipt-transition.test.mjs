import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoStore } from '../api/demo.mjs';
import { createDemoApplicationApi } from '../demo/application-api.mjs';
import { createHttpApplicationApi } from '../api/http-application.mjs';
import {
  createResidentInvitationMethods,
  createResidentPublicMethods,
} from '../resident/invitation-methods.mjs';

test('UC20 appends receipt in same store; before and after read exactly the same readiness record', async () => {
  const map = new Map(),
    storage = { getItem: (k) => map.get(k) || null, setItem: (k, v) => map.set(k, v) };
  const store = createDemoStore(storage),
    staff = createResidentInvitationMethods(store),
    publicApi = createResidentPublicMethods(store);
  const app = createDemoApplicationApi(storage),
    request = { objectId: 'o1', rowId: 'a6' },
    session = { ...request, role: 'manager', actorId: 'manager' };
  await app.switchDemoAccount({ actorId: 'manager' });
  const before = await app.getApartmentArchive(request);
  assert.equal(before.received, false);
  await staff.takeResponsibleApartments({ ...session, rowIds: ['a6'], expectedRevision: 0 });
  const invitation = await staff.issueApartmentInvitation({
    ...session,
    lifetime: 'month',
    expectedRevision: 1,
  });
  const navToken = invitation.share.url.split('/').pop();
  const page = await publicApi.confirmResidentApartment({ token: navToken });
  const token = page.receipt.url.split('/').pop();
  await publicApi.loginResidentReceipt({ token });
  assert.equal((await publicApi.receiveResidentHome({ token })).state, 'NP-40');
  const after = await app.getApartmentArchive(request);
  assert.equal(after.received, true);
  assert.equal(after.responsible, 'Менеджер Демо');
  assert.deepEqual(after.ready, before.ready);
  for (const secret of [token, navToken, 'resident-demo'])
    assert.ok(!JSON.stringify(after).includes(secret));
  const state = store.read();
  state.people.find((p) => p.id === 'manager').name = 'Другое имя';
  state.templates.find((tpl) => tpl.id === state.rows.find((row) => row.id === 'a6').tpl).name =
    'Изменённый каталог';
  store.save(state);
  assert.deepEqual(await app.getApartmentArchive(request), after);

  // A new employee login must be able to consume the actual post-UC20 DTO under the
  // external wire contract, not just an independently hand-written positive specimen.
  const secondLogin = createDemoApplicationApi(storage);
  await secondLogin.switchDemoAccount({ actorId: 'manager' });
  const external = await secondLogin.getRegistry({ objectId: request.objectId });
  const listRow = external.rows.find((row) => row.id === request.rowId);
  assert.equal(listRow.resident, true);
  assert.equal(listRow.hasReadySnapshot, true);
  assert.equal(listRow.physicalCount, before.ready.positions.length);
  for (const key of [
    'readySnapshot',
    'handoffReceipt',
    'residentAccount',
    'responsible',
    'uiTokens',
    'bound',
  ])
    assert.ok(!Object.hasOwn(listRow, key), key);
  const wire = createHttpApplicationApi({
    fetchImpl: async (url, options) => {
      if (url.endsWith('/registry?objectId=o1'))
        return Response.json({ ...external, session: { ...external.session, csrfToken: 'stand' } });
      if (url.endsWith('/session'))
        return Response.json({ ...external.session, csrfToken: 'stand' });
      assert.equal(url, '/api/cabinet/v1/archive/apartment');
      assert.deepEqual(JSON.parse(options.body), request);
      return Response.json(await secondLogin.getApartmentArchive(request));
    },
  });
  const wireList = await wire.getRegistry({ objectId: request.objectId });
  assert.deepEqual(
    wireList.rows.find((row) => row.id === request.rowId),
    listRow,
  );
  assert.deepEqual(await wire.getApartmentArchive(request), after);
  // Replaying the same receipt is idempotent and cannot replace the original attribution.
  const revision = store.read().revision;
  assert.equal((await publicApi.receiveResidentHome({ token })).state, 'NP-40');
  assert.equal(store.read().revision, revision);
  assert.deepEqual(await wire.getApartmentArchive(request), after);
});
