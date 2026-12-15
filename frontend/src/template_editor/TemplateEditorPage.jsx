/**
 * Экран «Редактор шаблона» (editorV64 / editorReadonly прототипа v8.12).
 * Данные — только через API ЛК (getTemplateEditor / reservePositionCode / saveTemplateDraft).
 * «Устройства» (с индивидуальными настройками) и «Размещение» (+ режим «Правка размещения»)
 * — встроенные. «Сценарии», «Проверки» — слоты других областей: renderTab(tab, ctx),
 * где ctx = { draft, readOnly, onChange(nextDraft), nextId(prefix), toast(text) }.
 * Действия области templates (удаление черновика, публикация, отчёт) — через onAction.
 */
import React, { useEffect, useRef, useState } from 'react';
import { NegativeNotice } from '../notify.jsx';
import { notifyFailure } from '../notice-channel.ts';
import {
  Badge,
  BodyS,
  BodyXS,
  Button,
  Checkbox,
  H3,
  H4,
  H5,
  TabItem,
  Tabs,
  TextField,
} from '@salutejs/sdds-serv';
import { CabinetDisclosure } from '../CabinetData.jsx';
import { useTemplateEditor } from './useTemplateEditor.ts';
import { TemplateTree as Tree } from './TemplateTree.jsx';
import { StructureRow } from '../structure/ApartmentStructure.jsx';
import {
  channelShort,
  deviceDescriptor,
  editorModelChoices,
  endpoint,
  headField,
  physicalChannels,
  roomName,
} from './compatibility.ts';
import { isHead, model, typeName } from './catalog.ts';
import { DRAFT_TEXT } from './draft-model.ts';
import { SETTINGS_TEXT, settingRows } from './settings.ts';
import { LAYOUT_TEXT, vlab as versionLabel } from './layout.ts';
import { LayoutRevisionDialog, PlanEditor, RevisionHistory } from './PlanEditor.jsx';
import { Pick } from './Pick.jsx';
import {
  AddDeviceDialog,
  AddGroupDialog,
  AddRoomDialog,
  ConfirmDialog,
  RoomDialog,
} from './EditorDialogs.jsx';
import {
  GROUP_NAME_MAX,
  GROUP_TEXT,
  groupById,
  groupDescriptor,
  groupOfKey,
  groupRoomItems,
} from './groups.ts';
import { GROUP_SELECTION } from './editor-session.ts';
import { DangerButton } from '../DangerButton.jsx';
import './template-editor.css';

const TABS = [
  ['devices', 'Устройства'],
  ['scenarios', 'Сценарии'],
  ['plan', 'Размещение'],
  ['checks', 'Проверки'],
];

function EditorToast({ toast }) {
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!toast) return undefined;
    if (toast.view === 'negative') {
      setShown(null);
      notifyFailure(toast.text);
      return undefined;
    }
    setShown(toast);
    const timer = setTimeout(() => setShown(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  return shown ? (
    <div className="te-toast-region" role="status" aria-live="polite">
      <div className="te-toast" key={shown.id}>
        {shown.text}
      </div>
    </div>
  ) : null;
}

function ReadonlyText({ label, value }) {
  return (
    <div className="te-field">
      <TextField
        label={label}
        labelPlacement="outer"
        aria-label={label}
        value={value}
        readOnly
        disabled
      />
    </div>
  );
}

/** Название логического устройства: ввод в локальном поле, в буфер — при уходе из поля (stash). */
function NameField({ value, disabled, onCommit, maxLength = 120 }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="te-field">
      <TextField
        label="Название"
        labelPlacement="outer"
        aria-label="Название"
        value={text}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          // Отклонённое название (пустое, повтор) возвращается к сохранённому.
          if (onCommit(text)?.ok === false) setText(value);
        }}
      />
    </div>
  );
}

