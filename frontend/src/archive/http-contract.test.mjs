import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHttpApplicationApi } from '../api/http-application.mjs';

// Independently authored wire specimen. Not constructed with archiveProjection,
// captureReadyRecord, kitDocumentModel, createDemoApplicationApi or browser storage.
const input = { objectId: 'wire-object', rowId: 'wire-row' };
const when = '2026-03-03T10:00:00Z';
const table = (headers, rows) => ({
  heading: 'Состав',
  headers,
  widths: headers.map(() => 100),
  rows,
});
function specimen(role) {
  const external = role === 'manager';
  return {
    ...input,
    actorId: 'wire-' + role,
    role,
    number: 'Т-23',
    received: true,
    receivedAt: when,
    responsible: external ? 'Менеджер при передаче' : null,
    events: [{ at: when, text: 'Комплект принят жителем' }],
    ready: {
      at: when,
      template: 'Базовый',
      version: '2',
      worker: 'Исходный сборщик',
      positions: [
        {
          code: 'R1',
          name: 'Реле',
          room: 'Зал',
          head: false,
          parent: 'H1',
          channels: [{ index: '1', name: 'Свет', room: 'Зал' }],
        },
      ],
      productionHistory: external ? [] : [{ at: when, text: 'Упаковка проверена' }],
      seal: {
        title: 'Пломба',
        lines: ['Объект', 'Адрес', 'Т-23', '1', 'Сборщик'],
        fileName: 'KIT-Т-23-seal.pdf',
        alt: 'Пломба',
      },
      document: {
        title: 'Документация',
        subtitle: 'Т-23',
        meta: ['Объект', 'Адрес', 'Этаж', 'Комплект', 'Сборщик'],
        fileName: 'KIT-Т-23-document.pdf',
        composition: {
          ...table(['Тип', 'Модель', 'Количество'], [['Реле', 'A', '1']]),
          total: 'Итого: 1',
          note: '',
        },
        layout: {
          heading: 'Размещение',
          revision: 'v2',
          demoNote: '',
          image: null,
          pins: [{ code: 'R1', x: 10, y: 15 }],
          pinSize: 'M',
          missing: [],
          notesHeading: 'Заметки',
          notes: [{ heading: 'R1', lines: ['У входа'] }],
        },
        codes: table(
          ['Код', 'Тип', 'Комната', 'Голова', 'S/N'],
          [['R1', 'Реле', 'Зал', 'H1', '—']],
        ),
        procedure: { heading: 'Сверка', lines: ['Сверить состав'] },
      },
    },
  };
}
test('real HTTP archive: role scope and closed nested DTO; versioned evidence is read, never rebuilt', async (t) => {
  let alter = (v) => v;
  const seen = [];
  const server = createServer(async (req, res) => {
    const role = req.headers.cookie?.match(/^test-account=(admin|manager)$/)?.[1];
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    seen.push(req.url);
    if (!role) return send(401, {});
    if (req.url === '/session')
      return send(200, {
        role,
        actorId: 'wire-' + role,
        displayName: 'Сотрудник',
        csrfToken: 'stand',
      });
    if (req.url !== '/archive/apartment' || req.method !== 'POST') return send(404, {});
    if (req.headers['x-csrf-token'] !== 'stand') return send(403, {});
    let bytes = '';
    for await (const chunk of req) bytes += chunk;
    const request = JSON.parse(bytes);
    if (request.rowId !== input.rowId || request.objectId !== input.objectId) return send(404, {});
    if (Object.keys(request).sort().join() !== 'objectId,rowId') return send(422, {});
    return send(200, alter(specimen(role)));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  const client = (cookie) =>
    createHttpApplicationApi({
      baseUrl: 'http://127.0.0.1:' + server.address().port,
      // Node fetch does not supply a browser cookie jar. This fixture represents separate logins.
      fetchImpl: (url, opts) =>
        fetch(url, {
          ...opts,
          headers: { ...opts.headers, ...(cookie ? { Cookie: 'test-account=' + cookie } : {}) },
        }),
    });
  const manager = client('manager'),
    admin = client('admin');
  const accepted = await manager.getApartmentArchive({
    ...input,
    actorId: 'forged',
    role: 'admin',
  });
  assert.deepEqual(accepted, specimen('manager'));
  assert.deepEqual(await admin.getApartmentArchive(input), specimen('admin'));
  await assert.rejects(client().getApartmentArchive(input), { code: 'AUTH_REQUIRED' });
  await assert.rejects(manager.getApartmentArchive({ ...input, objectId: 'foreign' }), {
    code: 'NOT_FOUND',
  });
  for (const path of [
    '',
    'events.0',
    'ready',
    'ready.positions.0',
    'ready.positions.0.channels.0',
    'ready.seal',
    'ready.document',
    'ready.document.composition',
    'ready.document.codes',
    'ready.document.layout',
    'ready.document.layout.pins.0',
    'ready.document.layout.notes.0',
    'ready.document.procedure',
  ]) {
    alter = (v) => {
      const target = path ? path.split('.').reduce((value, k) => value[k], v) : v;
      target.unannounced = 'must-not-arrive';
      return v;
    };
    await assert.rejects(
      manager.getApartmentArchive(input),
      { code: 'CONTRACT' },
      path || 'envelope',
    );
  }
  for (const mutation of [
    (v) => (v.objectId = 'another'),
    (v) => (v.rowId = 'another'),
    (v) => (v.actorId = 'another'),
    (v) => (v.role = 'admin'),
    (v) => v.ready.productionHistory.push({ at: when, text: 'Внутренний журнал' }),
    (v) => v.ready.document.codes.rows[0].push('extra column'),
    (v) => (v.ready.document.layout.image = 'https://invalid.example/plan'),
    (v) => (v.ready.document.layout.pins[0].x = '10'),
    (v) => (v.ready.document.procedure.lines[0] = { text: 'not a string' }),
    (v) => v.ready.seal.lines.push('not a seal field'),
    (v) => (v.ready.document.fileName = 'not-this-apartment.pdf'),
  ]) {
    alter = (v) => {
      mutation(v);
      return v;
    };
    await assert.rejects(manager.getApartmentArchive(input), { code: 'CONTRACT' });
  }
  alter = (v) => ({ ...v, responsible: 'not for integrator' });
  await assert.rejects(admin.getApartmentArchive(input), { code: 'CONTRACT' });
  alter = (v) => ({ ...v, ready: null, receivedAt: null, responsible: null });
  assert.equal((await manager.getApartmentArchive(input)).ready, null);
  assert.ok(seen.every((path) => ['/session', '/archive/apartment'].includes(path)));
});
