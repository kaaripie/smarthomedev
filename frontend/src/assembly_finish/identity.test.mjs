import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyFinalResults,
  finalReady,
  proofMatchesRow,
  reconcileFinalResults,
  rowIdentity,
} from './final-checks.mjs';
import { kitFixture, passAll } from './test-fixtures.mjs';

const swapped = () => {
  const [a, b] = kitFixture().scenarios;
  return kitFixture({
    scenarios: [
      { ...b, mode: 'Облачный' },
      { ...a, mode: 'Локальный' },
    ],
  });
};

test('доказательство несёт identity строки, а не только индекс ключа', () => {
  const kit = kitFixture();
  const r = passAll(kit);
  assert.equal(r.checks.final_online_0.identity.subject, 'scenario:sc1');
  assert.equal(r.runs.final_online_0.identity.subject, 'scenario:sc1');
  assert.ok(finalReady(kit, reconcileFinalResults(kit, r)));
});

test('смена сценария под тем же ключом снимает эту и все следующие строки', () => {
  const r = passAll(kitFixture());
  const kit = swapped();
  const next = reconcileFinalResults(kit, r);
  assert.ok(next.checks.final_count, 'предыдущие строки сохраняются');
  assert.equal(next.checks.final_online_0, undefined);
  assert.equal(next.runs.final_online_0, undefined);
  assert.equal(next.checks.final_restore, undefined);
  assert.equal(next.routerOff, false);
  assert.equal(finalReady(kit, next), false);
});

test('изменение текста сценария меняет fingerprint', () => {
  const kit = kitFixture();
  const r = passAll(kit);
  const changed = kitFixture({
    scenarios: [{ ...kit.scenarios[0], name: 'Уходим' }, kit.scenarios[1]],
  });
  assert.equal(reconcileFinalResults(changed, r).checks.final_online_0, undefined);
});

test('старые доказательства без identity недействительны — прохождение заново', () => {
  const kit = kitFixture();
  const r = passAll(kit);
  for (const key of Object.keys(r.checks)) delete r.checks[key].identity;
  const next = reconcileFinalResults(kit, r);
  assert.deepEqual(next.checks, {});
  assert.equal(proofMatchesRow(kit, { by: 'x' }, { key: 'final_count' }), false);
});

test('identity из scenarios/final.mjs используется, если строка её отдаёт', () => {
  const kit = kitFixture();
  const row = {
    key: 'final_online_0',
    identity: { templateId: 't1', version: 2, subject: 's', fingerprint: 'f' },
  };
  assert.equal(rowIdentity(kit, row), row.identity);
  const ext = { ...kit, proofMatchesRow: () => false };
  assert.deepEqual(reconcileFinalResults(ext, passAll(kit)).checks, emptyFinalResults().checks);
});
