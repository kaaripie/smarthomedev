import assert from 'node:assert/strict';
import test from 'node:test';
import { createTemplateMethods } from './application-methods.mjs';
import { apartmentLayoutNotices } from './layout-notices.mjs';
import { templatesState } from './fixtures/templates-state.mjs';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const note = {
  rev: 1,
  at: '2026-02-01T10:00:00.000Z',
  by: 'Инженер',
  summary: ['Схема заменена'],
  reason: 'Уточнение',
  seen: false,
};
const pending = { rev: 2, at: '2026-02-01T10:00:00.000Z', summary: ['Метки перемещены'] };

function setup() {
  const state = templatesState();
  const t = state.templates.find((item) => item.obj === 'o1' && item.published);
  const base = { obj: 'o1', tpl: t.id, version: t.version, snapshot: structuredClone(t) };
  state.rows.push(
    { id: 'n-open', number: '901', ...base, layoutNote: structuredClone(note) },
    {
      id: 'n-sealed',
      number: '902',
      ...base,
      sealed: true,
      layoutNote: structuredClone(note),
      layoutPending: structuredClone(pending),
    },
    {
      id: 'n-shipped',
      number: '903',
      ...base,
      shipped: true,
      layoutPending: structuredClone(pending),
    },
    { id: 'n-seen', number: '904', ...base, layoutNote: { ...structuredClone(note), seen: true } },
  );
  const box = { state };
  const api = createTemplateMethods({
    read: () => structuredClone(box.state),
    save: (next) => (box.state = next),
    ApiError,
  });
  const person = (id) => state.people.find((item) => item.id === id);
  return { box, api, t, person };
}

test('DTO пометок: стороне интегратора по proto layoutNoticeHTML, застройщику – пусто', () => {
  const { box, person } = setup();
  const row = (id) => box.state.rows.find((item) => item.id === id);
  const eng = person('u-eng');
  const [updated] = apartmentLayoutNotices(row('n-open'), box.state.templates, eng);
  assert.equal(updated.kind, 'updated');
  assert.equal(updated.title, `Размещение обновлено до v${row('n-open').version}.1`);
  assert.equal(updated.action, 'Понятно');
  assert.equal(updated.rowId, 'n-open');
  assert.match(updated.text, /^Основание: Уточнение\. Если документ квартиры уже был сформирован/);
  const sealed = apartmentLayoutNotices(row('n-sealed'), box.state.templates, eng);
  assert.deepEqual(
    sealed.map((n) => n.kind),
    ['pending'],
  );
  assert.match(
    sealed[0].text,
    /Комплект автоматически не меняется: документ запечатан в коробке\. Изменения: Метки перемещены\.$/,
  );
  assert.match(
    apartmentLayoutNotices(row('n-shipped'), box.state.templates, eng)[0].text,
    /он уже отгружен/,
  );
  assert.deepEqual(apartmentLayoutNotices(row('n-seen'), box.state.templates, eng), []);
  for (const id of ['u-dev', 'u-man'])
    assert.deepEqual(
      apartmentLayoutNotices(row('n-shipped'), box.state.templates, person(id)),
      [],
      id,
    );
  assert.equal(
    apartmentLayoutNotices(row('n-open'), box.state.templates, person('u-tech')).length,
    1,
  );
});

test('«Понятно»: только layoutNote.seen; отказ – без побочных записей', async () => {
  const { box, api } = setup();
  const at = (role, actorId, extra = {}) => ({
    role,
    actorId,
    objectId: 'o1',
    rowId: 'n-open',
    expectedRevision: box.state.revision,
    ...extra,
  });
  const before = structuredClone(box.state);
  const rejects = async (input, code) => {
    await assert.rejects(api.dismissLayoutNote(input), (error) => error.code === code);
    assert.deepEqual(box.state, before);
  };
  await rejects(at('dev', 'u-dev'), 'FORBIDDEN');
  await rejects(at('manager', 'u-man'), 'FORBIDDEN');
  await rejects(at('tech', 'u-tech', { objectId: 'o2' }), 'FORBIDDEN');
  await rejects(at('engineer', 'u-eng', { rowId: 'n-sealed' }), 'CONFLICT');
  await rejects(at('engineer', 'u-eng', { rowId: 'n-seen' }), 'CONFLICT');
  await rejects(at('engineer', 'u-eng', { objectId: 'o2' }), 'NOT_FOUND');
  await rejects(at('engineer', 'u-eng', { expectedRevision: before.revision - 1 }), 'CONFLICT');
  await rejects(at('engineer', 'u-nobody'), 'UNAUTHENTICATED');

  const done = await api.dismissLayoutNote(at('tech', 'u-tech'));
  assert.deepEqual(done, { rowId: 'n-open', revision: before.revision + 1 });
  const expected = structuredClone(before.rows);
  expected.find((item) => item.id === 'n-open').layoutNote.seen = true;
  assert.equal(box.state.revision, before.revision + 1);
  assert.deepEqual(box.state.rows, expected);
  assert.deepEqual(box.state.templates, before.templates);
});
