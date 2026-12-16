import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createServiceBlocker,
  isOpenServiceRequest,
  openStartedService,
  serviceStatusLabel,
} from './service-rules.ts';
import { createServiceRequestMethods, createServiceRequestService } from './service-api.ts';
import { serviceHarnessState } from './fixtures/service-state.test-data.ts';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function fixture(mutate = () => {}) {
  let state = serviceHarnessState();
  mutate(state);
  let saves = 0;
  const service = createServiceRequestService({
    read: () => structuredClone(state),
    save: (next) => {
      saves++;
      state = structuredClone(next);
    },
    ApiError,
    now: () => '2026-12-08T10:00:00.000Z',
    // Проверки мастера наладки – зона assembly_finish; здесь заглушка с явным результатом.
    assemblyBlocker: (row) => row.testAssemblyBlocker || '',
  });
  return { service, state: () => state, saves: () => saves };
}
const session = (role, actorId, extra = {}) => ({
  role,
  actorId,
  displayName: actorId,
  objectIds: ['o1'],
  ...extra,
});
const rp = session('rp', 'rp1');
const dev = session('dev', 'dev1');
const tech = session('tech', 'tech');

async function rejects(promise, code, message, reason) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    if (message) assert.equal(error.message, message);
    if (reason) assert.equal(error.reason, reason);
    return true;
  });
}

test('правила Р-131: два статуса сервиса, подписи как у сборки', () => {
  assert.equal(serviceStatusLabel('Работы начаты'), 'В работе');
  assert.equal(serviceStatusLabel('Работы начаты', true), 'Приостановлен');
  assert.equal(serviceStatusLabel('Завершена'), 'Завершена');
  for (const status of ['Завершена', 'Закрыто']) {
    assert.equal(isOpenServiceRequest({ status }), false);
  }
  assert.equal(isOpenServiceRequest({ status: 'Работы начаты' }), true);
});

test('правила: «Вернуть в работу» К9 – только интегратор, блокеры по порядку', () => {
  const state = serviceHarnessState();
  const ctx = { templates: state.templates, services: state.services, rows: state.rows };
  const row = (id) => state.rows.find((item) => item.id === id);
  for (const role of ['tech', 'dev', 'manager'])
    assert.equal(createServiceBlocker(row('a030'), role, ctx), 'FORBIDDEN', role);
  for (const role of ['admin', 'rp', 'engineer'])
    assert.equal(createServiceBlocker(row('a030'), role, ctx), '', role);
  assert.equal(createServiceBlocker(row('a049'), 'rp', ctx), 'NOT_SHIPPED');
  assert.equal(createServiceBlocker(row('a017'), 'rp', ctx), 'RESIDENT_ACCEPTED');
  assert.equal(createServiceBlocker(row('a034'), 'rp', ctx), 'SERVICE_ALREADY_OPEN');
  assert.equal(
    createServiceBlocker(
      { ...row('a030'), workflow: { failures: { S1: { detail: 'нет ответа' } } } },
      'rp',
      ctx,
    ),
    'KIT_NOT_READY',
  );
  // Устаревшее текстовое поле problem больше не блокирует.
  assert.equal(createServiceBlocker({ ...row('a030'), problem: 'x' }, 'rp', ctx), '');
  assert.equal(createServiceBlocker(row('a032'), 'admin', ctx), '');
});

test('openStartedService: SRV-N сразу «Работы начаты», этап и исполнитель, зеркало строки', () => {
  const state = serviceHarnessState();
  const row = state.rows.find((item) => item.id === 'a030');
  const item = openStartedService(state, row, {
    by: 'rp1',
    byName: 'Олег Проектов',
    problem: 'Заменить датчик',
    stage: 'devices',
    worker: 'tech2',
    at: '2026-12-08T09:00:00.000Z',
  });
  assert.deepEqual(
    [item.id, item.status, item.origin, item.stage, item.worker, item.startedBy],
    ['SRV-106', 'Работы начаты', 'Интегратор', 'devices', 'tech2', 'rp1'],
  );
  for (const key of ['place', 'decision', 'workTypes'])
    assert.equal(Object.hasOwn(item, key), false);
  assert.equal(state.serviceSequence, 106);
  assert.deepEqual(
    [row.service, row.workCase.serviceId, row.workCase.status],
    [true, 'SRV-106', 'В работе'],
  );
});

