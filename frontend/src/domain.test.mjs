import './decision-view.test.mjs';
import './version-decision-preview.test.mjs';
import './version-decisions.test.mjs';
import './template-versions.test.mjs';
import './registry-view.test.mjs';
import './api.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { seed, can, stage, reason, applyBatch, inTab } from './domain.ts';
test('roles: templates only engineer, workers include admin', () => {
  assert.equal(can('rp', 'template'), false);
  assert.equal(can('engineer', 'template'), true);
  assert.equal(can('admin', 'worker'), true);
  assert.equal(can('tech', 'worker'), false);
});
test('stage and delivery lifecycle remain separate', () => {
  assert.equal(stage(seed[0]), 'design');
  assert.equal(stage(seed[3]), 'pause');
  assert.equal(stage(seed[6]), 'packed');
  assert.equal(inTab(seed[6], 'archive'), true);
  assert.equal(inTab(seed[6], 'handed'), false);
});
test('batch skips ineligible rows, original state is not mutated', () => {
  const original = JSON.stringify(seed);
  const result = applyBatch(
    seed,
    seed.map((a) => a.id),
    'template',
    't2',
    'engineer',
  );
  assert.equal(result.count, 2);
  assert.equal(result.rows[0].tpl, 't2');
  assert.equal(result.rows[2], seed[2]);
  assert.equal(JSON.stringify(seed), original);
});
test('worker assignment can precede the template; reassignment of an active kit requires pause', () => {
  assert.equal(reason(seed[0], 'worker'), '');
  assert.ok(reason(seed[2], 'worker'));
  assert.equal(reason(seed[3], 'worker'), '');
  assert.ok(reason(seed[4], 'worker'));
});
test('смена шаблона: К3 – «Сборка уже начата», упакованный – через доработку (Р-122)', () => {
  const base = { ...seed[0], tpl: 't1' };
  assert.equal(
    reason({ ...base, started: true }, 'template'),
    'Сборка уже начата: шаблон не меняется',
  );
  assert.equal(
    reason({ ...base, started: true, sealed: true }, 'template'),
    'Работа начата или комплект упакован: нужна доработка',
  );
  assert.equal(
    reason({ ...base, rework: true }, 'template'),
    'Работа начата или комплект упакован: нужна доработка',
  );
});
test('operation revalidates current data and current role', () => {
  const changed = [{ ...seed[1], resident: true }];
  assert.equal(applyBatch(changed, ['a2'], 'worker', 'w2', 'rp').count, 0);
  assert.throws(() => applyBatch(seed, ['a2'], 'template', 't2', 'rp'));
  assert.throws(() => applyBatch(seed, ['a2'], 'worker', 'unknown', 'rp'));
});
