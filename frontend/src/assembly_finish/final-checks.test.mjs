import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyFinalResults,
  failFinalCheck,
  finalCheckRows,
  finalChecksView,
  finalReady,
  recordScenarioRun,
  repeatFinalChecks,
  retryFinalCheck,
  scenarioBound,
  scenarioReferences,
  setFinalCheck,
  setFinalCount,
} from './final-checks.ts';
import { ctx, kitFixture, passAll, sent } from './test-fixtures.ts';

test('порядок строк совпадает с прототипом', () => {
  assert.deepEqual(
    finalCheckRows(kitFixture()).map((r) => r.key),
    [
      'final_count',
      'final_online_0',
      'final_router_off',
      'final_power_cycle',
      'final_offline_1',
      'final_restore',
      'final_engineer_x1',
    ],
  );
  const names = finalCheckRows(kitFixture()).map((r) => r.name);
  assert.equal(names[4], 'Ночь · без роутера');
  assert.equal(names[2], 'Отключение интернета у колонки');
  assert.equal(names[3], 'Перезапуск питания стенда');
});

test('без локальных сценариев появляется неподтверждаемая строка — этап не завершается', () => {
  const kit = kitFixture({ scenarios: [kitFixture().scenarios[0]], engineerChecks: [] });
  const rows = finalCheckRows(kit);
  assert.ok(rows.some((r) => r.key === 'final_local_plan' && r.kind === 'missing'));
  let r = setFinalCount(kit, emptyFinalResults(), '3', ctx).results;
  r = setFinalCheck(kit, r, 'final_count', true, ctx).results;
  r = recordScenarioRun(kit, r, 'final_online_0', ctx, sent).results;
  r = setFinalCheck(kit, r, 'final_online_0', true, ctx).results;
  r = setFinalCheck(kit, r, 'final_router_off', true, ctx).results;
  r = setFinalCheck(kit, r, 'final_power_cycle', true, ctx).results;
  assert.throws(() => setFinalCheck(kit, r, 'final_local_plan', true, ctx), {
    reason: 'CHECK_NOT_PREPARED',
    message: 'Проверка не подготовлена',
  });
  assert.equal(finalReady(kit, r), false);
});

test('количество должно совпасть с составом', () => {
  const kit = kitFixture();
  const r = setFinalCount(kit, emptyFinalResults(), '2', ctx).results;
  assert.throws(() => setFinalCheck(kit, r, 'final_count', true, ctx), {
    reason: 'COUNT_MISMATCH',
    message: 'Количество должно совпасть с составом шаблона',
  });
  const extra = kitFixture({ extras: 1 });
  const r2 = setFinalCount(extra, emptyFinalResults(), '3', ctx).results;
  assert.throws(() => setFinalCheck(extra, r2, 'final_count', true, ctx), {
    reason: 'COUNT_MISMATCH',
  });
  const dup = kitFixture({ bound: { H1: 'D', S1: 'D', Ws1: 'W' } });
  assert.throws(
    () =>
      setFinalCheck(
        dup,
        setFinalCount(dup, emptyFinalResults(), '3', ctx).results,
        'final_count',
        true,
        ctx,
      ),
    { reason: 'COUNT_MISMATCH' },
  );
});

test('строки строго последовательны', () => {
  const kit = kitFixture();
  assert.throws(() => recordScenarioRun(kit, emptyFinalResults(), 'final_online_0', ctx, sent), {
    reason: 'PREVIOUS_ROWS_OPEN',
  });
  assert.throws(() => setFinalCheck(kit, emptyFinalResults(), 'final_restore', true, ctx), {
    reason: 'PREVIOUS_ROWS_OPEN',
  });
});

