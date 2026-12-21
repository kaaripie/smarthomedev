// Self-contained miniature lab. All identities, models, rooms and recipes are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDeviceCatalog,
  createScenarioEditor,
  createScenarioModel,
  engineerCheckForm,
  engineerChecks,
  finalRows,
  localScenarioReady,
  modeBadgeLabel,
  readEndpoint,
  removeEngineerCheck,
  saveEngineerCheck,
  scenarioBound,
  scenarioRunDetail,
  validateEngineerCheck,
  automaticChecksHint,
  fnv1a,
  identityKey,
  proofMatchesRow,
} from './index.ts';

const catalog = createDeviceCatalog({
  deviceTypes: [
    { id: 'console', kind: 'head' },
    { id: 'valve', behavior: 'relay' },
    { id: 'beam', behavior: 'motion' },
  ],
  models: [
    { id: 'horn', typeId: 'console', headKind: 'speaker' },
    { id: 'old', typeId: 'console', status: 'disabled' },
    { id: 'duplex', typeId: 'valve', logicalDevices: [{ label: 'Inlet' }, { label: 'Outlet' }] },
  ],
});
const m = createScenarioModel(catalog),
  ed = createScenarioEditor(m);
const phrase = { kind: 'phrase', text: 'align optics' };
const event = {
  kind: 'device',
  device: 'ray',
  channel: 1,
  property: 'motion',
  operator: 'eq',
  value: 'detected',
};
const command = { kind: 'device', device: 'gate', command: 'off', channel: 2 };
const local = { id: 'drain', name: 'Drain cell', conditions: [event], actions: [command] };
const remote = {
  id: 'signal',
  name: 'Signal cell',
  conditions: [phrase],
  actions: [{ kind: 'sms', text: 'sample ready' }],
};
const lab = () =>
  structuredClone({
    id: 'prism',
    version: 7,
    rooms: [
      { id: 'rear', name: 'Dock' },
      { id: 'front', name: 'Cell' },
    ],
    positions: [
      { code: 'horn-a', type: 'head-horn', model: 'horn', name: 'Tone A', room: 'rear' },
      { code: 'horn-b', type: 'head-horn', model: 'horn', name: 'Tone B', room: 'front' },
      {
        code: 'gate',
        type: 'valve',
        model: 'duplex',
        name: 'Gate',
        parent: 'horn-a',
        room: 'front',
        channels: [
          { index: 2, name: 'Exhaust', room: 'rear' },
          { index: 1, name: 'Feed', room: 'front' },
        ],
      },
      { code: 'ray', type: 'beam', name: 'Ray', parent: 'horn-a', room: 'rear' },
    ],
    scenarios: [local, remote],
  });
const codes = (xs) => xs.map((x) => x.code);

test('catalog, channel addresses and room ordering remain distinct', () => {
  const t = lab();
  assert.equal(catalog.categoryOf(t.positions[0]), 'head');
  assert.equal(catalog.categoryOf({ type: 'head-old' }), '');
  assert.equal(catalog.categoryOf({ type: 'beam' }), 'motion');
  assert.equal(catalog.categoryOf({ type: 'absent' }), '');
  assert.equal(catalog.physicalChannels({ model: 'duplex' }), 2);
  assert.equal(catalog.physicalChannels({ model: 'unknown' }), 1);
  assert.equal(catalog.channelLabel({ model: 'duplex' }, 2), 'Outlet');
  assert.equal(catalog.channelLabel({}, 3), '3-й канал');
  assert.deepEqual(codes(m.scenarioSensors(t)), ['gate', 'ray']);
  assert.deepEqual(codes(m.scenarioActuators(t)), ['gate']);
  assert.deepEqual(codes(m.scenarioSpeakers(t)), ['horn-a', 'horn-b']);
  assert.deepEqual(
    ed.conditionDeviceOptions(t).map((x) => [x.value, x.name, x.room]),
    [
      ['gate~2', 'Exhaust', 'Dock'],
      ['ray', 'Ray', 'Dock'],
      ['gate~1', 'Feed', 'Cell'],
    ],
  );
  assert.deepEqual(readEndpoint('gate~2'), { device: 'gate', channel: 2 });
  assert.deepEqual(readEndpoint('ray'), { device: 'ray', channel: 1 });
  assert.deepEqual(
    ed.speakerTargetOptions(t, 'say').map((x) => x.value),
    ['all', 'horn-a', 'horn-b'],
  );
  assert.deepEqual(
    ed.speakerTargetOptions(t, 'command').map((x) => x.value),
    ['horn-a', 'horn-b'],
  );
  assert.equal(modeBadgeLabel('Облачный'), 'Онлайн');
});

