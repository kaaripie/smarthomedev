import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Статический граф импортов от точки входа приложения (без динамических import()).
// Демо-сид и demo-only состояние подключаются только через динамическую ветвь
// api/application.ts → demo/application-api.ts и не должны попадать в HTTP-граф.
const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATIC =
  /^\s*(?:import|export)\s[^'"]*?from\s*['"](\.[^'"]+)['"]|^\s*import\s*['"](\.[^'"]+)['"]/gm;

function staticGraph(entry) {
  const seen = new Map();
  const walk = (file, from) => {
    if (seen.has(file)) return;
    seen.set(file, from);
    for (const m of fs.readFileSync(file, 'utf8').matchAll(STATIC)) {
      walk(path.resolve(path.dirname(file), m[1] || m[2]), file);
    }
  };
  walk(entry, null);
  return seen;
}

test('HTTP-граф: демо-сид и demo-only состояние не импортируются статически', () => {
  const graph = staticGraph(path.join(src, 'main.jsx'));
  assert.ok(
    graph.has(path.join(src, 'api/assembly-workspace-contract.ts')),
    'HTTP читает контракт карточки',
  );
  assert.ok(
    graph.has(path.join(src, 'HeadStagePanel.jsx')),
    'обход доходит до панели головных устройств',
  );
  for (const rel of [
    'api/demo-templates.ts',
    'api/registry-state.ts',
    'api/demo.ts',
    'demo/initial-state.ts',
    'demo/head-stage-api.ts',
    'demo/device-pairing-demo.ts',
    'demo/head-binding-demo.ts',
    'demo/application-api.ts',
    'api/assembly-workspace.ts',
    'api/head-stage.ts',
  ]) {
    assert.ok(!graph.has(path.join(src, rel)), rel);
  }
});

test('общая миграция реестра не зависит от демо-сида', () => {
  const graph = staticGraph(path.join(src, 'api/registry-state.ts'));
  assert.ok(!graph.has(path.join(src, 'api/demo-templates.ts')));
  assert.ok(!graph.has(path.join(src, 'demo/initial-state.ts')));
});
