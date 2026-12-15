import test from 'node:test';
import assert from 'node:assert/strict';
import { stages } from './domain.ts';
import { deliveryBadge, kitBadges, kitViews, STATUS_BADGE_SIZE } from './registry-view.ts';

const views = (row) => kitBadges(row).map((b) => [b.text, b.view]);
const stage = (kitKey, extra = {}) => ({ id: kitKey, kitKey, kitLabel: stages[kitKey], ...extra });

test('Бейджи статуса комплекта: зелёные только «Собран» и «У жителя»', () => {
  assert.deepEqual(
    Object.keys(stages).map((key) => views(stage(key))[0]),
    [
      ['Не готов к сборке', 'default'],
      ['Не начат', 'default'],
      ['В работе', 'info'],
      ['Приостановлен', 'warning'],
      ['Приостановлен – долго', 'warning'],
      ['Собран', 'positive'],
    ],
  );
  assert.deepEqual(views(stage('packed', { rework: true })), [
    ['Собран', 'positive'],
    ['Нужна доработка', 'warning'],
  ]);
  assert.deepEqual(views(stage('packed', { rework: true, reworkState: 'active' })), [
    ['Доработка', 'warning'],
  ]);
  assert.deepEqual(views(stage('packed', { rework: true, reworkState: 'paused' })), [
    ['Доработка · пауза', 'warning'],
  ]);
  assert.deepEqual(views(stage('packed', { shipped: true, service: true })), [
    ['Собран', 'positive'],
    ['Сервис', 'warning'],
  ]);
  assert.deepEqual(
    [{ resident: true }, { shipped: true }, {}, { delivery: 'resident' }].map(
      (row) => deliveryBadge(row).view,
    ),
    ['positive', 'info', 'default', 'positive'],
  );
  // Ни одного красного бейджа статуса; размер — основной бейдж таблиц.
  // В теме SDDS Serv accent зелёный: синий — только info. Красных бейджей статуса нет.
  assert.equal(Object.values(kitViews).includes('negative'), false);
  assert.equal(Object.values(kitViews).includes('accent'), false);
  assert.equal(STATUS_BADGE_SIZE, 'm');
});
