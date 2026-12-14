import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDecideService,
  createServiceBlocker,
  isOpenServiceRequest,
  serviceStatusLabel,
  validateServiceRequest,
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

test('правила: статусы, открытость, валидация в порядке прототипа', () => {
  assert.equal(serviceStatusLabel('Работы начаты'), 'Исполняется');
  assert.equal(serviceStatusLabel('На подтверждении'), 'Создана');
  assert.equal(serviceStatusLabel('Отклонена'), 'Отклонена');
  for (const status of ['Завершена', 'Отклонена', 'Отозвана', 'Закрыто', 'Отозвано']) {
    assert.equal(isOpenServiceRequest({ status }), false);
  }
  assert.equal(isOpenServiceRequest({ status: 'Подтверждена' }), true);
  assert.equal(
    validateServiceRequest({ problem: ' ', place: 'Стенд' }).message,
    'Укажите, что нужно сделать',
  );
  assert.equal(
    validateServiceRequest({ problem: 'x', place: '' }).message,
    'Выберите место выполнения работ',
  );
  assert.equal(
    validateServiceRequest({ problem: 'x'.repeat(4001), place: 'Стенд' }).field,
    'problem',
  );
  assert.equal(validateServiceRequest({ problem: 'x', place: 'Квартира' }), null);
});

test('правила: блокеры создания по порядку', () => {
  const state = serviceHarnessState();
  const ctx = { templates: state.templates, services: state.services, rows: state.rows };
  const row = (id) => state.rows.find((item) => item.id === id);
  assert.equal(createServiceBlocker(row('a030'), 'tech', ctx), 'FORBIDDEN');
  assert.equal(createServiceBlocker(row('a030'), 'engineer', ctx), '');
  assert.equal(createServiceBlocker(row('a030'), 'manager', ctx), 'FORBIDDEN');
  assert.equal(createServiceBlocker(row('a049'), 'rp', ctx), 'NOT_SHIPPED');
  assert.equal(createServiceBlocker(row('a017'), 'rp', ctx), 'RESIDENT_ACCEPTED');
  assert.equal(createServiceBlocker(row('a033'), 'dev', ctx), 'SERVICE_ALREADY_OPEN');
  assert.equal(
    createServiceBlocker(
      { ...row('a030'), workflow: { failures: { S1: { detail: 'нет ответа' } } } },
      'dev',
      ctx,
    ),
    'KIT_NOT_READY',
  );
  assert.equal(createServiceBlocker(row('a030'), 'dev', ctx), '');
  // Устаревшее текстовое поле problem больше не блокирует.
  assert.equal(createServiceBlocker({ ...row('a030'), problem: 'x' }, 'dev', ctx), '');
  assert.equal(createServiceBlocker(row('a032'), 'admin', ctx), '');
});

test('правила: решает только вторая сторона', () => {
  const fromDev = { kind: 'request', status: 'На подтверждении', origin: 'Застройщик' };
  const fromIntegrator = { ...fromDev, origin: 'Интегратор' };
  assert.equal(canDecideService(fromDev, 'rp'), true);
  assert.equal(canDecideService(fromDev, 'admin'), true);
  assert.equal(canDecideService(fromDev, 'dev'), false);
  assert.equal(canDecideService(fromIntegrator, 'dev'), true);
  assert.equal(canDecideService(fromIntegrator, 'manager'), false);
  assert.equal(canDecideService(fromIntegrator, 'rp'), false);
  assert.equal(canDecideService({ ...fromDev, status: 'Подтверждена' }, 'rp'), false);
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
    ['SRV-102', 'SRV-101'],
  );
  assert.equal(view.actions.requestService.blocker.reason, 'FORBIDDEN');
  // role/objectIds из input игнорируются
  const spoof = await service.getApartmentService(session('manager', 'manager1'), {
    objectId: 'o1',
    apartmentId: 'a030',
    role: 'admin',
    objectIds: ['o2'],
  });
  assert.equal(spoof.actions.requestService.allowed, false);
});

