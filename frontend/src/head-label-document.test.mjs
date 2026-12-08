import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeadLabelDraft, isCurrentHeadLabelDraft } from './head-label-document.mjs';

const context = () => ({
  canWork: true,
  actorId: 'w1',
  rowId: 'a3',
  code: 'H1',
  revision: 3,
  view: { token: 'binding-1', verified: true, reason: '', marked: false },
});

test('two identical 8 by 6 mm labels contain only the bold position code', () => {
  const input = context();
  const before = structuredClone(input);
  const draft = createHeadLabelDraft(input);
  assert.deepEqual(input, before);
  const labels = draft.html.match(/<div class="label">[\s\S]*?<\/div>/g);
  assert.equal(labels.length, 2);
  assert.equal(labels[0], labels[1]);
  assert.match(draft.html, /@page \{ size: 8mm 6mm; margin: 0; \}/);
  assert.match(labels[0], /width="8mm" height="6mm"/);
  assert.match(labels[0], /font-weight="700"/);
  assert.deepEqual(
    [...labels[0].matchAll(/<text[^>]*>(.*?)<\/text>/g)].map((m) => m[1]),
    ['H1'],
  );
  for (const secret of ['binding-1', 'w1', 'a3', '<script', '<image', 'border:']) {
    assert.equal(draft.html.includes(secret), false);
  }
  assert.equal(Object.hasOwn(draft, 'printed'), false);
  assert.equal(Object.hasOwn(draft, 'marked'), false);
  assert.equal(isCurrentHeadLabelDraft(draft, input), true);
});

test('longer position codes reduce font size without changing the label dimensions', () => {
  const short = createHeadLabelDraft(context()).html;
  const long = createHeadLabelDraft({ ...context(), code: 'H1234' }).html;
  const size = (html) => Number(html.match(/font-size="(\d+)"/)[1]);
  assert.ok(size(long) < size(short));
  assert.match(long, /width="8mm" height="6mm"/);
});

for (const code of ['<script>alert(1)</script>', 'H0', 'H1 ', 'H01', '', null]) {
  test(`invalid or unsafe code is rejected: ${JSON.stringify(code)}`, () => {
    assert.throws(() => createHeadLabelDraft({ ...context(), code }));
  });
}

for (const patch of [
  { canWork: false },
  { canWork: undefined, role: 'tech' },
  { actorId: '' },
  { rowId: '' },
  { revision: -1 },
  { view: { token: 'binding-1', verified: false } },
  { view: { verified: true } },
  { view: { token: 'binding-1', verified: true, reason: 'Работа приостановлена' } },
]) {
  test(`unavailable context cannot prepare or reuse labels: ${JSON.stringify(patch)}`, () => {
    const draft = createHeadLabelDraft(context());
    const changed = { ...context(), ...patch };
    assert.throws(() => createHeadLabelDraft(changed));
    assert.equal(isCurrentHeadLabelDraft(draft, changed), false);
  });
}

for (const patch of [
  { actorId: 'w2' },
  { rowId: 'a4' },
  { code: 'H2' },
  { revision: 4 },
  { view: { token: 'binding-2', verified: true } },
]) {
  test(`changed context invalidates draft: ${JSON.stringify(patch)}`, () => {
    const draft = createHeadLabelDraft(context());
    assert.equal(isCurrentHeadLabelDraft(draft, { ...context(), ...patch }), false);
  });
}

test('confirmed marking does not prohibit reprinting while the working context is allowed', () => {
  assert.doesNotThrow(() =>
    createHeadLabelDraft({ ...context(), view: { ...context().view, marked: true } }),
  );
});
