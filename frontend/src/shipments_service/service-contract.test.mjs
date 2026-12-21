import test from 'node:test';
import assert from 'node:assert/strict';
import { createServiceRequestService } from './service-api.ts';
import { serviceHarnessState } from './fixtures/service-state.test-data.ts';
import {
  serviceCommandMatches,
  serviceRequestMatches,
  serviceViewMatches,
} from './service-contract.ts';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function producer(mutate = () => {}) {
  let state = serviceHarnessState();
  mutate(state);
  return {
    service: createServiceRequestService({
      read: () => structuredClone(state),
      save: (next) => {
        state = structuredClone(next);
      },
      ApiError,
      now: () => '2026-12-08T10:00:00.000Z',
      assemblyBlocker: (row) => row.testAssemblyBlocker || '',
    }),
    state: () => state,
  };
}
const session = (role, actorId) => ({ role, actorId, displayName: actorId, objectIds: ['o1'] });
const sessions = [
  session('admin', 'admin1'),
  session('rp', 'rp1'),
  session('engineer', 'eng1'),
  session('tech', 'tech'),
  session('tech', 'tech2'),
  session('manager', 'manager1'),
];
const clone = (value) => structuredClone(value);

async function views() {
  const { service, state } = producer();
  const out = [];
  for (const row of state().rows.filter((item) => item.obj === 'o1')) {
    for (const who of sessions) {
      const payload = { objectId: 'o1', apartmentId: row.id };
      try {
        out.push({ who, payload, view: await service.getApartmentService(who, payload) });
      } catch (error) {
        assert.ok(['FORBIDDEN', 'NOT_FOUND'].includes(error.code), error.message);
      }
    }
  }
  return out;
}

test('контракт: каждый ответ эмулятора для всех ролей и квартир проходит строгую схему', async () => {
  const all = await views();
  assert.ok(all.length > 40);
  for (const { who, payload, view } of all) {
    assert.equal(
      serviceViewMatches(view, payload, who),
      true,
      `${who.actorId} ${payload.apartmentId}`,
    );
  }
  // Есть и пустые (без заявок), и с открытой, и с историей, и квартира у жителя.
  assert.ok(all.some(({ view }) => view.open === null && view.history.length === 0));
  assert.ok(all.some(({ view }) => view.open !== null));
  assert.ok(all.some(({ view }) => view.history.length > 0));
});

test('контракт: после UC-20 (у жителя) чтение сервиса легально и без действий', async () => {
  const { service } = producer();
  for (const who of sessions) {
    const payload = { objectId: 'o1', apartmentId: 'a017' };
    const view = await service.getApartmentService(who, payload);
    assert.equal(serviceViewMatches(view, payload, who), true, who.actorId);
    assert.equal(view.actions.returnToService.allowed, false);
    for (const item of [view.open, ...view.history].filter(Boolean)) {
      assert.deepEqual(item.allowedActions, []);
    }
  }
});