test('создание: блокер раньше валидации, затем текст и место; ошибка ничего не пишет', async () => {
  const { service, saves } = fixture();
  await rejects(
    service.createServiceRequest(dev, {
      objectId: 'o1',
      apartmentId: 'a033',
      problem: '',
      place: '',
    }),
    'CONFLICT',
    'По квартире уже есть открытый сервис',
    'SERVICE_ALREADY_OPEN',
  );
  await rejects(
    service.createServiceRequest(session('tech', 'tech'), {
      objectId: 'o1',
      apartmentId: 'a030',
      problem: 'x',
      place: 'Стенд',
    }),
    'FORBIDDEN',
    'Передать в сервис могут администратор, инженер и РП застройщика или интегратора',
  );
  await rejects(
    service.createServiceRequest(dev, {
      objectId: 'o1',
      apartmentId: 'a030',
      problem: ' ',
      place: 'Стенд',
    }),
    'VALIDATION',
    'Укажите, что нужно сделать',
  );
  await rejects(
    service.createServiceRequest(dev, {
      objectId: 'o1',
      apartmentId: 'a030',
      problem: 'x',
      place: 'Подвал',
    }),
    'VALIDATION',
    'Выберите место выполнения работ',
  );
  assert.equal(saves(), 0);
});

test('создание: SRV-106, origin по стороне автора, аудит, идемпотентность', async () => {
  const { service, state, saves } = fixture();
  const input = {
    objectId: 'o1',
    apartmentId: 'a030',
    problem: 'Заменить выключатель S1',
    place: 'Стенд',
    idempotencyKey: 'k1',
  };
  const created = await service.createServiceRequest(
    session('dev', 'dev1', { displayName: 'Мария Застройщикова' }),
    input,
  );
  assert.equal(created.request.id, 'SRV-106');
  assert.equal(created.request.status, 'На подтверждении');
  assert.equal(created.request.origin, 'Застройщик');
  assert.equal(created.request.awaitingDecisionFrom, 'integrator');
  assert.equal(created.message, 'Заявка передана на подтверждение');
  assert.equal(created.revision, 2);
  const saved = state();
  assert.equal(saved.rows.find((row) => row.id === 'a030').service, true);
  assert.equal(saved.services.at(-1).worker, 'tech2');
  assert.equal(
    saved.audit[0].text,
    'Квартира 030: сервисная заявка SRV-106 передана на подтверждение. Место: Стенд. Заменить выключатель S1',
  );
  const replay = await service.createServiceRequest(dev, input);
  assert.equal(replay.replayed, true);
  assert.equal(replay.request.id, 'SRV-106');
  assert.equal(saves(), 1);
  await rejects(service.createServiceRequest(dev, { ...input, problem: 'другое' }), 'CONFLICT');
  const admin = await service.createServiceRequest(session('admin', 'admin1'), {
    objectId: 'o1',
    apartmentId: 'a032',
    problem: 'Проверить',
    place: 'Квартира',
  });
  assert.equal(admin.request.origin, 'Интегратор');
  assert.equal(admin.request.id, 'SRV-107');
});