for (let mask = 0; mask < 8; mask++) {
  test('example library on independent component subset ' + mask, () => {
    const t = lab();
    t.positions = t.positions.filter((p) =>
      p.code === 'gate' ? mask & 1 : p.code === 'ray' ? mask & 2 : mask & 4,
    );
    const lib = m.scenarioExampleLibrary(t);
    assert.equal(lib.length, mask & 1 ? 11 : 0);
    if (!(mask & 1)) {
      assert.equal(m.scenarioExample(t, 0), null);
      assert.equal(ed.addLine(ed.openBuffer(t).buffer, t, 'actions', 'device'), null);
      return;
    }
    // On an isolated template, selecting an example must remove unresolved references
    // and dangling delays. An actuator and its two channels suffice for every command.
    for (let i = 0; i < lib.length; i++) {
      const sc = m.scenarioExample(t, i);
      assert.equal(sc.id, '');
      assert.equal(
        sc.actions.some((a) => a.scenarioId),
        false,
      );
      assert.notEqual(sc.actions[0]?.kind, 'delay');
      assert.notEqual(sc.actions.at(-1)?.kind, 'delay');
      for (const a of sc.actions.filter((a) => a.kind === 'device')) {
        assert.equal(a.device, 'gate');
        assert.ok([1, 2].includes(a.channel));
      }
    }
    assert.equal(
      lib.some((s) => s.actions.some((a) => a.kind === 'speaker')),
      !!(mask & 4),
    );
    assert.equal(
      lib.some((s) => s.conditions.some((c) => c.device === 'ray')),
      !!(mask & 2),
    );
    assert.equal(m.scenarioExample(t, 'Облачный').mode, 'Облачный');
    assert.equal(m.scenarioExample(t, 'Локальный').mode, 'Локальный');
    assert.equal(ed.openBuffer(t, { example: 81 }).error, 'Нет примера для состава проекта');
  });
}

for (let day = 1; day <= 7; day++) {
  test('editor: independent edit scripts, weekday ' + day, () => {
    for (const channel of [1, 2])
      for (const mode of ['command', 'say'])
        for (const keep of [false, true]) {
          const t = lab(),
            original = structuredClone(t),
            { buffer: fresh } = ed.openBuffer(t);
          assert.deepEqual(fresh.conditions, [{ kind: 'phrase', text: '' }]);
          let b = ed.patchLine(fresh, 'conditions', 0, { text: 'trial' });
          b = ed.setName(b, '   Optics   ');
          b = ed.addLine(b, t, 'conditions', 'weekly').buffer;
          b = ed.toggleDay(b, 1, day);
          const days = Array.from({ length: 7 }, (_, i) => i + 1).filter((d) =>
            d === day ? d > 5 : d <= 5,
          );
          assert.deepEqual(b.conditions[1].days, days);
          b = ed.addLine(b, t, 'actions', 'device').buffer;
          b = ed.actionDevice(b, 0, 'gate~' + channel);
          b = ed.addLine(b, t, 'actions', 'speaker').buffer;
          b = ed.speakerMode(b, t, 1, mode);
          b = ed.patchLine(b, 'actions', 1, { text: 'read dial' });
          b = ed.moveLine(b, 'actions', 1, -1).buffer;
          if (!keep) b = ed.deleteLine(b, 'actions', 0);
          const result = ed.commitScenario(t, b, -1, (prefix) => prefix + '-trial');
          assert.equal(result.errors, undefined);
          const sound = {
            kind: 'speaker',
            mode,
            target: mode === 'command' ? 'horn-a' : 'all',
            text: 'read dial',
          };
          const output = { kind: 'device', device: 'gate', command: 'on', channel };
          assert.deepEqual(result.scenario.actions, keep ? [sound, output] : [output]);
          assert.deepEqual(result.scenario.conditions, [
            { kind: 'phrase', text: 'trial' },
            { kind: 'weekly', time: '09:00', timeZone: 'project', days },
          ]);
          assert.deepEqual(
            [result.scenario.id, result.scenario.name, result.scenario.mode],
            ['sc-trial', 'Optics', 'Локальный'],
          );
          assert.deepEqual(
            result.scenarios.map((s) => s.id),
            ['drain', 'signal', 'sc-trial'],
          );
          assert.deepEqual(t, original);
          assert.equal(fresh.name, '');
        }
  });
}