test('сессия: fail closed, чужой объект скрыт, застройщик видит только отгруженные', async () => {
  const { service } = fixture((state) => {
    state.rows.push({ id: 'b1', number: '101', obj: 'o2', shipped: true });
  });
  await rejects(
    service.getApartmentService(
      { role: 'rp', actorId: 'rp1' },
      { objectId: 'o1', apartmentId: 'a030' },
    ),
    'AUTH_REQUIRED',
  );
  await rejects(
    service.getApartmentService(
      { ...rp, objectIds: 'o1' },
      { objectId: 'o1', apartmentId: 'a030' },
    ),
    'AUTH_REQUIRED',
  );
  await rejects(
    service.getApartmentService(rp, { objectId: 'o2', apartmentId: 'b1' }),
    'NOT_FOUND',
    'Объект не найден',
  );
  await rejects(
    service.getApartmentService(rp, { objectId: 'o1', apartmentId: 'b1' }),
    'NOT_FOUND',
  );
  await rejects(
    service.getApartmentService(session('guest', 'g'), { objectId: 'o1', apartmentId: 'a030' }),
    'FORBIDDEN',
    'Нет доступа',
  );
  await rejects(
    service.getApartmentService(dev, { objectId: 'o1', apartmentId: 'a049' }),
    'FORBIDDEN',
    'Квартира недоступна в вашей области просмотра.',
  );
  const view = await service.getApartmentService(session('manager', 'manager1'), {
    objectId: 'o1',
    apartmentId: 'a032',
  });
  assert.equal(view.open, null);
  assert.deepEqual(
    view.history.map((item) => item.id),
    ['SRV-102'],
  );
  assert.equal(view.actions.returnToService.blocker.reason, 'FORBIDDEN');
  // role/objectIds из input игнорируются
  const spoof = await service.getApartmentService(session('manager', 'manager1'), {
    objectId: 'o1',
    apartmentId: 'a030',
    role: 'admin',
    objectIds: ['o2'],
  });
  assert.equal(spoof.actions.returnToService.allowed, false);
});

test('завершение: после паузы нужно продолжить работы и описать выполненное', async () => {
  const ref = { objectId: 'o1', requestId: 'SRV-105' };
  await rejects(
    fixture().service.completeServiceWork(tech, { ...ref, completion: 'Проверено' }),
    'CONFLICT',
    'Сервис не в работе',
  );
  const { service, state } = fixture((s) => {
    s.rows.find((r) => r.id === 'a031').paused = false;
  });
  await rejects(
    service.completeServiceWork(tech, { objectId: 'o1', requestId: 'SRV-102', completion: 'x' }),
    'CONFLICT',
    'Сервис не в работе',
  );
  await rejects(
    service.completeServiceWork(session('tech', 'tech2'), { ...ref, completion: 'x' }),
    'CONFLICT',
    'Завершить может назначенный наладчик',
  );
  await rejects(
    service.completeServiceWork(tech, { ...ref, completion: ' ' }),
    'VALIDATION',
    'Опишите выполненные работы',
  );
  const blocked = (patch, message) =>
    rejects(
      fixture((s) =>
        Object.assign(
          s.rows.find((row) => row.id === 'a031'),
          { paused: false },
          patch,
        ),
      ).service.completeServiceWork(tech, { ...ref, completion: 'x' }),
      'CONFLICT',
      message,
    );
  await blocked({ checkInProgress: 'test-check' }, 'Дождитесь безопасной остановки');
  await blocked(
    { testAssemblyBlocker: 'STEPS_NOT_CONFIRMED' },
    'Сначала повторно подтвердите затронутые шаги наладки',
  );
  await blocked({ testAssemblyBlocker: 'CHECKS_FAILED' }, 'Есть непройденные проверки');
  await blocked({ testAssemblyBlocker: 'EXTRA_DEVICES' }, 'Уберите лишние устройства');
  await blocked(
    { testAssemblyBlocker: 'OK' },
    'Сначала повторно подтвердите затронутые шаги наладки',
  );
  const view = await service.getApartmentService(tech, { objectId: 'o1', apartmentId: 'a031' });
  assert.equal(view.open.paused, false);
  assert.ok(view.open.allowedActions.includes('complete'));
  // Вида работ больше нет (Р-131): комментария достаточно.
  const done = await service.completeServiceWork(tech, { ...ref, completion: 'Датчик заменён' });
  assert.equal(done.message, 'Сервис завершён, комплект снова готов');
  assert.equal(
    Object.hasOwn(
      state().services.find((i) => i.id === 'SRV-105'),
      'workTypes',
    ),
    false,
  );
  const row = state().rows.find((item) => item.id === 'a031');
  assert.deepEqual(
    [row.sealed, row.started, row.paused, row.pending, row.service],
    [true, false, false, undefined, undefined],
  );
  assert.equal(state().audit[0].text, 'Завершён сервис SRV-105 по квартире 031: Датчик заменён');
  const after = await service.getApartmentService(rp, { objectId: 'o1', apartmentId: 'a031' });
  assert.equal(after.open, null);
  assert.equal(after.actions.returnToService.allowed, true);
});

test('демо-адаптер: роль из вызова, область – из состояния эмулятора', async () => {
  let state = serviceHarnessState();
  const api = createServiceRequestMethods({
    read: () => structuredClone(state),
    save: (next) => {
      state = next;
    },
    ApiError,
  });
  const view = await api.getApartmentService({
    role: 'rp',
    actorId: 'rp1',
    objectId: 'o1',
    apartmentId: 'a031',
  });
  // Сервис на паузе: смена наладчика доступна, как в сборке.
  assert.deepEqual(view.open.allowedActions, ['assignWorker']);
  assert.equal(view.open.author.name, 'Ирина Админова');
  await rejects(
    api.getApartmentService({ role: 'rp', objectId: 'o1', apartmentId: 'a034' }),
    'AUTH_REQUIRED',
  );
});

