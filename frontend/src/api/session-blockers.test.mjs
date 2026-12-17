// Структурные блокировки паузы и продолжения: код, текст (прежняя строка) и кто снимает.
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialRegistryState } from '../demo/initial-state.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { attentionReasons } from '../registry-view.ts';
import { resumeBlockerText, sessionBlockers } from './session-blockers.ts';
import { resumeBlocker, workSessionBlocker, workSessionReason } from './work-session.ts';
import { workspaceMatches } from './assembly-workspace-contract.ts';

const paused = (patch = {}) => {
  const state = initialRegistryState();
  const row = state.rows.find((item) => item.id === 'a3');
  Object.assign(row, { started: true, paused: true, phase: 'heads', ...patch });
  return { state, row };
};
const code = (state, row, actorId = 'w1', action = 'resume') =>
  workSessionBlocker(state, row, actorId, action)?.code ?? null;

test('каждая блокировка: код, прежний текст и роли, которые её снимают', () => {
  const cases = [
    [sessionBlockers.reassignment(), 'REASSIGNMENT_REQUIRED', 'Требует переназначения', ['admin', 'rp']],
    [sessionBlockers.notAssignee(), 'NOT_ASSIGNEE', 'Действие доступно только назначенному наладчику', ['admin', 'rp']],
    [sessionBlockers.serviceContext(), 'SERVICE_CONTEXT', 'Сервис выполняется в отдельном контексте', ['tech']],
    [sessionBlockers.kitFinished(), 'KIT_FINISHED', 'Обычная сборка уже завершена', []],
    [sessionBlockers.sealedKit(), 'KIT_FINISHED', 'Сборка завершена: комплект опломбирован', ['admin', 'rp', 'engineer']],
    [sessionBlockers.noTemplate(), 'NO_PUBLISHED_TEMPLATE', 'Не назначен опубликованный шаблон', ['engineer']],
    [sessionBlockers.otherApartment('a3', '201'), 'OTHER_ACTIVE_APARTMENT', 'Сначала завершите или приостановите квартиру 201', ['tech']],
    [sessionBlockers.safePoint('Дождитесь завершения поиска'), 'SAFE_POINT', 'Дождитесь завершения поиска', ['tech']],
  ]; // prettier-ignore
  for (const [blocker, expected, message, roles] of cases) {
    assert.deepEqual(Object.keys(blocker), ['code', 'message', 'resolver'], expected);
    assert.equal(blocker.code, expected);
    assert.equal(blocker.message, message);
    assert.deepEqual(blocker.resolver.roles, roles, expected);
    assert.ok(blocker.resolver.label.trim(), expected);
  }
  assert.deepEqual(sessionBlockers.reassignment().resolver.action, { kind: 'assignWorker' });
  // Р-133: решений по версии нет – и блокировки «ждём инженера» тоже.
  assert.equal('pendingDecision' in sessionBlockers, false);
  assert.equal('changeContext' in sessionBlockers, false);
  assert.deepEqual(sessionBlockers.otherApartment('a3', '201').resolver.action, {
    kind: 'openApartment',
    rowId: 'a3',
    number: '201',
  });
});

test('текст плашки: «Продолжить нельзя: <причина>. Снимает: <кто>.»', () => {
  assert.equal(
    resumeBlockerText(sessionBlockers.otherApartment('a3', '201')),
    'Продолжить нельзя: сначала завершите или приостановите квартиру 201. Снимает: наладчик: приостановите или завершите квартиру 201.',
  );
  assert.equal(
    resumeBlockerText(sessionBlockers.reassignment()),
    'Продолжить нельзя: требует переназначения. Снимает: администратор или РП.',
  );
  // Аббревиатуры и точка в конце причины не портят фразу.
  assert.equal(
    resumeBlockerText({ message: 'РП не подтвердил.', resolver: { label: 'РП' } }),
    'Продолжить нельзя: РП не подтвердил. Снимает: РП.',
  );
});

test('правила продолжения: порядок кодов, строковая причина сохраняется через message', () => {
  const run = (patch, actorId) => {
    const { state, row } = paused(patch);
    return code(state, row, actorId);
  };
  assert.equal(run({ needsReassignment: true }), 'REASSIGNMENT_REQUIRED');
  assert.equal(run({}, 'w2'), 'NOT_ASSIGNEE');
  assert.equal(run({ sealed: true }), 'KIT_FINISHED');
  assert.equal(run({ service: true }), 'SERVICE_CONTEXT');
  assert.equal(run({ checkInProgress: 'test-check' }), 'SAFE_POINT');
  assert.equal(
    run({ tpl: undefined, version: undefined, snapshot: undefined }),
    'NO_PUBLISHED_TEMPLATE',
  );
  // Устаревшее поле problem строки больше не блокирует ни продолжение, ни паузу.
  assert.equal(run({ problem: 'Не пройден тест' }), null);
  const { state, row } = paused({ problem: 'Не пройден тест' });
  assert.equal(workSessionReason(state, row, 'w1', 'resume'), '');
  // Р-133: новая версия шаблона не блокирует ни продолжение, ни паузу начатой сборки.
  const pending = paused();
  const t1 = pending.state.templates.find((item) => item.id === 't1');
  pending.state.templates.push({ ...t1, id: 't1v3', version: 3 });
  assert.equal(workSessionBlocker(pending.state, pending.row, 'w1', 'resume'), null);
  assert.equal(workSessionReason(pending.state, pending.row, 'w1', 'resume'), '');
  const running = paused({ paused: false });
  running.state.templates.push({ ...t1, id: 't1v3', version: 3 });
  assert.equal(code(running.state, running.row, 'w1', 'pause'), null);
  // Другая активная квартира наладчика.
  const other = paused();
  Object.assign(
    other.state.rows.find((item) => item.id === 'a4'),
    { worker: 'w1', started: true, paused: false },
  );
  const busy = workSessionBlocker(other.state, other.row, 'w1', 'resume');
  assert.equal(busy.code, 'OTHER_ACTIVE_APARTMENT');
  assert.equal(busy.resolver.action.rowId, 'a4');
});