test('контракт: чужая область, лишние и вложенные поля отклоняются', async () => {
  // Открытый сервис и история в одном ответе (разные записи).
  const { service } = producer((s) => {
    s.services.push({
      ...s.services.find((item) => item.id === 'SRV-102'),
      id: 'SRV-090',
      apt: 'a034',
      at: '2026-11-01T07:00:00.000Z',
    });
  });
  const who = session('rp', 'rp1');
  const payload = { objectId: 'o1', apartmentId: 'a034' };
  const view = await service.getApartmentService(who, payload);
  assert.ok(view.open && view.history.length);
  assert.notEqual(view.open.id, view.history[0].id);
  assert.equal(serviceViewMatches(view, payload, who), true);
  const reject = (mutate, label, as = who, at = payload) => {
    const next = clone(view);
    mutate(next);
    assert.equal(serviceViewMatches(next, at, as), false, label);
  };
  assert.equal(
    serviceViewMatches(view, { ...payload, objectId: 'o2' }, who),
    false,
    'чужой объект',
  );
  assert.equal(
    serviceViewMatches(view, { ...payload, apartmentId: 'zzz' }, who),
    false,
    'чужая квартира',
  );
  assert.equal(serviceViewMatches(view, {}, who), false, 'без objectId');
  reject((v) => (v.objectId = 'o2'), 'objectId ответа');
  reject((v) => (v.actorId = 'rp2'), 'ответ другого пользователя той же роли');
  reject((v) => (v.role = 'admin'), 'роль ответа не из сессии');
  reject((v) => delete v.actorId, 'без actorId');
  reject((v) => (v.open.apartmentId = 'other'), 'сервис другой квартиры');
  reject((v) => (v.history[0].objectId = 'o2'), 'история другого объекта');
  reject((v) => (v.open.apartmentNumber = '999'), 'номер не совпадает');
  reject((v) => (v.deviceBindings = []), 'лишний ключ верхнего уровня');
  reject((v) => (v.open.deviceChecks = {}), 'лишний ключ сервиса');
  reject((v) => (v.open.place = 'Квартира'), 'поле «Место» удалено (Р-131)');
  reject((v) => (v.open.author.phone = '+70000000000'), 'лишнее поле персоны');
  reject((v) => (v.actions.returnToService.token = 'x'), 'лишнее поле действия');
  reject((v) => (v.actions.requestService = { allowed: true, blocker: null }), 'заявок нет');
  reject((v) => (v.open.stage = 'packing'), 'сервис без «Упаковки»');
  reject((v) => delete v.legacyServiceOpen, 'нет обязательного ключа');
  reject((v) => (v.history = [v.open]), 'открытый сервис в истории');
  reject((v) => v.history.push(clone(v.history[0])), 'дубль id');
  reject((v) => (v.open = clone(v.history[0])), 'завершённый как открытый');
  reject((v) => (v.revision = -1), 'ревизия');
  reject((v) => (v.open.statusLabel = 'Готово'), 'подпись статуса');
  reject((v) => (v.open.status = 'На подтверждении'), 'статуса заявки нет');
  reject((v) => (v.open.blockers.unknown = { reason: 'X', message: 'x' }), 'неизвестный блокер');
  reject((v) => (v.history[0].allowedActions = ['complete']), 'действия у завершённого');
  reject((v) => (v.open.allowedActions = ['approve']), 'решения второй стороны нет');
  // Массив вместо объекта и null там, где нужен объект.
  reject((v) => (v.actions = []), 'actions массив');
  reject((v) => (v.open.author = { id: 'x' }), 'author без имени');
});

test('контракт: действия только по роли и личности сессии', async () => {
  const all = await views();
  const pick = (predicate) => all.find(predicate);
  // Назначенный наладчик: complete/pause не принимаются для другого наладчика и застройщика.
  const assigned = pick(
    ({ who, view }) => who.actorId === 'tech2' && view.open?.allowedActions.includes('complete'),
  );
  assert.ok(assigned);
  assert.equal(serviceViewMatches(assigned.view, assigned.payload, session('tech', 'tech')), false);
  assert.equal(
    serviceViewMatches(assigned.view, assigned.payload, session('admin', 'tech2')),
    false,
  );
  // «Вернуть в работу» К9 (Р-131): разрешение для tech/admin/manager не принимается.
  const returnable = pick(
    ({ who, view }) => who.role === 'rp' && view.actions.returnToService.allowed,
  );
  assert.ok(returnable);
  for (const role of ['tech', 'admin', 'manager']) {
    assert.equal(
      serviceViewMatches(returnable.view, returnable.payload, session(role, 'x')),
      false,
      role,
    );
  }
  for (const role of ['engineer'])
    assert.equal(
      serviceViewMatches(returnable.view, returnable.payload, session(role, 'rp1')),
      false,
      'ответ другой роли',
    );
  // Администратор (застройщик) видит сервис без действий и без кнопки «Вернуть в работу».
  const developer = all.filter(({ who }) => who.role === 'admin');
  assert.ok(developer.length);
  for (const { view } of developer) {
    assert.equal(view.actions.returnToService.allowed, false);
    for (const item of [view.open, ...view.history].filter(Boolean))
      assert.deepEqual(item.allowedActions, []);
  }
  // Внешняя сторона не принимает неотгруженную квартиру.
  const unshipped = pick(({ view }) => view.shipped === false);
  assert.ok(unshipped);
  assert.equal(
    serviceViewMatches(unshipped.view, unshipped.payload, session('manager', 'manager1')),
    false,
  );
});