test('editor: moving an event preserves slot joins; grouping and persisted meaning follow the new order', () => {
  const t = lab(),
    s = {
      ...local,
      conditions: [
        phrase,
        event,
        { ...event, value: 'clear' },
        {
          kind: 'device',
          device: 'gate',
          property: 'state',
          operator: 'eq',
          value: 'on',
          channel: 2,
        },
      ],
      deviceLinks: ['AND', 'OR'],
    };
  t.scenarios = [s];
  const b = ed.openBuffer(t, { index: 0 }).buffer;
  const groups = (sc) => m.scenarioGroups(sc).map((g) => g.map(({ c }) => c.value));
  assert.deepEqual(groups(b), [['detected', 'clear'], ['on']]);
  assert.deepEqual(ed.rowTools(b, 'conditions', 0), { movable: false, up: false, down: false });
  const moved = ed.moveLine(b, 'conditions', 3, -1).buffer;
  assert.deepEqual(groups(moved), [['detected', 'on'], ['clear']]);
  assert.deepEqual(moved.deviceLinks, ['AND', 'OR']);
  assert.deepEqual(
    moved.conditions.map((c) => c.device),
    [undefined, 'ray', 'gate', 'ray'],
  );
  const commit = ed.commitScenario(t, moved, 0, () => assert.fail('Do not allocate ID for edit'));
  assert.deepEqual(groups(commit.scenario), [['detected', 'on'], ['clear']]);
  const recipe = m.scenarioRecipeView(t, commit.scenario);
  assert.deepEqual(
    recipe.groups.map((g) => g.map((x) => [x.device.name, x.event])),
    [
      [
        ['Ray', 'есть движение'],
        ['Exhaust', 'включено'],
      ],
      [['Ray', 'движения нет']],
    ],
  );
  assert.deepEqual(recipe.actions, [
    { kind: 'device', target: { name: 'Exhaust', room: 'Dock' }, detail: 'Выключить' },
  ]);
  assert.deepEqual(groups(ed.moveLine(moved, 'conditions', 2, 1).buffer), [
    ['detected', 'clear'],
    ['on'],
  ]);
  const invalid = ed.commitScenario(t, ed.setName(moved, '   '), 0, () =>
    assert.fail('rejected edit allocated ID'),
  );
  assert.ok(invalid.errors.length);
  assert.equal(invalid.scenarios, undefined);
  assert.equal(
    proofMatchesRow(finalRows(m, t)[3], finalRows(m, { ...t, scenarios: commit.scenarios })[3]),
    false,
  );
  assert.deepEqual(ed.deleteLine(moved, 'conditions', 2).deviceLinks, ['OR']);
  assert.deepEqual(ed.setJoin(moved, 0, 'OR').deviceLinks, ['OR', 'OR']);
});

test('editor: source references guard removal, missing devices and targets remain visible', () => {
  const t = lab(),
    caller = { ...remote, id: 'call', actions: [{ kind: 'run_scenario', scenarioId: 'drain' }] };
  t.scenarios.push(caller);
  assert.equal(ed.removalPrompt(t, 0).kind, 'blocked');
  assert.equal(ed.removeScenario(t, 0).scenarios, undefined);
  assert.deepEqual(
    ed.removeScenario(t, 2).scenarios.map((x) => x.id),
    ['drain', 'signal'],
  );
  assert.equal(ed.removalPrompt(t, 1).kind, 'confirm');
  assert.match(ed.positionRemovalBlock(t, 'gate'), /Drain cell/);
  assert.deepEqual(
    ed.targetScenarioOptions(t, caller, 'run_scenario').map((x) => x[0]),
    ['', 'drain', 'signal'],
  );
  assert.deepEqual(
    ed.targetScenarioOptions(t, caller, 'scenario_status').map((x) => x[0]),
    ['', 'drain', 'signal', 'call'],
  );
  const recipe = m.scenarioRecipeView(t, {
    ...caller,
    conditions: [{ ...event, device: 'no-ray' }],
    actions: [{ kind: 'run_scenario', scenarioId: 'absent' }],
  });
  assert.equal(recipe.groups[0][0].device.name, 'Нет позиции');
  assert.equal(recipe.actions[0].target.name, 'Сценарий не найден');
  assert.match(recipe.issuesText, /Уточните сценарий/);
  const changed = ed.conditionDevice(ed.openBuffer(t, { index: 0 }).buffer, t, 0, 'gate~2');
  assert.deepEqual(changed.conditions[0], {
    kind: 'device',
    device: 'gate',
    property: 'state',
    operator: 'eq',
    value: 'on',
    channel: 2,
  });
});

