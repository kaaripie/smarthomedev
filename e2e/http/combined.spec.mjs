import { test, expect } from '@playwright/test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { settledDrawer } from '../helpers/drawer.mjs';

const dir = process.env.HTTP_DIST,
  site = 'fixture-object',
  actor = 'fixture-user',
  rowId = 'fixture-row';
let origin, server, fixture, commands;
const session = () => ({
  actorId: actor,
  role: fixture.role,
  roles: fixture.roles,
  csrfToken: 'fixture-csrf',
  displayName: 'Сотрудник объекта',
});
const ws = () => ({
  revision: fixture.revision,
  account: {
    id: actor,
    displayName: session().displayName,
    initials: 'СО',
    roles: fixture.roles,
    roleLabels: fixture.roles,
    active: true,
  },
  role: fixture.role,
  selectedObjectId: site,
  defaultObjectId: site,
  canCreateObject: false,
  objects: [{ id: site, name: 'Объект фикстуры', type: 'apt' }],
  sections: [{ id: 'apartments', label: 'Квартиры' }],
  profileMenu: [],
  capabilities: {},
});
const registry = () => ({
  session: session(),
  objectId: site,
  objectLabel: 'Объект фикстуры',
  revision: fixture.revision,
  rows: [
    {
      id: rowId,
      number: '107',
      obj: site,
      worker: fixture.worker,
      workerLabel: fixture.worker ? session().displayName : 'Не назначен',
      phase: fixture.started ? 'heads' : undefined,
      started: fixture.started,
      paused: fixture.paused,
      kitKey: 'work',
      kitLabel: 'В работе',
    },
  ],
  templates: [],
  workers: [{ id: actor, name: session().displayName }],
  stages: { work: 'В работе' },
  roles: { [fixture.role]: fixture.role },
  capabilities: {
    [fixture.role]: {
      // Р-14: наладчика назначают РП интегратора и инженер, администратор – нет.
      worker: !['tech', 'admin'].includes(fixture.role),
      template: false,
      commission: fixture.grant,
      apartments: fixture.apartments,
    },
  },
});
test.beforeAll(async () => {
  if (!dir) throw Error('Set HTTP_DIST to the VITE_API_MODE=http production build directory');
  const assets = new Map([
    ['/', { body: await readFile(join(dir, 'index.html')), type: 'text/html; charset=utf-8' }],
  ]);
  for (const name of await readdir(join(dir, 'assets')))
    assets.set('/assets/' + name, {
      body: await readFile(join(dir, 'assets', name)),
      type: name.endsWith('.js') ? 'application/javascript' : 'text/css',
    });
  server = createServer(async (req, res) => {
    const url = new URL(req.url, origin),
      asset = assets.get(url.pathname);
    if (asset) {
      res.setHeader('content-type', asset.type);
      return res.end(asset.body);
    }
    const reply = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.headers.cookie !== 'fixture=valid') return reply(401, {});
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const input = JSON.parse(Buffer.concat(body).toString() || '{}');
    const path = url.pathname.replace('/api/cabinet/v1/', '');
    if (req.method === 'POST' && req.headers['x-csrf-token'] !== 'fixture-csrf')
      return reply(403, {});
    if (path === 'session') return reply(200, session());
    if (path === 'queries/workspace' && input.objectId === site) return reply(200, ws());
    if (path === 'registry' && url.searchParams.get('objectId') === site)
      return reply(200, registry());
    if (['previews/assignment', 'commands/assign'].includes(path)) {
      if (
        fixture.role !== 'rp' ||
        input.objectId !== site ||
        input.kind !== 'worker' ||
        input.ids?.length !== 1 ||
        input.ids[0] !== rowId
      )
        return reply(403, {});
      if (path === 'previews/assignment')
        return reply(200, {
          role: fixture.role,
          kind: 'worker',
          revision: fixture.revision,
          items: [{ id: rowId, number: '107', eligible: true }],
        });
      commands.push(input);
      if (input.targetId !== actor || input.expectedRevision !== fixture.revision)
        return reply(409, {});
      fixture.worker = input.targetId;
      fixture.revision++;
      return reply(200, { revision: fixture.revision, changedIds: [rowId], skipped: [] });
    }
    if (path === 'commands/change-work-session') {
      commands.push(input);
      if (
        fixture.deny ||
        !fixture.roles.includes('tech') ||
        !fixture.grant ||
        fixture.worker !== actor ||
        input.rowId !== rowId ||
        input.objectId !== site ||
        input.expectedRevision !== fixture.revision
      )
        return reply(403, { error: { message: 'Право работы отозвано' } });
      fixture.paused = true;
      fixture.revision++;
      return reply(200, { revision: fixture.revision, action: 'pause' });
    }
    return reply(404, {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
});
test.afterAll(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
test.beforeEach(async ({ context }) => {
  fixture = {
    role: 'rp',
    roles: ['rp', 'tech'],
    grant: true,
    revision: 7,
    paused: false,
    worker: actor,
    started: true,
  };
  commands = [];
  await context.addCookies([
    { name: 'fixture', value: 'valid', url: origin, httpOnly: true, sameSite: 'Strict' },
  ]);
});
const button = (p, name) => p.getByRole('button', { name, exact: true });
async function open(page) {
  await page.goto(origin + '/#/objects/' + site + '/apartments');
  await expect(page.getByRole('table').getByText('107', { exact: true })).toBeVisible();
}
// Р-02, Р-137: квартиры заводят администратор (застройщик) и инженер; смешанная с застройщиком
// запись admin + engineer – fail closed, флаг реестра для неё – нарушение контракта.
test('HTTP: квартирные команды требуют роли администратора или инженера и разрешения реестра', async ({
  page,
}) => {
  let visit = 0;
  for (const roles of [['admin'], ['admin', 'engineer'], ['engineer', 'admin']]) {
    for (const apartments of [true, false]) {
      Object.assign(fixture, { role: 'admin', roles, apartments });
      await page.goto(origin + '/?visit=' + ++visit + '#/objects/' + site + '/apartments');
      const allowed = apartments && roles.length === 1;
      if (apartments && !allowed)
        await expect(
          page
            .getByRole('alert', { name: 'Уведомление' })
            .filter({ hasText: 'Некорректный ответ API кабинета' }),
        ).toBeVisible();
      else await expect(page.getByRole('table').getByText('107', { exact: true })).toBeVisible();
      for (const label of ['Добавить квартиру', 'Импортировать список квартир']) {
        if (allowed) await expect(button(page, label)).toBeVisible();
        else await expect(button(page, label)).toHaveCount(0);
      }
    }
  }
  expect(commands).toEqual([]);
});
test('HTTP RP+tech assigns self via ordinary preview; only mine changes visibility, not access', async ({
  page,
}) => {
  fixture.worker = null;
  fixture.started = false;
  await open(page);
  const mine = button(page, 'Только мои'),
    select = page.getByRole('checkbox', { name: 'Выбрать квартиру 107' });
  await mine.click();
  await expect(select).toHaveCount(0);
  await mine.click();
  await button(page, 'Сведения').click();
  let drawer = await settledDrawer(page);
  await expect(button(drawer, 'Взять квартиру себе')).toHaveCount(0);
  await expect(drawer.getByRole('region', { name: 'Карточка наладки' })).toHaveCount(0);
  await button(drawer, 'Вернуться в реестр').click();
  await select.focus();
  await select.press('Space');
  await button(page, 'Назначить наладчика').click();
  const preview = page.getByRole('region', { name: 'Подтверждение назначения' });
  await preview.getByRole('combobox').click();
  await page.getByRole('tree').getByText(session().displayName, { exact: true }).click();
  expect(fixture.worker).toBeNull();
  await button(preview, 'Подтвердить назначение').click();
  await expect(preview).toHaveCount(0);
  await mine.click();
  await expect(select).toBeVisible();
  await button(page, 'Сведения').click();
  drawer = await settledDrawer(page);
  await expect(drawer.getByRole('region', { name: 'Подготовка к сборке' })).toBeVisible();
  await expect(button(drawer, 'Взять квартиру себе')).toHaveCount(0);
  expect(commands).toEqual([
    { kind: 'worker', ids: [rowId], targetId: actor, objectId: site, expectedRevision: 7 },
  ]);
});
for (const deny of [false, true])
  test(
    'RP+tech sends only scoped work command; server ' + (deny ? 'denies' : 'accepts'),
    async ({ page }) => {
      fixture.deny = deny;
      await open(page);
      await button(page, 'Только мои').click();
      await button(page, 'Сведения').click();
      const drawer = await settledDrawer(page);
      await expect(button(drawer, 'Взять квартиру себе')).toHaveCount(0);
      await button(drawer, 'Приостановить').click();
      await button(drawer, 'Подтвердить действие').click();
      if (deny) {
        await expect(
          page
            .getByRole('alert', { name: 'Уведомление' })
            .filter({ hasText: 'Право работы отозвано' }),
        ).toBeVisible();
        expect(fixture.paused).toBe(false);
      } else {
        await expect(button(drawer, 'Продолжить работу')).toBeVisible();
        expect(fixture.paused).toBe(true);
      }
      expect(commands).toEqual([{ action: 'pause', rowId, expectedRevision: 7, objectId: site }]);
    },
  );
for (const [title, role, roles, grant] of [
  ['ordinary RP', 'rp', ['rp'], true],
  ['admin', 'admin', ['admin'], true],
  ['combined without grant', 'rp', ['rp', 'tech'], undefined],
  ['combined revoked', 'rp', ['rp', 'tech'], false],
  ['pure tech', 'tech', ['tech'], true],
])
  test(title + ' shows only authorized controls', async ({ page }) => {
    Object.assign(fixture, { role, roles, grant });
    await open(page);
    await expect(button(page, 'Только мои')).toHaveCount(role === 'tech' ? 1 : 0);
    await button(page, 'Сведения').click();
    const drawer = await settledDrawer(page);
    await expect(button(drawer, 'Взять квартиру себе')).toHaveCount(0);
    await expect(button(drawer, 'Приостановить')).toHaveCount(role === 'tech' ? 1 : 0);
    expect(commands).toEqual([]);
  });
