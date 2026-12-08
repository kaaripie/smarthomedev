import test from 'node:test';
import assert from 'node:assert/strict';
import { createHorecaClient } from './horeca-client.mjs';
import { createDemoPlatform } from '../demo/horeca-transport.mjs';

const registry = (count) => ({
  rows: Array.from({ length: count }, (_, n) => ({
    id: `a${n}`,
    number: String(n),
    resident: n === 0,
  })),
});

test('all pages follow the documented path and string pagination; read is immutable', async () => {
  const state = registry(205);
  const before = structuredClone(state);
  const platform = createDemoPlatform(state);
  const calls = [];
  const homes = await createHorecaClient(async (request) => {
    calls.push(request);
    return platform.request(request);
  }).getProjectLinks(platform.projectId);
  assert.equal(homes.length, 204);
  assert.deepEqual(
    calls.map((call) => call.query['pagination.offset']),
    ['0', '100', '200'],
  );
  assert.ok(
    calls.every((call) => call.method === 'GET' && call.query['pagination.limit'] === '100'),
  );
  assert.deepEqual(state, before);
  assert.equal(platform.homeIds.has('a0'), false);
});

test('empty projects are supported', async () => {
  const platform = createDemoPlatform(registry(0));
  assert.deepEqual(
    await createHorecaClient(platform.request).getProjectLinks(platform.projectId),
    [],
  );
});

test('response secrets and platform state do not reach the consumer DTO', async () => {
  const client = createHorecaClient(async () => ({
    status: 200,
    body: {
      project_links: [{ home_id: 'h', name: '001', otp: 'SECRET', state: 'ready' }],
      pagination: { limit: '100', offset: '0', total: '1' },
    },
  }));
  assert.deepEqual(await client.getProjectLinks('p'), [{ homeId: 'h', name: '001' }]);
});

for (const [label, body] of [
  ['numeric int64', { project_links: [], pagination: { limit: '100', offset: '0', total: 0 } }],
  ['no progress', { project_links: [], pagination: { limit: '100', offset: '0', total: '1' } }],
  [
    'duplicate homes',
    {
      project_links: [
        { home_id: 'h', name: '1' },
        { home_id: 'h', name: '2' },
      ],
      pagination: { limit: '100', offset: '0', total: '2' },
    },
  ],
]) {
  test(`invalid response is rejected: ${label}`, async () => {
    const client = createHorecaClient(async () => ({ status: 200, body }));
    await assert.rejects(client.getProjectLinks('p'), { code: 'CONTRACT' });
  });
}

test('404 is not an empty success and raw error payload is not disclosed', async () => {
  const client = createHorecaClient(async () => ({ status: 404, body: 'SECRET' }));
  await assert.rejects(client.getProjectLinks('p'), {
    code: 'NOT_FOUND',
    message: 'Проект УД не найден',
  });
});

test('project identifier is encoded as a path segment', async () => {
  let path;
  const client = createHorecaClient(async (request) => {
    path = request.path;
    return {
      status: 200,
      body: { project_links: [], pagination: { limit: '100', offset: '0', total: '0' } },
    };
  });
  await client.getProjectLinks('p /?');
  assert.equal(path, '/v2/horeca/project/link/p%20%2F%3F');
});
