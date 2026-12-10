import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApplicationApi } from '../demo/application-api.mjs';
import { createDemoStore } from '../api/demo.mjs';
import { replacementTargets } from '../change_work/rules.mjs';

test('Архивирование: право, ревизия, конец списка и запрет новых назначений без изменения квартир', async () => {
  const map = new Map(),
    storage = { getItem: (k) => map.get(k) || null, setItem: (k, v) => map.set(k, v) };
  const api = createDemoApplicationApi(storage),
    store = createDemoStore(storage);
  const list = () => api.listTemplateFamilies({ objectId: 'o1' });
  const state = store.read(),
    tpl = state.templates.find((t) => t.id === 't1');
  const args = { objectId: 'o1', familyId: tpl.family, expectedRevision: state.revision };
  await api.switchDemoAccount({ actorId: 'rp' });
  await assert.rejects(api.archiveTemplateFamily(args), { code: 'FORBIDDEN' });
  await api.switchDemoAccount({ actorId: 'engineer' });
  await assert.rejects(api.archiveTemplateFamily({ ...args, expectedRevision: -1 }), {
    code: 'CONFLICT',
  });
  const result = await api.archiveTemplateFamily(args);
  assert.equal(result.changed, true);
  const family = (await list()).families.at(-1);
  assert.equal(family.familyId, tpl.family);
  assert.equal(family.archived, true);
  assert.equal(family.allowedActions.includes('archive'), false);
  const after = store.read();
  for (const row of state.rows)
    assert.deepEqual(after.rows.find((r) => r.id === row.id).snapshot, row.snapshot);
  const target = after.rows.find((r) => r.id === 'a4');
  assert.equal(
    replacementTargets(after, target).some((t) => t.family === tpl.family),
    false,
  );
  assert.equal((await api.getRegistry()).templates.find((t) => t.id === tpl.id).archived, true);
  await assert.rejects(
    api.assign({
      objectId: 'o1',
      kind: 'template',
      ids: ['a1'],
      targetId: tpl.id,
      expectedRevision: result.revision,
    }),
    { code: 'VALIDATION' },
  );
  assert.equal(store.read().revision, result.revision);
});