test('engineer checks: migration, update by identity, modes, validation and deletion', () => {
  const old = { offlineChecks: ['', 'Probe'], extra: ['Relay'] };
  assert.deepEqual(
    engineerChecks(old).map((c) => [c.id, c.mode, c.text]),
    [
      ['legacy-local-0', 'offline', 'Probe'],
      ['legacy-project-0', 'online', 'Relay'],
    ],
  );
  assert.deepEqual(engineerCheckForm(old).values, { title: '', text: '', mode: 'offline' });
  const input = { title: '  Trim  ', text: '  Calibrate  ', mode: 'additional' };
  const { patch } = saveEngineerCheck(old, 0, input, () => assert.fail('edit allocated an ID'));
  assert.deepEqual(patch.engineerChecks[0], {
    id: 'legacy-local-0',
    key: 'final_local_0',
    title: 'Trim',
    text: 'Calibrate',
    mode: 'additional',
  });
  assert.deepEqual([patch.offlineChecks, patch.extra], [[], []]);
  assert.equal(
    saveEngineerCheck(patch, -1, input, (p) => p + '-A').patch.engineerChecks.at(-1).id,
    'ec-A',
  );
  assert.deepEqual(
    removeEngineerCheck(patch, 1).patch.engineerChecks.map((c) => c.id),
    ['legacy-local-0'],
  );
  assert.equal(validateEngineerCheck({ ...input, title: ' ' }), 'Заполните заголовок и инструкцию');
  assert.equal(validateEngineerCheck({ ...input, mode: 'none' }), 'Выберите тип проверки');
  assert.deepEqual(
    automaticChecksHint(m, lab()).scenarios.map((s) => s.line),
    ['Drain cell — без интернета', 'Signal cell — с интернетом'],
  );
});

test('UC09: exact online/offline/manual order; local fallback is not a passed check', () => {
  const t = lab();
  t.engineerChecks = ['additional', 'offline', 'online'].map((mode) => ({
    id: mode,
    title: mode,
    text: 'read ' + mode,
    mode,
  }));
  const rows = finalRows(m, t, { legacyIssues: { violet: { detail: 'Trace' } } });
  assert.deepEqual(
    rows.map((r) => r.key),
    [
      'final_count',
      'violet',
      'final_online_1',
      'final_engineer_online',
      'final_router_off',
      'final_power_cycle',
      'final_offline_0',
      'final_engineer_offline',
      'final_restore',
      'final_engineer_additional',
    ],
  );
  assert.equal(rows[1].description, 'Trace');
  assert.equal(rows[2].offline, false);
  assert.equal(rows[6].offline, true);
  assert.deepEqual(
    finalRows(m, { ...t, scenarios: [], engineerChecks: [] }).map((r) => [r.key, r.kind]),
    [
      ['final_count', 'count'],
      ['final_router_off', 'offline-context'],
      ['final_power_cycle', 'offline-context'],
      ['final_local_plan', 'missing'],
      ['final_restore', 'restore'],
    ],
  );
  assert.equal(scenarioRunDetail(m, t, local), 'Drain cell · Выключить');
});

