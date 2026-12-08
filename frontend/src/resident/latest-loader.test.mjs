import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createLatestLoader } from './latest-loader.mjs';

// Ответы приходят в порядке, заданном тестом (resolve/reject вручную).
function harness() {
  const pending = [];
  const applied = [];
  const failed = [];
  const load = createLatestLoader(
    () =>
      new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
    { apply: (value) => applied.push(value), fail: (error) => failed.push(error.message) },
  );
  return { load, pending, applied, failed };
}

test('latest-loader: задержавшийся старый опрос не откатывает обзор после reload', async () => {
  const { load, pending, applied } = harness();
  const poll = load(); // опрос раз в 30 с, ответ ещё в пути
  const reload = load(); // reload после сервисной команды
  pending[1].resolve({ revision: 8 });
  await reload;
  pending[0].resolve({ revision: 7 }); // старый ответ пришёл позже
  await poll;
  assert.deepEqual(applied, [{ revision: 8 }]);
});

test('latest-loader: ошибка устаревшего запроса не показывается, ошибка последнего — да', async () => {
  const { load, pending, applied, failed } = harness();
  const first = load();
  const second = load();
  pending[0].reject(new Error('старый сбой'));
  await first;
  assert.deepEqual(failed, []);
  pending[1].reject(new Error('новый сбой'));
  await second;
  assert.deepEqual(failed, ['новый сбой']);
  assert.deepEqual(applied, []);
});

test('latest-loader: обычный порядок применяет каждый ответ; stop() гасит ответ в пути', async () => {
  const { load, pending, applied } = harness();
  const a = load();
  pending[0].resolve('A');
  await a;
  const b = load();
  pending[1].resolve('B');
  await b;
  assert.deepEqual(applied, ['A', 'B']);
  const c = load();
  load.stop(); // размонтирование или смена объекта/квартиры
  pending[2].resolve('C');
  await c;
  assert.deepEqual(applied, ['A', 'B']);
});

test('latest-loader: обзор приглашений и карточка квартиры читаются только через него', async () => {
  for (const [file, call] of [
    ['./ResidentRegistry.jsx', 'getInvitationOverview('],
    ['./InvitationDialog.jsx', 'getApartmentInvitation('],
  ]) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.equal(source.split(call).length - 1, 1, `${file}: один вызов ${call}`);
    assert.match(source, new RegExp(`createLatestLoader\\([^]*?${call.replace('(', '\\(')}`), file);
    assert.match(source, /load\.stop/, `${file}: stop при очистке эффекта`);
  }
});
