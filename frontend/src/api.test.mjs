import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from './api/demo.mjs';
import { seed } from './domain.mjs';
function memory() {
  let raw = null;
  return {
    getItem: () => raw,
    setItem: (_, value) => {
      raw = value;
    },
  };
}
const request = { role: 'engineer', kind: 'template', ids: ['a1', 'a2', 'a3', 'missing', 'a1'] };
test('demo API: copies, preview, partial result and persistence', async () => {
  const store = memory(),
    api = createDemoApi(store);
  const first = await api.getRegistry();
  first.rows[0].number = 'tampered';
  assert.equal((await api.getRegistry()).rows[0].number, '101');
  const preview = await api.previewAssignment(request);
  assert.equal(preview.items.length, 4);
  assert.equal(preview.items.filter((x) => x.eligible).length, 2);
  const result = await api.assign({
    ...request,
    targetId: 't2',
    expectedRevision: preview.revision,
  });
  assert.deepEqual(result.changedIds, ['a1', 'a2']);
  assert.equal(result.skipped.length, 2);
  assert.equal((await createDemoApi(store).getRegistry()).rows[0].tpl, 't2');
});
test('demo API: invalid role/target and stale preview never write', async () => {
  const api = createDemoApi(memory());
  await assert.rejects(api.previewAssignment({ ...request, role: 'rp' }), { code: 'FORBIDDEN' });
  await assert.rejects(api.assign({ ...request, expectedRevision: 0, targetId: 'bad' }), {
    code: 'VALIDATION',
  });
  await api.resetDemo();
  await assert.rejects(api.assign({ ...request, expectedRevision: 0, targetId: 't1' }), {
    code: 'CONFLICT',
  });
  assert.equal((await api.getRegistry()).rows[0].tpl, undefined);
});
test('demo API: failed storage does not report a successful mutation', async () => {
  const api = createDemoApi({
    getItem: () => null,
    setItem: () => {
      throw Error('quota');
    },
  });
  await assert.rejects(api.assign({ ...request, expectedRevision: 0, targetId: 't1' }), {
    code: 'STORAGE',
  });
});
test('demo API: migrates old data and requires explicit reset for corruption', async () => {
  const store = memory(),
    api = createDemoApi(store);
  const legacyRows = structuredClone(seed);
  legacyRows[0].number = '101-legacy';
  store.setItem(
    '',
    JSON.stringify({
      schema: 1,
      rows: legacyRows,
    }),
  );
  assert.equal((await api.getRegistry()).revision, 0);
  assert.equal((await api.getRegistry()).rows[0].number, '101-legacy');
  store.setItem('', '{broken');
  await assert.rejects(api.getRegistry(), { code: 'CORRUPT' });
  await api.resetDemo();
  assert.equal((await api.getRegistry()).rows.length, 10);
});