/** Число: ввод локально, в буфер — при уходе из поля (как stash прототипа). */
function NumberSetting({ row, disabled, onCommit }) {
  const [text, setText] = useState(String(row.value));
  useEffect(() => setText(String(row.value)), [row.value]);
  return (
    <TextField
      label={row.label}
      labelPlacement="outer"
      aria-label={row.label}
      type="number"
      min={row.min}
      max={row.max}
      step={row.step}
      value={text}
      disabled={disabled}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => onCommit(text)}
    />
  );
}

/** Вкладка «Индивидуальные настройки» (settingRowsHTML). */
function SettingsPanel({ cat, session, ep, readOnly }) {
  const rows = settingRows(cat, ep.physical, ep.index);
  return (
    <div data-testid="settings-panel">
      <BodyS className="te-muted te-setting-intro">{SETTINGS_TEXT.intro}</BodyS>
      <div className="te-settings-pool">
        {rows.map((row) => (
          <div key={row.key} className={'te-setting-row' + (row.on ? ' on' : '')}>
            <Checkbox
              label={SETTINGS_TEXT.applyLabel}
              aria-label={SETTINGS_TEXT.applyLabel + ': ' + row.label}
              checked={row.on}
              disabled={readOnly}
              onChange={() => session.updateSetting(ep.key, row.key, { apply: !row.on })}
            />
            <div className="te-field">
              {row.type === 'select' ? (
                <Pick
                  id={'te-setting-' + row.key}
                  label={row.label}
                  value={row.value}
                  items={row.options}
                  disabled={readOnly || !row.on}
                  onChange={(value) => session.updateSetting(ep.key, row.key, { value })}
                />
              ) : (
                <NumberSetting
                  row={row}
                  disabled={readOnly || !row.on}
                  onCommit={(value) => session.updateSetting(ep.key, row.key, { value })}
                />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SubTabs({ items, value, onChange }) {
  return (
    <Tabs view="divider" aria-label="Сведения об устройстве">
      {items.map(([key, label]) => (
        <TabItem key={key} view="divider" selected={value === key} onClick={() => onChange?.(key)}>
          {label}
        </TabItem>
      ))}
    </Tabs>
  );
}

/** Настройки группы (справа при выборе заголовка группы): название, комната, расформирование. */
function GroupCard({ cat, session, draft, group, readOnly }) {
  return (
    <div className="te-card" data-testid="group-card">
      <div className="te-card-head">
        <div>
          <H4>{group.name}</H4>
          <BodyS className="te-muted">{'Группа · ' + groupDescriptor(cat, group)}</BodyS>
        </div>
        <Badge text="Целевая конфигурация" view="accent" size="s" />
      </div>
      <div className="te-grid2">
        <NameField
          key={group.id}
          value={group.name}
          maxLength={GROUP_NAME_MAX}
          disabled={readOnly}
          onCommit={(name) => session.updateGroup(group.id, { name })}
        />
        <Pick
          id="te-group-room-edit"
          label="Комната"
          value={group.room}
          items={groupRoomItems(draft)}
          disabled={readOnly}
          onChange={(room) => session.updateGroup(group.id, { room })}
        />
      </div>
      <section className="te-physical">
        <H5>Устройства группы</H5>
        <ul className="te-group-list">
          {group.members.map((key) => {
            const ep = endpoint(cat, draft, key);
            return (
              <StructureRow
                key={key}
                entry={{
                  key,
                  code: ep?.code || key,
                  head: false,
                  title: ep?.name || key,
                  lines: [ep ? deviceDescriptor(cat, ep) : ''],
                  selected: false,
                }}
                onSelect={(k) => session.select(k)}
              />
            );
          })}
        </ul>
        <BodyXS className="te-muted">
          Комната меняется у всей группы: устройства группы переходят в неё вместе.
        </BodyXS>
      </section>
      {readOnly ? null : (
        <div className="te-saveline">
          <DangerButton
            size="s"
            text="Расформировать группу"
            onClick={() => session.requestDissolve(group.id)}
          />
        </div>
      )}
    </div>
  );
}

function DeviceCard({ cat, session, draft, selected, readOnly, devtab, setDevtab }) {
  if (selected.startsWith(GROUP_SELECTION)) {
    const group = groupById(draft, selected.slice(GROUP_SELECTION.length));
    if (group)
      return (
        <GroupCard cat={cat} session={session} draft={draft} group={group} readOnly={readOnly} />
      );
  }
  const ep = endpoint(cat, draft, selected);
  if (!ep)
    return (
      <div className="te-card te-empty">
        <H4>Добавьте устройство</H4>
        <BodyS className="te-muted">
          Начните с головного устройства. Оно, как и остальные позиции, находится в комнате.
        </BodyS>
      </div>
    );
  const p = ep.physical;
  const rooms = (draft.rooms || []).map((r) => ({ value: r.id, label: r.name }));
  const head = isHead(cat, p);
  const multi = physicalChannels(cat, p) > 1;
  const hf = headField(cat, draft, p);
  const hasInd = !head && (model(cat, p.model)?.params || []).length > 0;
  const tab = hasInd ? devtab : 'main';
  const saveline = readOnly ? null : (
    <div className="te-saveline">
      <DangerButton
        size="s"
        text="Удалить устройство"
        onClick={() => session.requestDelete(p.code)}
      />
      <Button size="s" view="accent" text="Применить к черновику" onClick={() => session.apply()} />
    </div>
  );
  if (head)
    return (
      <div className="te-card" data-testid="device-card">
        <div className="te-card-head">
          <div>
            <H4>{p.code + ' · ' + model(cat, p.model).name}</H4>
            <BodyS className="te-muted">Головное устройство</BodyS>
          </div>
          <Badge text="Целевая конфигурация" view="accent" size="s" />
        </div>
        <SubTabs items={[['main', 'Основное']]} value="main" />
        <div className="te-grid2">
          <ReadonlyText label="Тип позиции" value={typeName(cat, p)} />
          <ReadonlyText label="Код позиции" value={p.code} />
          <Pick
            id="te-room"
            label="Комната"
            value={p.room}
            items={rooms}
            disabled={readOnly}
            onChange={(room) => session.updateLogical(ep.key, { room })}
          />
        </div>
        {saveline}
      </div>
    );
  return (
    <div className="te-card" data-testid="device-card">
      <div className="te-card-head">
        <div>
          <H4>{ep.name}</H4>
          <BodyS className="te-muted">{deviceDescriptor(cat, ep)}</BodyS>
        </div>
        <Badge text="Целевая конфигурация" view="accent" size="s" />
      </div>
      {hasInd ? (
        <SubTabs
          items={[
            ['main', SETTINGS_TEXT.tabMain],
            ['individual', SETTINGS_TEXT.tabIndividual],
          ]}
          value={tab}
          onChange={setDevtab}
        />
      ) : null}
      {tab === 'individual' ? (
        <SettingsPanel cat={cat} session={session} ep={ep} readOnly={readOnly} />
      ) : (
        mainFields()
      )}
      {saveline}
    </div>
  );
  function mainFields() {
    const group = groupOfKey(draft, ep.key);
    return (
      <>
        <div className="te-grid2">
          <NameField
            key={ep.key}
            value={ep.name}
            disabled={readOnly}
            onCommit={(name) => session.updateLogical(ep.key, { name })}
          />
          <Pick
            id="te-room"
            label="Комната"
            value={ep.room}
            items={rooms}
            disabled={readOnly || Boolean(group)}
            onChange={(room) => session.updateLogical(ep.key, { room })}
          />
        </div>
        {group ? (
          <div className="te-group-note" data-testid="device-group">
            <BodyS>
              {'Входит в группу «' + group.name + '». '}
              <span className="te-muted">{GROUP_TEXT.roomLocked}</span>
            </BodyS>
            <div className="te-actions">
              <Button
                size="s"
                view="secondary"
                text="Настройки группы"
                onClick={() => session.select(GROUP_SELECTION + group.id)}
              />
              {readOnly ? null : (
                <Button
                  size="s"
                  view="secondary"
                  text="Убрать из группы"
                  onClick={() => session.removeFromGroup(ep.key)}
                />
              )}
            </div>
          </div>
        ) : null}
        <section className="te-physical">
          <H5>Физическое устройство {p.code}</H5>
          <div className="te-grid2">
            <ReadonlyText label="Тип позиции" value={typeName(cat, p)} />
            <ReadonlyText label="Код" value={p.code} />
            <Pick
              id="te-model"
              label="Модель"
              value={p.model}
              items={editorModelChoices(cat, draft, p)}
              disabled={readOnly}
              onChange={(id) => session.changeModel(p.code, id)}
            />
            {hf.kind === 'select' ? (
              <Pick
                id="te-parent"
                label="Головное устройство"
                value={hf.value}
                items={hf.options}
                disabled={readOnly}
                onChange={(code) => session.changeParent(p.code, code)}
              />
            ) : (
              <ReadonlyText label="Головное устройство" value={hf.text} />
            )}
          </div>
          {multi ? (
            <div className="te-channels">
              <BodyXS className="te-muted">Логические устройства · общий прибор</BodyXS>
              <Tabs
                view="divider"
                size="s"
                aria-label="Логические каналы"
                index={p.channels.findIndex((c) => c.id === ep.key)}
              >
                {p.channels.map((c, index) => (
                  <TabItem
                    key={c.id}
                    view="divider"
                    size="s"
                    itemIndex={index}
                    selected={c.id === ep.key}
                    aria-selected={c.id === ep.key}
                    onIndexChange={(next) => {
                      if (p.channels[next]) session.select(p.channels[next].id);
                    }}
                    onClick={() => session.select(c.id)}
                  >
                    {c.name +
                      ' · ' +
                      channelShort(cat, p, c.index) +
                      ' · ' +
                      roomName(draft, c.room)}
                  </TabItem>
                ))}
              </Tabs>
            </div>
          ) : null}
        </section>
      </>
    );
  }
}

/**
 * @param {{ api, objectId: string, templateId: string,
 *           onAction?: (action: {type: 'deleteDraft'|'publish'|'report'|'decisions'|'assign'|'newVersion'|'layoutRevisionPublished', templateId: string, dirty: boolean, draft?: object — живой черновик, только для report неопубликованной версии}) => void,
 *           availableActions?: string[] — действия, для которых у оболочки есть обработчик,
 *           showCrumbs?: boolean — false, если крошки рисует оболочка,
 *           renderTab?: (tab: string, ctx: object) => React.ReactNode,
 *           registerLeaveGuard?: (guard: () => string|null) => (() => void),
 *           scenario?: { scenariosUsing?, hasScenarioHint?, scenarioErrors? } }} props
 */
export function TemplateEditorPage({
  api,
  objectId,
  templateId,
  onAction,
  availableActions,
  showCrumbs = true,
  renderTab,
  registerLeaveGuard,
  scenario = {},
}) {
  const { session, state } = useTemplateEditor({
    api,
    objectId,
    templateId,
    scenariosUsing: scenario.scenariosUsing,
    hasScenarioHint: scenario.hasScenarioHint,
    scenarioErrors: scenario.scenarioErrors,
  });
  const [tab, setTab] = useState('devices');
  const [devtab, setDevtab] = useState('main');
  const [dialog, setDialog] = useState(null);
  // Выбор другого узла — вкладка «Основное» (devtab='main' прототипа).
  useEffect(() => setDevtab('main'), [state.selected]);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (!registerLeaveGuard) return undefined;
    return registerLeaveGuard(() => {
      const st = stateRef.current;
      if (!st.dirty) return null;
      if (st.revisionMode) return LAYOUT_TEXT.revLeave;
      return st.view?.mode === 'edit' ? DRAFT_TEXT.leave : null;
    });
  }, [registerLeaveGuard]);

  if (state.status === 'loading' && !state.view)
    return <BodyS className="te-muted">Загрузка шаблона…</BodyS>;
  if (state.status === 'error')
    return (
      <NegativeNotice
        text={
          state.error?.message ||
          (state.error?.code === 'FORBIDDEN' ? 'Нет доступа' : 'Шаблон недоступен')
        }
      />
    );

  const { view, draft } = state;
  const cat = session.catalog;
  const readOnly = view.mode !== 'edit';
  const caps = view.capabilities || {};
  const vlab = versionLabel(view.template);
  const revision = state.revisionMode;
  const confirm = (text, onYes, danger = false) =>
    setDialog({ kind: 'confirm', text, onYes, danger });
  // Кнопка действия области templates есть, только если его разрешил сервер (capabilities) и
  // оболочка подключила рабочий обработчик (availableActions); заглушек нет (templates d3ce62e).
  // «Правка размещения» — встроенный режим редактора: нужна только capability.
  const CAP = {
    newVersion: 'newVersion',
    report: 'versionReport',
    deleteDraft: 'deleteDraft',
    publish: 'publish',
    decisions: 'versionDecisions',
    assign: 'assignApartments',
  };
  const can = (type) =>
    Boolean(caps[CAP[type]] && onAction && (!availableActions || availableActions.includes(type)));
  const action = (type) => {
    const cur = stateRef.current;
    const payload = { type, templateId, dirty: Boolean(cur.dirty) };
    // proto showVersionReport: у неопубликованного черновика отчёт строится по живой
    // несохранённой модели (v = draft), без сохранения.
    if (type === 'report' && cur.view?.mode === 'edit' && !cur.draft?.published) {
      payload.draft = cur.draft;
    }
    onAction?.(payload);
  };

  const ui = {
    ...session,
    requestDelete(code) {
      const plan = session.planDelete(code);
      if (plan.ok) setDialog({ kind: 'confirmDelete', plan });
    },
    requestDissolve(id) {
      const g = groupById(stateRef.current.draft, id);
      if (g)
        confirm(
          'Расформировать группу «' +
            g.name +
            '»? Устройства останутся в комнате группы. Сценарии с этой группой нужно будет изменить до публикации.',
          () => session.dissolveGroup(id),
          true,
        );
    },
  };

  const cancelRevision = () => {
    const text = session.cancelLayoutRevisionConfirm();
    if (text) confirm(text, () => session.cancelLayoutRevision());
    else session.cancelLayoutRevision();
  };
  const previewRevision = async () => {
    const r = await session.previewLayoutRevision();
    if (r.ok) setDialog({ kind: 'layoutRevision', preview: r.preview });
  };

  if (revision)
    return (
      <div className="te-page" data-mode="revision">
        {showCrumbs ? (
          <nav className="te-crumbs" aria-label="Навигация">
            <BodyXS className="te-muted">
              {(view.object?.name || '') + ' / Шаблоны / ' + view.template.name}
            </BodyXS>
          </nav>
        ) : null}
        <header className="te-head">
          <div>
            <H3 role="heading" aria-level={1}>
              {LAYOUT_TEXT.revTitle(view.template)}
            </H3>
            <BodyS className="te-muted">
              {LAYOUT_TEXT.revSubtitle(view.template)}{' '}
              <span className="te-dirty" data-testid="dirty-flag">
                {state.dirty ? DRAFT_TEXT.dirty : ''}
              </span>
            </BodyS>
          </div>
          <div className="te-actions">
            <Button
              size="s"
              view="accent"
              text={LAYOUT_TEXT.revPublish}
              disabled={state.busy}
              onClick={previewRevision}
            />
            <Button
              size="s"
              view="secondary"
              text={LAYOUT_TEXT.revCancel}
              onClick={cancelRevision}
            />
          </div>
        </header>
        <div className="te-notice">{LAYOUT_TEXT.revNotice}</div>
        <PlanEditor cat={cat} draft={draft} readOnly={false} session={session} confirm={confirm} />
        {dialog?.kind === 'layoutRevision' ? (
          <LayoutRevisionDialog
            template={view.template}
            preview={dialog.preview}
            busy={state.busy}
            onClose={() => setDialog(null)}
            onPublish={async (reason) => {
              const r = await session.publishLayoutRevision(reason);
              if (r.ok) {
                setDialog(null);
                onAction?.({ type: 'layoutRevisionPublished', templateId, result: r.result });
              }
            }}
          />
        ) : null}
        {dialog?.kind === 'confirm' ? (
          <ConfirmDialog
            id="te-confirm"
            text={dialog.text}
            danger={dialog.danger}
            onClose={() => setDialog(null)}
            onConfirm={() => {
              dialog.onYes();
              setDialog(null);
            }}
          />
        ) : null}
        <EditorToast toast={state.toast} />
      </div>
    );

  const publish = async () => {
    if (await session.preparePublish()) action('publish');
  };

  return (
    <div className="te-page" data-mode={view.mode}>
      {showCrumbs ? (
        <nav className="te-crumbs" aria-label="Навигация">
          <BodyXS className="te-muted">
            {(view.object?.name || '') + ' / Шаблоны / ' + draft.name}
          </BodyXS>
        </nav>
      ) : null}
      <BodyXS className="te-muted te-attribution">
        Последнее сохранённое изменение:{' '}
        <span title={view.attribution?.person?.email || undefined}>{view.attribution?.label}</span>
      </BodyXS>
      <header className="te-head">
        <div>
          <H3 role="heading" aria-level={1}>
            {draft.name}
          </H3>
          <BodyS className="te-muted">
            {readOnly ? (
              <>
                {vlab + ' · ' + (draft.published ? 'Опубликованная версия' : 'Черновик') + ' · '}
                <Badge text="Только чтение" view="default" appearance="transparent" size="s" />
              </>
            ) : (
              <>
                {'v' + draft.version + ' · Рабочий черновик'}{' '}
                <span className="te-dirty" data-testid="dirty-flag">
                  {state.dirty ? DRAFT_TEXT.dirty : ''}
                </span>
              </>
            )}
          </BodyS>
        </div>
        <div className="te-actions">
          {readOnly ? (
            <>
              {caps.layoutRevision ? (
                <Button
                  size="s"
                  view="secondary"
                  text="Правка размещения"
                  onClick={() => {
                    if (session.startLayoutRevision().ok) setTab('plan');
                  }}
                />
              ) : null}
              {can('newVersion') ? (
                <Button
                  size="s"
                  // Ожидающие решения по квартирам важнее: тогда основное действие – они.
                  view={can('decisions') ? 'secondary' : 'accent'}
                  text="Новая версия шаблона"
                  onClick={() => action('newVersion')}
                />
              ) : null}
              {can('assign') ? (
                <Button
                  size="s"
                  view="secondary"
                  text="Назначить квартирам"
                  onClick={() => action('assign')}
                />
              ) : null}
              {can('report') ? (
                <Button
                  size="s"
                  view="secondary"
                  text="Отчёт изменений"
                  onClick={() => action('report')}
                />
              ) : null}
              {can('decisions') ? (
                // Кнопка есть, только пока есть квартиры без решения (capabilities.versionDecisions).
                <Button
                  size="s"
                  view="accent"
                  text="Решения по квартирам"
                  onClick={() => action('decisions')}
                />
              ) : null}
            </>
          ) : (
            <>
              <Button
                size="s"
                view="secondary"
                text="Сохранить черновик"
                disabled={state.busy}
                onClick={() => session.save()}
              />
              {can('report') ? (
                <Button
                  size="s"
                  view="secondary"
                  text="Отчёт изменений"
                  onClick={() => action('report')}
                />
              ) : null}
              {can('deleteDraft') ? (
                <DangerButton
                  size="s"
                  text="Удалить черновик"
                  onClick={() => action('deleteDraft')}
                />
              ) : null}
              {can('publish') ? (
                <Button
                  size="s"
                  view="accent"
                  text="Опубликовать"
                  disabled={state.busy}
                  onClick={publish}
                />
              ) : null}
            </>
          )}
        </div>
      </header>
      {readOnly ? (
        <CabinetDisclosure
          title={
            (draft.published ? 'Основание выпуска' : 'Основание будущего выпуска') +
            (draft.version > 1 ? ' и отчёт об изменениях' : '')
          }
        >
          <BodyS>
            {'Обоснование: ' +
              (draft.reason ||
                (draft.published
                  ? 'Ранее опубликованная версия'
                  : 'Будет указано инженером при публикации'))}
          </BodyS>
          {draft.version > 1 ? (renderTab?.('versionReport', { draft, readOnly }) ?? null) : null}
          <RevisionHistory template={view.template} />
        </CabinetDisclosure>
      ) : null}
      <div className="te-split">
        <Tree
          cat={cat}
          draft={draft}
          selected={state.selected}
          readOnly={readOnly}
          onSelect={(key) => {
            session.select(key);
            setTab('devices');
          }}
          onRoom={(id) => setDialog({ kind: 'room', id })}
          onAddRoom={() => setDialog({ kind: 'addRoom' })}
          onAddDevice={() => setDialog({ kind: 'addDevice' })}
          onAddGroup={() => setDialog({ kind: 'addGroup' })}
        />
        <div className="te-main">
          <Tabs view="divider" aria-label="Разделы шаблона">
            {TABS.map(([key, label]) => (
              <TabItem key={key} view="divider" selected={tab === key} onClick={() => setTab(key)}>
                {key === 'scenarios' ? label + ' · ' + (draft.scenarios || []).length : label}
              </TabItem>
            ))}
          </Tabs>
          {tab === 'devices' ? (
            <DeviceCard
              cat={cat}
              session={ui}
              draft={draft}
              selected={state.selected}
              readOnly={readOnly}
              devtab={devtab}
              setDevtab={setDevtab}
            />
          ) : tab === 'plan' ? (
            <PlanEditor
              cat={cat}
              draft={draft}
              readOnly={readOnly}
              session={session}
              confirm={confirm}
            />
          ) : (
            (renderTab?.(tab, {
              draft,
              readOnly,
              onChange: (next) => session.replaceDraft(next),
              nextId: (prefix) => session.nextId(prefix),
              toast: (text) => session.toast(text),
            }) ?? null)
          )}
        </div>
      </div>
      {dialog?.kind === 'addDevice' ? (
        <AddDeviceDialog
          cat={cat}
          draft={draft}
          busy={state.busy}
          onToast={notifyFailure}
          onClose={() => setDialog(null)}
          onSubmit={async (input) => {
            const r = await session.addPosition(input);
            if (r.ok) {
              setDialog(null);
              setTab('devices');
            }
          }}
        />
      ) : null}
      {dialog?.kind === 'addGroup' ? (
        <AddGroupDialog
          cat={cat}
          draft={draft}
          onClose={() => setDialog(null)}
          onSubmit={(input) => {
            if (session.createGroup(input).ok) {
              setDialog(null);
              setTab('devices');
            }
          }}
        />
      ) : null}
      {dialog?.kind === 'addRoom' ? (
        <AddRoomDialog
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            if (session.addRoom(name).ok) setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === 'room' ? (
        <RoomDialog
          cat={cat}
          draft={draft}
          roomId={dialog.id}
          readOnly={readOnly}
          onClose={() => setDialog(null)}
          onRename={(id, name) => {
            if (session.renameRoom(id, name).ok) setDialog(null);
          }}
          onRemove={(id) => {
            session.removeRoom(id);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === 'confirm' ? (
        <ConfirmDialog
          id="te-confirm"
          text={dialog.text}
          danger={dialog.danger}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            dialog.onYes();
            setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === 'confirmDelete' ? (
        <ConfirmDialog
          id="te-confirm-delete"
          text={dialog.plan.confirm}
          danger
          onClose={() => setDialog(null)}
          onConfirm={() => {
            session.confirmDelete(dialog.plan);
            setDialog(null);
          }}
        />
      ) : null}
      <EditorToast toast={state.toast} />
    </div>
  );
}
