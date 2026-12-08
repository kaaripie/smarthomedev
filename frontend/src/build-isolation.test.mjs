import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, normalizePath } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const src = normalizePath(fileURLToPath(new URL('./', import.meta.url)));
const demoOnly =
  /^(?:demo\/|api\/(?:demo|registry|registry-state|horeca-client)\.mjs$|users_object\/(?:fixtures\/|methods\.mjs$)|shipments_service\/shipment-api\.mjs$|templates\/(?:fixtures\/|application-methods\.mjs$|commands\.mjs$))/;
const markers = [
  'Демонстрационная сессия наладчика',
  'Сбросить демоданные',
  'Учебный сценарий Hn',
  'demo-project:o1',
  'DEMO-SN-201',
  'smarthome-sdds-registry-v1',
  'Наладчик 1',
  'DEMO-SERVICE-HOME',
  'admin@demo.invalid',
];

test('Rollup output isolates HTTP from demo transports, fixture data and role controls', async (t) => {
  const original = process.env.VITE_API_MODE;
  t.after(() => {
    if (original === undefined) delete process.env.VITE_API_MODE;
    else process.env.VITE_API_MODE = original;
  });
  for (const mode of ['http', 'demo']) {
    process.env.VITE_API_MODE = mode;
    const { output } = await build({ root, logLevel: 'error', build: { write: false } });
    const chunks = output.filter((item) => item.type === 'chunk');
    const modules = new Map(
      chunks
        .flatMap((chunk) => Object.entries(chunk.modules))
        .filter(([id]) => id.startsWith(src))
        .map(([id, metadata]) => [id.slice(src.length), metadata]),
    );
    const found = [...modules.keys()].filter((id) => demoOnly.test(id)).sort();
    t.diagnostic(
      `${mode}: ${chunks.map((chunk) => chunk.fileName).join(', ')}; demo modules: ${found.join(', ') || 'none'}`,
    );
    assert.ok(modules.has('main.jsx'));
    if (mode === 'http') {
      assert.ok(modules.has('api/http-application.mjs'));
      assert.deepEqual(found, []);
      for (const [id, metadata] of modules) {
        assert.deepEqual(
          metadata.renderedExports.filter((name) =>
            /(?:Demo|^create.*Methods$|^createHeadStageApi$)/.test(name),
          ),
          [],
          id,
        );
      }
    } else {
      for (const id of [
        'demo/application-api.mjs',
        'demo/horeca-transport.mjs',
        'demo/DemoControls.jsx',
        'demo/DemoTechnicianSession.jsx',
        'api/demo.mjs',
        'api/registry.mjs',
      ]) {
        assert.ok(found.includes(id), id);
      }
    }
    for (const marker of markers) {
      assert.equal(
        chunks.some((chunk) => chunk.code.includes(marker)),
        mode === 'demo',
        marker,
      );
    }
  }
});