test('запуск не даёт «успеха»: без отметки человека сценарий не подтверждён', () => {
  const kit = kitFixture();
  let r = setFinalCount(kit, emptyFinalResults(), '3', ctx).results;
  r = setFinalCheck(kit, r, 'final_count', true, ctx).results;
  assert.throws(() => setFinalCheck(kit, r, 'final_online_0', true, ctx), {
    reason: 'SCENARIO_NOT_RUN',
    message: 'Сначала запустите сценарий и наблюдайте результат',
  });
  assert.throws(() => recordScenarioRun(kit, r, 'final_online_0', ctx, { accepted: false }), {
    reason: 'DISPATCH_NOT_CONFIRMED',
  });
  assert.throws(() => recordScenarioRun(kit, r, 'final_online_0', ctx, undefined), {
    reason: 'DISPATCH_NOT_CONFIRMED',
  });
  const run = recordScenarioRun(kit, r, 'final_online_0', ctx, sent);
  assert.equal(run.record.text, 'Отправлен запуск сценария');
  assert.equal(run.results.checks.final_online_0, undefined);
  assert.equal(finalChecksView(kit, run.results, true).confirmed, 1);
});

test('сценарий с неназначенным устройством нельзя запустить', () => {
  const kit = kitFixture({ bound: { H1: 'DEV-H1', Ws1: 'DEV-W1' } });
  const r = { ...emptyFinalResults(), checks: { final_count: { by: 'x' } } };
  assert.throws(() => recordScenarioRun(kit, r, 'final_online_0', ctx, sent), {
    reason: 'SCENARIO_NOT_BOUND',
  });
});

test('онлайн-запуск запрещён при отключённом интернете', () => {
  const kit = kitFixture();
  const r = { ...emptyFinalResults(), checks: { final_count: { by: 'x' } }, routerOff: true };
  assert.throws(() => recordScenarioRun(kit, r, 'final_online_0', ctx, sent), {
    reason: 'ROUTER_OFF',
  });
});

test('локальная проверка только после отключения роутера; restore снимает офлайн', () => {
  const kit = kitFixture();
  let r = passAll(kit);
  assert.equal(finalReady(kit, r), true);
  assert.equal(r.routerOff, false);
  assert.equal(
    r.checks.final_offline_1.proof.method,
    'Ручное подтверждение голосового запуска без интернета',
  );
  assert.deepEqual(r.checks.final_count.proof.count, {
    physicalPlanned: 3,
    physicalObserved: 3,
    logicalExpected: 4,
  });
});

test('снятие строки снимает её и все последующие', () => {
  const kit = kitFixture();
  const r = setFinalCheck(kit, passAll(kit), 'final_online_0', false, ctx);
  assert.equal(r.record.text, 'Подтверждение итоговой проверки снято');
  assert.deepEqual(Object.keys(r.results.checks), ['final_count']);
  assert.equal(r.results.runs.final_online_0, undefined);
  assert.equal(r.results.routerOff, false);
  assert.equal(finalReady(kit, r.results), false);
});

test('несоответствие блокирует готовность до «Причина устранена — повторить»', () => {
  const kit = kitFixture();
  let r = passAll(kit);
  assert.throws(() => failFinalCheck(kit, r, 'final_restore', '  ', ctx), {
    reason: 'DETAIL_REQUIRED',
    message: 'Опишите фактический результат',
  });
  r = failFinalCheck(kit, r, 'final_restore', 'Устройства не вернулись в сеть', ctx).results;
  assert.equal(finalReady(kit, r), false);
  assert.equal(r.checks.final_restore, undefined);
  assert.throws(() => setFinalCheck(kit, r, 'final_restore', true, ctx), { reason: 'ROW_FAILED' });
  const retried = retryFinalCheck(kit, r, 'final_restore', ctx);
  assert.equal(retried.record.text, 'Начата повторная итоговая проверка');
  r = setFinalCheck(kit, retried.results, 'final_restore', true, ctx).results;
  r = setFinalCheck(kit, r, 'final_engineer_x1', true, ctx).results;
  assert.equal(finalReady(kit, r), true);
});

test('неактивный этап ничего не меняет', () => {
  const kit = kitFixture();
  const off = { ...ctx, active: false };
  assert.throws(() => setFinalCount(kit, emptyFinalResults(), '3', off), {
    reason: 'STEP_NOT_ACTIVE',
  });
  assert.throws(() => setFinalCheck(kit, emptyFinalResults(), 'final_count', true, off), {
    reason: 'STEP_NOT_ACTIVE',
  });
});

