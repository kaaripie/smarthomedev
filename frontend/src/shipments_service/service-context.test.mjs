// UC-18: отдельный сервисный контекст после отгрузки – пауза/возобновление только у
// назначенного наладчика начатого сервиса (Р-131); обычная наладка shipped-строк не открывается.
import { unpackStoredKitState } from '../api/kit-lifecycle.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationApi } from '../api/application.ts';
import { activeServiceContext } from './service-context.ts';

const KEY = 'smarthome-sdds-registry-v1';
function memory() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    state: () => unpackStoredKitState(JSON.parse(data.get(KEY))),
    patch(fn) {
      const state = unpackStoredKitState(JSON.parse(data.get(KEY)));
      fn(state);
      data.set(KEY, JSON.stringify(state));
    },
  };
}
const o1 = { objectId: 'o1' };

async function started() {
  const storage = memory();
  const api = await createApplicationApi({ mode: 'demo', storage });
  const as = (actorId) => api.switchDemoAccount({ actorId });
  // Р-131: сервис начинает интегратор «Вернуть в работу» отгруженного комплекта (К9).
  await as('rp');
  const back = await api.returnToWork({
    ...o1,
    rowId: 'a6',
    reason: 'Не работает выключатель',
    workerId: 'w2',
    stage: 'tests',
    expectedRevision: (await api.getRegistry(o1)).revision,
  });
  await as('w2');
  const created = { request: { id: back.serviceId } };
  const revision = async () => (await api.getRegistry(o1)).revision;
  const session = async (action, rowId = 'a6') =>
    api.changeWorkSession({
      ...o1,
      rowId,
      action,
      pauseReason: 'Неисправность',
      expectedRevision: await revision(),
    });
  return { api, as, storage, id: created.request.id, session, revision };
}

test('назначенный наладчик: начало → безопасная пауза → возобновление; история сессии', async () => {
  const { api, storage, id, session } = await started();
  let view = await api.getApartmentService({ ...o1, apartmentId: 'a6' });
  assert.equal(view.open.status, 'Работы начаты');
  assert.ok(view.open.allowedActions.includes('pause'));
  assert.ok(activeServiceContext(storage.state(), storage.state().rows[5], 'w2'));
  await session('pause');
  view = await api.getApartmentService({ ...o1, apartmentId: 'a6' });
  assert.equal(view.open.paused, true);
  assert.ok(view.open.allowedActions.includes('resume'));
  await assert.rejects(session('pause'), { code: 'BLOCKED', message: 'Работа уже приостановлена' });
  await session('resume');
  const row = storage.state().rows.find((item) => item.id === 'a6');
  assert.deepEqual(
    [row.paused, row.workSessionHistory.map((item) => item.action)],
    [false, ['pause', 'resume']],
  );
  // Завершение по-прежнему решает предикат мастера: у сид-строки нет фактов шагов.
  view = await api.getApartmentService({ ...o1, apartmentId: 'a6' });
  assert.equal(view.open.blockers.complete.reason, 'STEPS_NOT_CONFIRMED');
  await assert.rejects(api.completeServiceWork({ ...o1, requestId: id, completion: 'готово' }), {
    code: 'CONFLICT',
    reason: 'STEPS_NOT_CONFIRMED',
  });
});

test('негативы: другой наладчик, устаревшая ревизия, ожидание результата, занятость', async () => {
  const { api, as, storage, session, revision } = await started();
  const before = await revision();
  await assert.rejects(
    api.changeWorkSession({ ...o1, rowId: 'a6', action: 'pause', expectedRevision: before - 1 }),
    { code: 'CONFLICT' },
  );
  await as('w1');
  await assert.rejects(session('pause'), {
    code: 'BLOCKED',
    message: 'Действие доступно только назначенному наладчику',
  });
  await as('w2');
  storage.patch((state) => {
    state.rows.find((row) => row.id === 'a6').checkInProgress = 'test-check';
  });
  await assert.rejects(session('pause'), {
    code: 'BLOCKED',
    message: 'Дождитесь завершения поиска или операции',
  });
  storage.patch((state) => {
    state.rows.find((row) => row.id === 'a6').checkInProgress = null;
  });
  await session('pause');
  // Р-131 (общий лимит): активная сборка того же наладчика не даёт продолжить сервис.
  storage.patch((state) => {
    Object.assign(
      state.rows.find((row) => row.id === 'a4'),
      { worker: 'w2', paused: false, started: true, kitStatus: 'K3' },
    );
  });
  await assert.rejects(session('resume'), {
    code: 'BLOCKED',
    message: 'Сначала завершите или приостановите квартиру 202',
  });
  storage.patch((state) => {
    Object.assign(
      state.rows.find((row) => row.id === 'a4'),
      { paused: true, kitStatus: 'K4' },
    );
  });
  const other = storage.state().rows.find((r) => r.id === 'a4');
  await session('resume');
  // Сервис не меняет приостановленную сборку.
  assert.deepEqual(
    storage.state().rows.find((r) => r.id === 'a4'),
    other,
  );
  assert.equal(storage.state().revision, await revision());
});

test('без активной заявки shipped-строка не открывается; закрытие снимает контекст', async () => {
  const { as, storage, id, session } = await started();
  await as('w1');
  // 301 отгружена, наладчик w1, активной заявки нет – обычная сборка завершена.
  await assert.rejects(session('pause', 'a5'), {
    code: 'BLOCKED',
    message: 'Обычная сборка уже завершена',
  });
  await as('w2');
  await session('pause');
  // Смена ответственного/закрытие: контекст пропадает, старая вкладка получает отказ.
  storage.patch((state) => {
    state.services.find((item) => item.id === id).status = 'Завершена';
  });
  const state = storage.state();
  assert.equal(
    activeServiceContext(
      state,
      state.rows.find((r) => r.id === 'a6'),
      'w2',
    ),
    null,
  );
  await assert.rejects(session('resume'), { code: 'BLOCKED' });
  // Житель: архив неизменяем – контекста нет даже при открытой заявке.
  storage.patch((s) => {
    s.services.find((item) => item.id === id).status = 'Работы начаты';
    s.rows.find((r) => r.id === 'a6').resident = true;
  });
  const resident = storage.state();
  assert.equal(
    activeServiceContext(
      resident,
      resident.rows.find((r) => r.id === 'a6'),
      'w2',
    ),
    null,
  );
});