test('resumeBlocker карточки: оценивается от имени назначенного наладчика для любой роли', () => {
  const pending = paused();
  const t1 = pending.state.templates.find((item) => item.id === 't1');
  pending.state.templates.push({ ...t1, id: 't1v3', version: 3 });
  for (const viewer of [
    { actorId: 'w1', role: 'tech' },
    { actorId: 'engineer', role: 'engineer' },
    { actorId: 'admin', role: 'admin' },
    { actorId: 'rp', role: 'rp' },
  ])
    assert.equal(resumeBlocker(pending.state, pending.row, viewer), null);
  // Чужой наладчик видит, что квартира не его; без наладчика снимают администратор или РП.
  assert.equal(resumeBlocker(pending.state, pending.row, { actorId: 'w2', role: 'tech' }).code, 'NOT_ASSIGNEE');
  const nobody = paused({ worker: null });
  const blocker = resumeBlocker(nobody.state, nobody.row, { actorId: 'admin', role: 'admin' });
  assert.equal(blocker.code, 'NOT_ASSIGNEE');
  assert.equal(blocker.message, 'Наладчик не назначен');
  // Не на паузе или продолжать можно — блокировки нет.
  const free = paused();
  assert.equal(resumeBlocker(free.state, free.row, { actorId: 'w1', role: 'tech' }), null);
  const running = paused({ paused: false });
  assert.equal(resumeBlocker(running.state, running.row, { actorId: 'w1', role: 'tech' }), null);
}); // prettier-ignore

test('демо: 402 продолжается; 503 на v1 при опубликованной v2 ждёт только лимита Р-19', async () => {
  const map = new Map();
  const api = createDemoApplicationApi({
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
  });
  const open = async (actorId, rowId) => {
    await api.switchDemoAccount({ actorId });
    return api.getApartmentWorkspace({ objectId: 'o1', rowId });
  };
  const flat402 = await open('w2', 'a8');
  assert.equal(flat402.resumeBlocker, null);
  assert.ok(flat402.allowedActions.includes('resume'));
  const registry = await api.getRegistry();
  const row402 = registry.rows.find((row) => row.id === 'a8');
  assert.equal('problem' in row402, false);
  // Строка интегратора приходит целиком: причины внимания — из настоящего провала канала.
  assert.deepEqual(attentionReasons(row402), [
    'Не пройдена проверка S1 · канал 2: По команде «Выключить» торшер остаётся включённым, событие от канала не пришло',
  ]);
  for (const actorId of ['w1', 'engineer', 'admin', 'rp']) {
    const flat503 = await open(actorId, 'a11');
    // Версия v1 не мешает; держит только общий лимит Р-19: у w1 в работе 201.
    assert.equal(flat503.resumeBlocker?.code, 'OTHER_ACTIVE_APARTMENT', actorId);
    assert.equal(flat503.resumeBlocker.resolver.action.number, '201', actorId);
  }
}); // prettier-ignore

test('демо: 502 (К5) после «Вернуть в работу» – обычная сборка без основания работ, полная карточка', async () => {
  const map = new Map();
  const api = createDemoApplicationApi({
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
  });
  let flat = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a10' });
  assert.equal(flat.returnPanel, true);
  const { revision } = await api.getRegistry();
  await api.returnToWork({ objectId: 'o1', rowId: 'a10', expectedRevision: revision, reason: 'Перепроверить упаковку', workerId: 'w2' });
  await api.switchDemoAccount({ actorId: 'rp' });
  flat = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a10' });
  assert.equal('workBasis' in flat, false);
  assert.equal(flat.resumeBlocker, null);
  assert.equal(flat.returnPanel, false);
  // Карточка не урезается: не исполнитель видит панели этапов только для чтения.
  assert.ok(flat.headControls, 'headControls для РП');
  assert.ok(flat.deviceControls, 'deviceControls для РП');
  assert.equal(workspaceMatches(flat, { objectId: 'o1', rowId: 'a10' }, { actorId: 'rp', role: 'rp' }), true);
}); // prettier-ignore