test('UC09: physical bindings, channel addresses, broadcasts and specified speaker', () => {
  const t = lab(),
    say = { ...local, actions: [{ kind: 'speaker', mode: 'say', text: 'beam', target: 'all' }] };
  for (let mask = 0; mask < 16; mask++) {
    const bound = {};
    ['ray', 'gate', 'horn-a', 'horn-b'].forEach((code, i) => {
      if (mask & (1 << i)) bound[code] = 'serial-' + i;
    });
    const ready = (mask & 3) === 3;
    assert.equal(scenarioBound(m, t, bound, local), ready);
    assert.equal(localScenarioReady(m, t, bound, local), ready);
    assert.equal(scenarioBound(m, t, bound, say), !!(mask & 1) && !!(mask & 12));
    assert.equal(
      scenarioBound(m, t, bound, { ...say, actions: [{ ...say.actions[0], target: 'horn-b' }] }),
      !!(mask & 1) && !!(mask & 8),
    );
  }
  assert.equal(scenarioBound(m, t, { ray: 'r', 'gate~2': 'logical-not-physical' }, local), false);
  assert.equal(
    scenarioBound(
      m,
      t,
      { ray: 'r', gate: 'g' },
      { ...local, actions: [{ ...command, channel: 3 }] },
    ),
    false,
  );
});

test('UC09: display indices are not proof IDs; all identity fields matter', () => {
  const t = lab(),
    other = { ...local, id: 'vent', name: 'Vent cell' };
  t.scenarios.push(other);
  const row = (t, id) => finalRows(m, t).find((r) => r.scenario?.id === id);
  const baseline = row(t, 'drain'),
    proof = { identity: structuredClone(baseline.identity) };
  assert.match(identityKey(baseline), /^v8:prism@7:scenario:drain:[0-9a-f]{8}$/);
  assert.equal(fnv1a('hello'), '4f9f2cab');
  assert.equal(proofMatchesRow(proof, row(lab(), 'drain')), true);
  const swapped = { ...t, scenarios: [other, remote, local] };
  assert.equal(row(swapped, 'vent').key, baseline.key);
  assert.equal(proofMatchesRow(proof, row(swapped, 'vent')), false);
  assert.equal(proofMatchesRow(proof, row(swapped, 'drain')), true);
  for (const changed of [
    { name: 'new' },
    { conditions: [{ ...event, value: 'clear' }] },
    { actions: [{ ...command, channel: 1 }] },
  ]) {
    const next = { ...t, scenarios: [{ ...local, ...changed }, remote, other] };
    assert.equal(proofMatchesRow(proof, row(next, 'drain')), false);
    assert.equal(proofMatchesRow(row(t, 'signal'), row(next, 'signal')), true);
  }
  assert.equal(proofMatchesRow(proof, row({ ...t, id: 'other' }, 'drain')), false);
  assert.equal(proofMatchesRow(proof, row({ ...t, version: 8 }, 'drain')), false);
  assert.equal(proofMatchesRow({}, baseline), false);
  const check = { id: 'manual', mode: 'offline', title: 'Dial', text: 'Hold' };
  const checkRow = (c) => finalRows(m, { ...t, engineerChecks: [c] }).find((r) => r.engineer);
  assert.equal(proofMatchesRow(checkRow(check), checkRow({ ...check, text: 'Release' })), false);
});

test('recipe descriptions retain action order, channel labels, schedule and sensor meaning', () => {
  assert.deepEqual(
    m.scenarioScheduleParts({ kind: 'datetime', date: '2036-04-16', time: '14:23' }),
    ['Дата и время:', '16.04.2036 · 14:23'],
  );
  assert.deepEqual(m.scenarioScheduleParts({ kind: 'weekly', days: [2, 7], time: '03:29' }), [
    'Время и день:',
    'Вт, Вс · 03:29',
  ]);
  for (const [property, on, off, active, inactive] of [
    ['state', 'on', 'off', 'включено', 'выключено'],
    ['motion', 'detected', 'clear', 'есть движение', 'движения нет'],
    ['leak', 'detected', 'clear', 'есть протечка', 'протечки нет'],
    ['door', 'detected', 'clear', 'открыто', 'закрыто'],
  ]) {
    assert.equal(m.scenarioEventText({ property, value: on }), active);
    assert.equal(m.scenarioEventText({ property, value: off }), inactive);
  }
  assert.equal(
    m.scenarioEventText({ property: 'temperature', operator: 'lt', value: '-4.5' }),
    'температура ниже -4.5 °C',
  );
  const chain = {
    ...local,
    actions: [command, { kind: 'delay', seconds: 13 }, { kind: 'push', text: 'done' }],
  };
  assert.equal(
    scenarioRunDetail(m, lab(), chain),
    'Drain cell · Выключить → Подождать 13 с → Push: done',
  );
});