test('решение: вторая сторона, гонка даёт один переход, отклонение требует обоснования', async () => {
  const { service, state, saves } = fixture((s) => {
    s.rows.find((r) => r.id === 'a033').worker = 'tech';
  });
  const ref = { objectId: 'o1', requestId: 'SRV-103' };
  const empty = fixture();
  await rejects(empty.service.approveServiceRequest(rp, ref), 'VALIDATION', 'Укажите исполнителя');
  assert.equal(empty.saves(), 0);
  await rejects(
    service.approveServiceRequest(dev, ref),
    'FORBIDDEN',
    'Решение по заявке недоступно',
    'DECISION_NOT_ALLOWED',
  );
  await rejects(
    service.rejectServiceRequest(rp, { ...ref, comment: ' ' }),
    'VALIDATION',
    'Укажите обоснование отклонения',
  );
  assert.equal(saves(), 0);
  const [first, second] = await Promise.allSettled([
    service.approveServiceRequest(rp, { ...ref, comment: 'Ок' }),
    service.rejectServiceRequest(session('admin', 'admin1'), { ...ref, comment: 'Нет' }),
  ]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(first.value.message, 'Заявка подтверждена');
  assert.equal(second.status, 'rejected');
  assert.equal(second.reason.reason, 'STATUS_CHANGED');
  assert.equal(saves(), 1);
  assert.equal(state().services.find((item) => item.id === 'SRV-103').status, 'Подтверждена');
  assert.equal(state().audit[0].text, 'Квартира 033: заявка SRV-103 подтверждена. Ок');
});

test('отклонение закрывает сервис и отменяет назначенную связанную работу', async () => {
  const { service, state } = fixture((s) => {
    const row = s.rows.find((item) => item.id === 'a033');
    row.changeWork = { id: 'WORK-1', status: 'Назначена' };
    s.services.find((item) => item.id === 'SRV-103').workId = 'WORK-1';
  });
  const done = await service.rejectServiceRequest(rp, {
    objectId: 'o1',
    requestId: 'SRV-103',
    comment: 'Не гарантийный случай',
  });
  assert.equal(done.message, 'Заявка отклонена');
  const row = state().rows.find((item) => item.id === 'a033');
  assert.equal(row.service, undefined);
  assert.equal(row.changeWork.status, 'Отменена');
  assert.equal(
    state().audit[1].text,
    'Квартира 033: заявка SRV-103 отклонена. Не гарантийный случай',
  );
});

test('отзыв: только автор и только до решения', async () => {
  const { service, state } = fixture();
  const ref = { objectId: 'o1', requestId: 'SRV-103' };
  await rejects(
    service.withdrawServiceRequest(session('dev', 'dev2'), ref),
    'FORBIDDEN',
    null,
    'NOT_AUTHOR',
  );
  const view = await service.getApartmentService(dev, { objectId: 'o1', apartmentId: 'a033' });
  assert.deepEqual(view.open.allowedActions, ['withdraw']);
  await service.withdrawServiceRequest(dev, ref);
  assert.equal(state().services.find((item) => item.id === 'SRV-103').status, 'Отозвана');
  assert.equal(state().audit[0].text, 'Отозвана сервисная заявка SRV-103');
  await rejects(service.withdrawServiceRequest(dev, ref), 'CONFLICT', null, 'STATUS_CHANGED');
});

test('сервис начинает только назначенный наладчик, активная сборка не приостанавливается', async () => {
  const { service, state } = fixture();
  const ref = { objectId: 'o1', requestId: 'SRV-104' };
  await rejects(
    service.startServiceWork(session('tech', 'tech2'), ref),
    'CONFLICT',
    'Начать работу может назначенный наладчик после подтверждения заявки',
  );
  await assert.rejects(service.startServiceWork(rp, ref), {
    code: 'CONFLICT',
    reason: 'NOT_STARTABLE',
    details: { check: 'worker', status: 'Подтверждена' },
  });
  const view = await service.getApartmentService(tech, { objectId: 'o1', apartmentId: 'a034' });
  assert.deepEqual(view.open.allowedActions, ['start']);
  assert.equal(view.open.blockers.start, undefined);
  await service.startServiceWork(tech, ref);
  assert.notEqual(state().rows.find((r) => r.id === 'a045').paused, true);
  const free = fixture((s) => {
    s.rows.find((row) => row.id === 'a045').paused = true;
  });
  const started = await free.service.startServiceWork(tech, ref);
  assert.equal(started.request.status, 'Работы начаты');
  assert.equal(started.request.statusLabel, 'Исполняется');
  const row = free.state().rows.find((item) => item.id === 'a034');
  assert.deepEqual([row.sealed, row.started, row.paused], [false, true, false]);
  assert.equal(free.state().audit[0].text, 'Начат сервис SRV-104 по квартире 034');
  assert.equal(state().services.find((item) => item.id === 'SRV-104').status, 'Работы начаты');
});

test('завершение: после паузы нужно продолжить работы, указать объём и вид', async () => {
  const ref = { objectId: 'o1', requestId: 'SRV-105' };
  await rejects(
    fixture().service.completeServiceWork(tech, {
      ...ref,
      completion: 'Проверено',
      workTypes: ['Сервисные'],
    }),
    'CONFLICT',
    'Сервис не в работе',
  );
  const { service, state } = fixture((s) => {
    s.rows.find((r) => r.id === 'a031').paused = false;
  });
  await rejects(
    service.completeServiceWork(tech, { objectId: 'o1', requestId: 'SRV-104', completion: 'x' }),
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
  assert.deepEqual(view.open.allowedActions, ['complete']);
  await rejects(
    service.completeServiceWork(tech, { ...ref, completion: 'Проверено' }),
    'VALIDATION',
    'Укажите вид выполненных работ',
  );
  const done = await service.completeServiceWork(tech, {
    ...ref,
    completion: 'Датчик заменён',
    workTypes: ['Сервисные'],
  });
  assert.equal(done.message, 'Сервис завершён, комплект снова готов');
  const row = state().rows.find((item) => item.id === 'a031');
  assert.deepEqual(
    [row.sealed, row.started, row.paused, row.pending, row.service],
    [true, false, false, undefined, undefined],
  );
  assert.equal(state().audit[0].text, 'Завершён сервис SRV-105 по квартире 031: Датчик заменён');
  const after = await service.getApartmentService(dev, { objectId: 'o1', apartmentId: 'a031' });
  assert.equal(after.open, null);
  assert.equal(after.actions.requestService.allowed, true);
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
    apartmentId: 'a033',
  });
  assert.deepEqual(view.open.allowedActions, ['approve', 'reject', 'assignWorker']);
  assert.equal(view.open.author.name, 'Мария Застройщикова');
  await rejects(
    api.getApartmentService({ role: 'rp', objectId: 'o1', apartmentId: 'a033' }),
    'AUTH_REQUIRED',
  );
});

