import test from 'node:test';
import assert from 'node:assert/strict';
import { positionChannels, logicalDefaultName, channelLabel } from './device-models.mjs';

const legacy = { code: 'S1', type: 'S', model: 'SBDV-00200-white' };

test('legacy position {code,type,model}: each key gets a catalog default name, never "undefined"', () => {
  const channels = positionChannels(legacy);
  assert.deepEqual(
    channels.map((ch) => ch.name),
    ['Свет — левая клавиша', 'Свет — правая клавиша'],
  );
  assert.equal(new Set(channels.map((ch) => ch.name)).size, 2);
  for (const ch of channels) {
    assert.doesNotMatch(ch.name, /undefined|null/);
    assert.equal(ch.name, logicalDefaultName(legacy, ch.index));
  }
  assert.deepEqual(
    channels.map((ch) => channelLabel(legacy, ch.index)),
    ['Левая клавиша', 'Правая клавиша'],
  );
});

test('blank or non-string base name is treated as missing', () => {
  for (const name of ['', '   ', null, 42, {}]) {
    const names = positionChannels({ ...legacy, name }).map((ch) => ch.name);
    assert.deepEqual(names, ['Свет — левая клавиша', 'Свет — правая клавиша'], String(name));
  }
});

test('named position keeps v8.12 ensureChannels names; stored channel names win', () => {
  assert.deepEqual(
    positionChannels({ ...legacy, name: 'Основной свет' }).map((ch) => ch.name),
    ['Основной свет', 'Основной свет · правая клавиша'],
  );
  assert.deepEqual(
    positionChannels({
      ...legacy,
      channels: [
        { index: 1, name: '' },
        { index: 2, name: 'Свет у окна' },
      ],
    }).map((ch) => ch.name),
    ['Свет — левая клавиша', 'Свет у окна'],
  );
});