test('контракт команд: тот же requestId и объект, строгий конверт', async () => {
  const { service } = producer();
  const tech = session('tech', 'tech2');
  const payload = { objectId: 'o1', requestId: 'SRV-104' };
  const done = await service.completeServiceWork(tech, {
    ...payload,
    completion: 'Сценарии загружены повторно.',
  });
  assert.equal(serviceCommandMatches('completeServiceWork', done, payload, tech), true);
  assert.equal(
    serviceCommandMatches('completeServiceWork', done, { ...payload, requestId: 'SRV-999' }, tech),
    false,
  );
  assert.equal(
    serviceCommandMatches('completeServiceWork', done, { ...payload, objectId: 'o2' }, tech),
    false,
  );
  assert.equal(
    serviceCommandMatches('completeServiceWork', { ...done, extra: 1 }, payload, tech),
    false,
  );
  assert.equal(
    serviceCommandMatches(
      'completeServiceWork',
      { ...done, request: { ...done.request, bound: [] } },
      payload,
      tech,
    ),
    false,
  );
  assert.equal(
    serviceCommandMatches('completeServiceWork', done, payload, session('tech', 'tech')),
    false,
  );
  assert.equal(serviceRequestMatches(done.request, { objectId: 'o1' }, tech), true);
});

test('HTTP-транспорт: чужой/внедрённый ответ getApartmentService → CONTRACT; команда → OUTCOME_UNKNOWN', async () => {
  const { createHttpApplicationApi } = await import('../api/http-application.ts');
  const fixtures = await import('./fixtures/service-contract.test-data.ts');
  const identity = {
    actorId: 'server-user',
    role: 'tech',
    displayName: 'Наладчик',
    csrfToken: 'csrf',
  };
  const json = (body) => new Response(JSON.stringify(body), { status: 200 });
  const api = (reply) =>
    createHttpApplicationApi({
      fetchImpl: async (url) => {
        if (url.endsWith('/session')) return json(identity);
        return json(reply(url));
      },
    });
  const scope = { objectId: 'object', apartmentId: 'row' };
  const good = await api(() => fixtures.serviceViewDto('tech')).getApartmentService(scope);
  assert.equal(good.apartmentId, 'row');
  for (const body of [
    fixtures.serviceViewDto('tech', { objectId: 'foreign' }),
    fixtures.serviceViewDto('tech', { apartmentId: 'foreign-row' }),
    fixtures.serviceViewDto('tech', { pairingHistory: [] }),
    // Устаревший ответ другого пользователя той же роли с тем же списком — не принимается.
    fixtures.serviceViewDto('tech', { actorId: 'other-tech' }),
    fixtures.serviceViewDto('engineer'),
    fixtures.serviceViewDto('tech', {
      open: fixtures.serviceRequestDto({ allowedActions: ['approve', 'reject'] }),
    }),
    fixtures.serviceViewDto('tech', {
      open: fixtures.serviceRequestDto({ place: 'Квартира' }),
    }),
  ]) {
    await assert.rejects(api(() => body).getApartmentService(scope), { code: 'CONTRACT' });
  }
  const client = api(() => fixtures.serviceCommandDto({ id: 'SRV-other' }));
  await assert.rejects(
    client.completeServiceWork({ objectId: 'object', requestId: 'SRV-1', completion: 'готово' }),
    { code: 'OUTCOME_UNKNOWN' },
  );
  await assert.rejects(client.getApartmentService(scope), { code: 'REFRESH_REQUIRED' });
});
