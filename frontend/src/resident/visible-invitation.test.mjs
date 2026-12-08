import assert from 'node:assert/strict';
import test from 'node:test';
import { createLatestLoader } from './latest-loader.mjs';
import { visibleInvitation, visibleShare } from './visible-invitation.mjs';

// Синтетические карточки (как getApartmentInvitation): токены выдуманы, без данных эталона.
const share = (n) => ({
  url: `#/resident/${'t'.repeat(40)}${n}`,
  address: 'Демогород',
  timeZone: 'UTC',
});
const card = (rowId, { isMe = true, withShare = true, status = 'active' } = {}) => ({
  rowId,
  status: { key: status },
  responsible: { id: isMe ? 'me' : 'other', isMe },
  ...(withShare ? { share: share(rowId) } : {}),
});

// Модель экземпляра InvitationDialog: state = последний применённый ответ, render = то, что
// компонент выводит синхронно в этом кадре (до любых эффектов).
function dialog(rowId) {
  const pending = [];
  const instance = { rowId, state: null };
  instance.load = createLatestLoader(() => new Promise((resolve) => pending.push(resolve)), {
    apply: (next) => (instance.state = next),
    fail: () => {},
  });
  instance.render = () => {
    const view = visibleInvitation(instance.state, instance.rowId);
    return { view, share: visibleShare(view) };
  };
  return { instance, pending };
}

test('visible-invitation: смена квартиры в том же экземпляре — первый кадр без прежней карточки и share', async () => {
  const { instance, pending } = dialog('a1');
  const first = instance.load();
  pending[0](card('a1'));
  await first;
  assert.equal(instance.render().share.url, share('a1').url); // владелец видит ссылку
  instance.load.stop(); // очистка эффекта при смене rowId
  instance.rowId = 'a2'; // новый проп, state ещё от a1
  assert.deepEqual(instance.render(), { view: null, share: null }); // первый кадр: ничего
});

test('visible-invitation: запоздалый ответ прежней квартиры не появляется, новый — да', async () => {
  const { instance, pending } = dialog('a1');
  const old = instance.load(); // запрос a1 в пути
  instance.load.stop();
  instance.rowId = 'a2';
  const next = instance.load();
  pending[1](card('a2', { isMe: false, withShare: false }));
  await next;
  pending[0](card('a1')); // ответ a1 с share пришёл последним
  await old;
  const frame = instance.render();
  assert.equal(frame.view.rowId, 'a2');
  assert.equal(frame.share, null);
});

test('visible-invitation: owner → non-owner той же квартиры; запоздалый owner-ответ не возвращает share', async () => {
  const { instance, pending } = dialog('a1');
  const a = instance.load();
  pending[0](card('a1'));
  await a;
  assert.ok(instance.render().share);
  const stalePoll = instance.load(); // опрос до переназначения, ответ задержан
  const afterReassign = instance.load(); // storage/reload после переназначения
  pending[2](card('a1', { isMe: false, withShare: false }));
  await afterReassign;
  assert.equal(instance.render().share, null);
  pending[1](card('a1')); // старый owner-ответ
  await stalePoll;
  assert.equal(instance.render().share, null);
});

test('visible-invitation: share без isMe не показывается; владелец видит ссылку и после получения дома', () => {
  assert.equal(visibleShare({ ...card('a1', { isMe: false }) }), null);
  assert.equal(visibleShare({ rowId: 'a1', share: share('a1') }), null);
  assert.equal(visibleShare(null), null);
  assert.deepEqual(visibleShare(card('a1', { status: 'accepted' })), share('a1')); // NP-40
  assert.equal(visibleInvitation(card('a1'), 'a1').rowId, 'a1');
});

test('visible-invitation: обзор новее карточки и сообщает другого ответственного — share скрыт сразу', () => {
  const owner = { ...card('a1'), revision: 7 };
  assert.ok(visibleShare(owner, { revision: 7, responsible: { isMe: true } }));
  // РП переназначил; клиент узнал это из обзора r8, карточка ещё r7.
  assert.equal(
    visibleShare(owner, { revision: 8, responsible: { id: 'other', isMe: false } }),
    null,
  );
  assert.equal(visibleShare(owner, { revision: 8, responsible: null }), null);
  // Обзор новее, но ответственный по-прежнему я (другая команда) — ссылка остаётся.
  assert.ok(visibleShare(owner, { revision: 8, responsible: { isMe: true } }));
});

test('visible-invitation: более новая карточка или ответ команды — источник истины для владельца', () => {
  // Обзор r8 «другой», затем квартиру вернули мне: карточка r9 — ссылка видна.
  const back = { ...card('a1'), revision: 9 };
  assert.ok(visibleShare(back, { revision: 8, responsible: { isMe: false } }));
  // Устаревший обзор (r6) не прячет ссылку у карточки r7; равная ревизия — тот же снимок.
  const owner = { ...card('a1'), revision: 7 };
  assert.ok(visibleShare(owner, { revision: 6, responsible: { isMe: false } }));
  assert.ok(visibleShare(owner, { revision: 7, responsible: { isMe: false } }) === owner.share);
  // Без ревизий сравнивать нечего — решает карточка.
  assert.ok(visibleShare(card('a1'), { responsible: { isMe: false } }));
});

test('visible-invitation: ответ команды не перекрывается опросом, начатым до неё', async () => {
  const { instance, pending } = dialog('a1');
  const poll = instance.load();
  instance.load.stop(); // InvitationDialog.command перед setView(next)
  instance.state = card('a1', { status: 'revoked', withShare: true });
  pending[0](card('a1', { status: 'active' }));
  await poll;
  assert.equal(instance.render().view.status.key, 'revoked');
});

test('visible-invitation: InvitationDialog выводит только guarded view/share; диалог keyed по сотруднику, объекту и квартире', async () => {
  const { readFile } = await import('node:fs/promises');
  const dialogSource = await readFile(new URL('./InvitationDialog.jsx', import.meta.url), 'utf8');
  assert.match(dialogSource, /const view = visibleInvitation\(loadedView, rowId\);/);
  assert.match(dialogSource, /const share = visibleShare\(view, latest\);/);
  assert.doesNotMatch(dialogSource, /view\??\.share/);
  assert.doesNotMatch(dialogSource, /loadedView\??\./);
  const registrySource = await readFile(new URL('./ResidentRegistry.jsx', import.meta.url), 'utf8');
  assert.match(
    registrySource,
    /<InvitationDialog[^>]*key=\{JSON\.stringify\(\[workspace\?\.account\?\.id, objectId, open\]\)\}/,
  );
  assert.match(
    registrySource,
    /latest=\{\s*byRow\.has\(open\)\s*\?\s*\{ revision: overview\?\.revision, responsible: byRow\.get\(open\)\.responsible \}/,
  );
  const cabinet = await readFile(new URL('../Cabinet.jsx', import.meta.url), 'utf8');
  assert.match(
    cabinet,
    /const routeKey = JSON\.stringify\(\[workspace\?\.account\.id, objectId, page\]\);/,
  );
  assert.match(cabinet, /<RegistrySection\s+key=\{routeKey\}/);
});