test('связанная с обновлением заявка: создаёт scenarios, решает застройщик, старт/автозавершение', async () => {
  const linked = await import('./service-linked.ts');
  let state = serviceHarnessState();
  const request = linked.openLinkedServiceRequest(state, {
    rowId: 'a030',
    workId: 'W1',
    problem: 'Обновить шаблон до v3',
    actorId: 'engineer1',
    at: '2026-12-08T09:00:00.000Z',
  });
  assert.equal(request.id, 'SRV-106');
  assert.equal(request.origin, 'Интегратор');
  assert.equal(request.place, 'Стенд');
  assert.equal(state.rows.find((row) => row.id === 'a030').workCase.status, 'На подтверждении');
  assert.throws(
    () => linked.startLinkedService(state, { workId: 'W1', actorId: 'tech2', at: 'x' }),
    {
      reason: 'SERVICE_NOT_APPROVED',
      message: 'Сервис ещё не подтверждён второй стороной: начать работу нельзя',
    },
  );
  const service = createServiceRequestService({
    read: () => structuredClone(state),
    save: (next) => {
      state = structuredClone(next);
    },
    ApiError,
  });
  const view = await service.getApartmentService(tech, { objectId: 'o1', apartmentId: 'a030' });
  assert.equal(view.open.linkedWorkId, 'W1');
  await rejects(
    service.approveServiceRequest(rp, { objectId: 'o1', requestId: 'SRV-106' }),
    'FORBIDDEN',
  );
  await service.approveServiceRequest(dev, { objectId: 'o1', requestId: 'SRV-106' });
  assert.equal(state.rows.find((row) => row.id === 'a030').workCase.status, 'Подтверждена');
  await assert.rejects(
    service.startServiceWork(session('tech', 'tech2'), { objectId: 'o1', requestId: 'SRV-106' }),
    {
      code: 'CONFLICT',
      reason: 'LINKED_TO_UPDATE',
      details: { check: 'linkedWork', workId: 'W1' },
    },
  );
  linked.startLinkedService(state, {
    workId: 'W1',
    actorId: 'tech2',
    at: '2026-12-08T10:00:00.000Z',
  });
  assert.equal(linked.linkedServiceFor(state, 'W1').status, 'Работы начаты');
  linked.completeLinkedService(state, {
    workId: 'W1',
    version: 3,
    at: '2026-12-08T11:00:00.000Z',
    workerId: 'tech2',
  });
  const done = linked.linkedServiceFor(state, 'W1');
  assert.equal(done.completion, 'Работы по обновлению шаблона выполнены автоматически (v3)');
  assert.equal(state.rows.find((row) => row.id === 'a030').service, undefined);
  assert.equal(
    state.audit[0].text,
    'Сервис SRV-106 завершён автоматически после работ по обновлению шаблона',
  );
});