test('повтор итоговых проверок: только после этапа и до пломбы', () => {
  assert.throws(() => repeatFinalChecks(ctx, { testsDone: true, sealed: true, canWork: true }), {
    reason: 'REPEAT_NOT_ALLOWED',
  });
  assert.throws(() => repeatFinalChecks(ctx, { testsDone: false, sealed: false, canWork: true }), {
    reason: 'REPEAT_NOT_ALLOWED',
  });
  const out = repeatFinalChecks(ctx, { testsDone: true, sealed: false, canWork: true });
  assert.deepEqual(out.results, emptyFinalResults());
  assert.equal(out.invalidatePacking, true);
});

test('входные данные не мутируются', () => {
  const kit = kitFixture();
  const r = emptyFinalResults();
  setFinalCount(kit, r, '3', ctx);
  assert.equal(r.finalCount, '');
});

test('резервный scenarioBound раскрывает группу и колонку-цель, как модель сценариев', () => {
  const scenario = {
    id: 'g1',
    name: 'Свет гостиной',
    conditions: [{ kind: 'phrase', text: 'свет' }],
    actions: [
      { kind: 'group', group: 'grp1', command: 'on' },
      { kind: 'speaker', target: 'H2', text: 'Готово' },
    ],
  };
  const groups = [{ id: 'grp1', members: ['S1~1', 'S2~2'] }];
  assert.deepEqual(scenarioReferences(scenario, groups), ['S1', 'S2', 'H2']);
  const bound = { H1: 'DEV-H1', H2: 'DEV-H2', S1: 'DEV-S1', S2: 'DEV-S2' };
  assert.equal(scenarioBound(kitFixture({ groups, bound }), scenario), true);
  // Участник группы не привязан → сценарий не готов к запуску.
  assert.equal(scenarioBound(kitFixture({ groups, bound: { ...bound, S2: '' } }), scenario), false);
  // Группы нет в снимке → не готов.
  assert.equal(scenarioBound(kitFixture({ groups: [], bound }), scenario), false);
});

test('перезапуск питания стенда: обязательный пункт сразу перед локальными, как «Отключение интернета»', () => {
  const kit = kitFixture();
  const rows = finalCheckRows(kit);
  const power = rows.findIndex((row) => row.key === 'final_power_cycle');
  assert.equal(rows[power - 1].key, 'final_router_off');
  assert.equal(rows[power + 1].kind, 'local-scenario');
  for (const row of [rows[power - 1], rows[power]]) assert.equal(row.kind, 'offline-context');
  assert.equal(rows[power].confirm, 'Питание перезапущено, устройства включились');
  assert.equal(rows[power].section, undefined, 'заголовок раздела один – у пункта про интернет');
  let r = setFinalCount(kit, emptyFinalResults(), '3', ctx).results;
  r = setFinalCheck(kit, r, 'final_count', true, ctx).results;
  r = recordScenarioRun(kit, r, 'final_online_0', ctx, sent).results;
  r = setFinalCheck(kit, r, 'final_online_0', true, ctx).results;
  r = setFinalCheck(kit, r, 'final_router_off', true, ctx).results;
  // До отметки локальная проверка недоступна.
  assert.throws(() => setFinalCheck(kit, r, 'final_offline_1', true, ctx), {
    reason: 'PREVIOUS_ROWS_OPEN',
  });
  const view = finalChecksView(kit, r, true).rows;
  assert.equal(view.find((row) => row.key === 'final_power_cycle').allowed, true);
  assert.equal(view.find((row) => row.key === 'final_offline_1').requirementMet, false);
  r = setFinalCheck(kit, r, 'final_power_cycle', true, ctx).results;
  assert.equal(
    finalChecksView(kit, r, true).rows.find((row) => row.key === 'final_offline_1').allowed,
    true,
  );
  r = setFinalCheck(kit, r, 'final_offline_1', true, ctx).results;
  // Снятие отметки интернета снимает и перезапуск питания, и последующие проверки.
  r = setFinalCheck(kit, r, 'final_router_off', false, ctx).results;
  assert.equal(r.checks.final_power_cycle, undefined);
  assert.equal(r.checks.final_offline_1, undefined);
  assert.equal(finalReady(kit, passAll(kit)), true);
});
