import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, normalizePath } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const src = normalizePath(fileURLToPath(new URL('./', import.meta.url)));
const demoOnly =
  /^(?:demo\/|resident\/(?:demo\/|invitation-methods\.mjs$)|api\/(?:demo(?:-templates)?|registry|registry-state|horeca-client)\.mjs$|users_object\/(?:fixtures\/|methods\.mjs$)|shipments_service\/(?:fixtures\/|(?:shipment-api|service-api|service-seed|service-linked)\.mjs$)|templates\/(?:fixtures\/|application-methods\.mjs$|commands\.mjs$))/;
// Полный MIT notice qrcode-generator (copyright, permission, disclaimer) обязан быть в
// записанном чанке с кодером в обеих сборках (см. resident/qr.mjs).
const qrEncoder = src + 'vendor/qrcode-generator/qrcode.mjs';
const qrLicense = (
  await readFile(new URL('./vendor/qrcode-generator/LICENSE', import.meta.url), 'utf8')
)
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean);
const markers = [
  'Демонстрационный аккаунт',
  'Сбросить демоданные',
  'Эмулировать нахождение устройства',
  'training-unit-',
  'LAB-',
  'demo-project:o1',
  'DEMO-SN-201',
  'smarthome-sdds-registry-v1',
  'Наладчик 1',
  'DEMO-SERVICE-HOME',
  ['admin', 'demo.invalid'].join('@'),
  'Подсветка ниши',
  'Протечка под ванной',
  'Вода у стиральной',
  'встречаем гостей',
  // Учебные данные этапов Hn/«Устройства» (demo/head-binding-demo.mjs, demo/device-pairing-demo.mjs).
  ['tech1', 'demo.invalid'].join('@'),
  'HUB-STAND-',
  'SN-STHUB-',
  'DEMO-EXTRA-',
  'Дополнительный свет',
  'Демоколонка',
  'SRV-101',
  'Авторизоваться в PWA (эмуляция)',
  'Житель (эмуляция)',
];

// Inspect physical import edges as well as modules retained in emitted chunks. A shared
// migration cannot hide a new demo dependency behind tree shaking or a dynamic import.
function checkMigrationImports() {
  return {
    name: 'check-neutral-registry-migration',
    generateBundle() {
      const start = src + 'api/registry-state.mjs';
      assert.ok(this.getModuleInfo(start), 'demo build must exercise registry migration');
      const seen = new Set();
      const visit = (id) => {
        if (!id.startsWith(src) || seen.has(id)) return;
        seen.add(id);
        const path = id.slice(src.length);
        assert.ok(!/^(?:demo\/|api\/demo(?:[-/.]|$))/.test(path), path);
        const info = this.getModuleInfo(id);
        for (const dep of [...info.importedIds, ...info.dynamicallyImportedIds]) visit(dep);
      };
      visit(start);
    },
  };
}

test('Rollup output isolates HTTP from demo transports, fixture data and role controls', async (t) => {
  const original = process.env.VITE_API_MODE;
  const tmp = await mkdtemp(join(tmpdir(), 'cabinet-build-isolation-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  t.after(() => {
    if (original === undefined) delete process.env.VITE_API_MODE;
    else process.env.VITE_API_MODE = original;
  });
  for (const mode of ['http', 'demo']) {
    process.env.VITE_API_MODE = mode;
    const outDir = join(tmp, mode);
    const { output } = await build({
      root,
      logLevel: 'error',
      plugins: mode === 'demo' ? [checkMigrationImports()] : [],
      build: { outDir },
    });
    const chunks = output.filter((item) => item.type === 'chunk');
    const emitted = await Promise.all(
      chunks.map(async (chunk) => {
        const bytes = await readFile(join(outDir, chunk.fileName));
        assert.deepEqual(bytes, Buffer.from(chunk.code), chunk.fileName);
        return { file: chunk.fileName, bytes };
      }),
    );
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
      assert.ok(emitted.every(({ bytes }) => !bytes.includes('Демоаккаунт наладчика')));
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
        'demo/installer-examples.mjs',
        'demo/installer-tools.mjs',
        'api/demo.mjs',
        'api/registry.mjs',
        'resident/demo/public-lk.mjs',
        'resident/demo/resident-demo-client.mjs',
        'resident/demo/PwaReceive.jsx',
        'resident/invitation-methods.mjs',
      ]) {
        assert.ok(found.includes(id), id);
      }
    }
    const withEncoder = emitted.filter((_, index) => qrEncoder in chunks[index].modules);
    assert.equal(withEncoder.length, 1, `${mode}: qrcode-generator ровно в одном чанке`);
    const notice = withEncoder[0].bytes.toString('utf8').replace(/\s*\n\s*\*?\s*/g, ' ');
    for (const line of qrLicense) assert.ok(notice.includes(line), `${mode}: ${line}`);
    for (const marker of markers) {
      const matches = emitted.filter(({ bytes }) => bytes.includes(marker)).map(({ file }) => file);
      if (mode === 'http') assert.deepEqual(matches, [], marker);
      else assert.ok(matches.length > 0, 'demo positive control: ' + marker);
    }
  }
});