test('связанная заявка: отмена работы до начала → «Отозвана»; отклонение отменяет «Назначена»', async () => {
  const linked = await import('./service-linked.ts');
  const state = serviceHarnessState();
  linked.openLinkedServiceRequest(state, {
    rowId: 'a030',
    workId: 'W2',
    problem: 'p',
    actorId: 'e',
    at: 't',
  });
  linked.withdrawLinkedService(state, { workId: 'W2', at: 't2', comment: 'работа отменена' });
  assert.equal(linked.linkedServiceFor(state, 'W2').status, 'Отозвана');
  assert.equal(state.rows.find((row) => row.id === 'a030').service, undefined);
  let saved = state;
  saved.rows.find((row) => row.id === 'a030').changeWork = { id: 'W3', status: 'Назначена' };
  linked.openLinkedServiceRequest(saved, {
    rowId: 'a030',
    workId: 'W3',
    problem: 'p',
    actorId: 'e',
    at: 't',
  });
  const service = createServiceRequestService({
    read: () => structuredClone(saved),
    save: (next) => {
      saved = next;
    },
    ApiError,
  });
  await service.rejectServiceRequest(dev, {
    objectId: 'o1',
    requestId: 'SRV-107',
    comment: 'Не нужно',
  });
  assert.equal(saved.rows.find((row) => row.id === 'a030').changeWork.status, 'Отменена');
});

test('архив жителя: все мутации по заявке fail closed RESIDENT_ACCEPTED, без записи', async () => {
  const linked = await import('./service-linked.ts');
  const { service, saves } = fixture((s) => {
    for (const id of ['a031', 'a033', 'a034']) s.rows.find((row) => row.id === id).resident = true;
    s.services.find((item) => item.id === 'SRV-104').workId = 'W9';
  });
  const ref = (requestId) => ({ objectId: 'o1', requestId });
  const calls = [
    service.approveServiceRequest(rp, ref('SRV-103')),
    service.rejectServiceRequest(rp, { ...ref('SRV-103'), comment: 'x' }),
    service.withdrawServiceRequest(dev, ref('SRV-103')),
    service.startServiceWork(tech, ref('SRV-104')),
    service.completeServiceWork(tech, { ...ref('SRV-105'), completion: 'x' }),
  ];
  for (const call of calls)
    await rejects(call, 'CONFLICT', 'Проект принят жителем', 'RESIDENT_ACCEPTED');
  assert.equal(saves(), 0);
  const state = serviceHarnessState();
  state.rows.find((row) => row.id === 'a034').resident = true;
  state.services.find((item) => item.id === 'SRV-104').workId = 'W9';
  assert.throws(
    () => linked.startLinkedService(state, { workId: 'W9', actorId: 'tech', at: 't' }),
    { reason: 'RESIDENT_ACCEPTED' },
  );
  assert.throws(() => linked.withdrawLinkedService(state, { workId: 'W9', at: 't' }), {
    reason: 'RESIDENT_ACCEPTED',
  });
  assert.throws(() => linked.completeLinkedService(state, { workId: 'W9', version: 2, at: 't' }), {
    reason: 'RESIDENT_ACCEPTED',
  });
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
    workTypes: ['Сервисные'],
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
  row.paused = false;
  assert.notEqual(activeApartment(state, 'tech', 'a049')?.id, 'a031');
  assert.deepEqual(rules.serviceInviteBlocker(row, state), {
    reason: 'SERVICE_OPEN',
    message: 'Сначала закройте или отзовите сервисное обращение',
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