test('связанная с обновлением работа: только внутри начатого сервиса', async () => {
  const linked = await import('./service-linked.ts');
  const state = serviceHarnessState();
  state.services.find((item) => item.id === 'SRV-104').workId = 'W1';
  assert.equal(linked.linkedServiceStartBlocker(state, 'W1'), null);
  assert.equal(linked.linkedServiceStartBlocker(state, 'W-none'), null);
  const request = linked.startLinkedService(state, {
    workId: 'W1',
    actorId: 'tech2',
    at: '2026-12-08T10:00:00.000Z',
  });
  assert.equal(request.status, 'Работы начаты');
  assert.equal(request.startedBy, 'rp1', 'начатый сервис не переписывается');
  // Завершённый сервис работу по обновлению не начинает.
  state.services.find((item) => item.id === 'SRV-102').workId = 'W2';
  assert.throws(
    () => linked.startLinkedService(state, { workId: 'W2', actorId: 'tech2', at: 't' }),
    {
      reason: 'SERVICE_NOT_APPROVED',
    },
  );
});

test('архив жителя: завершение fail closed RESIDENT_ACCEPTED, без записи', async () => {
  const linked = await import('./service-linked.ts');
  const { service, saves } = fixture((s) => {
    for (const id of ['a031', 'a034']) s.rows.find((row) => row.id === id).resident = true;
  });
  await rejects(
    service.completeServiceWork(tech, { objectId: 'o1', requestId: 'SRV-105', completion: 'x' }),
    'CONFLICT',
    'Проект принят жителем',
    'RESIDENT_ACCEPTED',
  );
  assert.equal(saves(), 0);
  const state = serviceHarnessState();
  state.rows.find((row) => row.id === 'a034').resident = true;
  state.services.find((item) => item.id === 'SRV-104').workId = 'W9';
  assert.throws(
    () => linked.startLinkedService(state, { workId: 'W9', actorId: 'tech', at: 't' }),
    { reason: 'RESIDENT_ACCEPTED' },
  );
});

test('завершение fail closed: без подключённых проверок мастера закрыть сервис нельзя', async () => {
  let state = serviceHarnessState();
  state.rows.find((r) => r.id === 'a031').paused = false;
  const make = (assemblyBlocker) =>
    createServiceRequestService({
      read: () => structuredClone(state),
      save: (next) => {
        state = structuredClone(next);
      },
      ApiError,
      ...(assemblyBlocker ? { assemblyBlocker } : {}),
    });
  const ref = {
    objectId: 'o1',
    requestId: 'SRV-105',
    completion: 'Датчик заменён',
  };
  for (const service of [
    make(),
    make(() => {
      throw new Error('нет данных мастера');
    }),
    make(() => undefined),
  ]) {
    const view = await service.getApartmentService(tech, { objectId: 'o1', apartmentId: 'a031' });
    assert.equal(view.open.blockers.complete.reason, 'STEPS_NOT_CONFIRMED');
    await rejects(
      service.completeServiceWork(tech, ref),
      'CONFLICT',
      'Сначала повторно подтвердите затронутые шаги наладки',
      'STEPS_NOT_CONFIRMED',
    );
  }
  assert.equal(state.services.find((item) => item.id === 'SRV-105').status, 'Работы начаты');
  let seen = null;
  await make((row, full, { request }) => {
    seen = [row.id, Array.isArray(full.rows), request.id];
    return '';
  }).completeServiceWork(tech, ref);
  assert.deepEqual(seen, ['a031', true, 'SRV-105']);
});

test('зеркало: workCase «В работе» – общий признак активной квартиры, приглашение блокируется', async () => {
  const rules = await import('./service-rules.ts');
  const { activeApartment } = await import('../api/work-session.ts');
  const state = serviceHarnessState();
  const row = state.rows.find((item) => item.id === 'a031');
  assert.deepEqual(
    [row.service, row.workCase.kind, row.workCase.serviceId, row.workCase.status],
    [true, 'service', 'SRV-105', 'В работе'],
  );
  // Р-131 (общий лимит): начатый сервис – активная квартира наладчика; на паузе – нет.
  assert.notEqual(activeApartment(state, 'tech', 'a049')?.id, 'a031');
  row.paused = false;
  assert.equal(activeApartment(state, 'tech', 'a049')?.id, 'a031');
  assert.deepEqual(rules.serviceInviteBlocker(row, state), {
    reason: 'SERVICE_OPEN',
    message: 'Сначала завершите сервис',
  });
  // Наследие: сохранённый флаг без записи заявки – открыт (fail closed), но без фактов.
  const legacy = { id: 'x1', service: true };
  assert.equal(rules.legacyServiceOpen(legacy, state.services), true);
  assert.ok(rules.serviceInviteBlocker(legacy, state));
  const view = { rows: [legacy], services: [] };
  rules.syncServiceMirror(view, 'x1');
  assert.equal(legacy.service, true);
  assert.equal(rules.serviceInviteBlocker({ id: 'a030' }, state), null);
});
