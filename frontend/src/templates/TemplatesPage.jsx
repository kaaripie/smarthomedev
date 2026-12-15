import { notifyFailure } from '../notice-channel.ts';
import { NegativeNotice } from '../notify.jsx';
import { CabinetModal } from '../ui/CabinetModal.jsx';
import { TABLE_BUTTON_SIZE } from '../ui/TableButton.jsx';
import React, { useEffect, useRef, useState } from 'react';
import RefreshOutline from '@salutejs/sdds-icons/16/RefreshOutline';
import {
  Badge,
  BodyS,
  BodyXS,
  Button,
  Card,
  CardContent,
  H3,
  H4,
  Link,
  Table,
  TextField,
} from '@salutejs/sdds-serv';
import { useTemplateFamilies } from './useTemplateFamilies.ts';
import { ConfirmButton, DangerButton } from '../DangerButton.jsx';
import './templates.css';

/**
 * Страница «Шаблоны» (перенос templates/templateTable 8.12) поверх applicationApi.
 * Права и блокировки приходят с сервера ЛК (allowedActions/blockers); компонент их только отображает.
 *
 * Действия области, работающие здесь: «＋ Создать», «Новая версия», «Дублировать шаблон»,
 * «Переименовать», «Удалить шаблон», «Удалить» (версия).
 * Внешние действия показываются, только если оболочка передала обработчик (иначе кнопки нет):
 *   onOpen(templateId)       – «Открыть» и переход после создания (редактор, template_editor);
 *   onReport(templateId)     – «Отчёт»;
 *   onDecisions(templateId)  – «Решения по квартирам»;
 *   onShowApplied(templateId)– число в колонке «Квартиры» (иначе – текст);
 *   onImport()               – «Импорт файлов».
 */

const statusView = { published: 'positive', draft: 'warning' };
const TOAST_MS = 5000;

function Person({ attribution }) {
  const person = attribution.person;
  return <span title={person?.email || undefined}>{person?.name || 'Не зафиксировано'}</span>;
}

/** proto `modal`: заголовок, тело, подвал «Закрыть» + основная кнопка. */
export function TemplatesDialog({
  id,
  title,
  children,
  confirmLabel,
  danger = false,
  wide = false,
  busy,
  onConfirm,
  onClose,
}) {
  return (
    <CabinetModal
      id={id}
      title={title}
      onClose={onClose}
      as="form"
      className={wide ? 'templates-modal templates-modal-wide' : 'templates-modal'}
      bodyClassName="templates-modal-body"
      footerClassName="templates-modal-footer"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onConfirm();
      }}
      footer={
        <>
          <Button type="button" size="s" view="secondary" text="Закрыть" onClick={onClose} />
          {confirmLabel ? (
            <ConfirmButton
              type="submit"
              size="s"
              danger={danger}
              text={confirmLabel}
              disabled={busy}
            />
          ) : null}
        </>
      }
    >
      {children}
    </CabinetModal>
  );
}

function NameField({ label, value, onChange, placeholder }) {
  const ref = useRef(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <TextField
      ref={ref}
      size="s"
      label={label}
      labelPlacement="outer"
      value={value}
      maxLength={160}
      placeholder={placeholder}
      autoComplete="off"
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function ActionButton({
  subject,
  action,
  text,
  onClick,
  view = 'secondary',
  size = 'xs',
  describedBy,
}) {
  if (!subject.allowedActions.includes(action) || !onClick) return null;
  // Недоступная кнопка disabled; причину, где она нужна заказчику, показывает BlockerNote.
  const blocked = Boolean(subject.blockers[action]);
  const props = { size, text, disabled: blocked, onClick };
  if (blocked && describedBy) props['aria-describedby'] = describedBy;
  return action === 'delete' ? <DangerButton {...props} /> : <Button {...props} view={view} />;
}

/** Причина блокировки действия семейства или версии коротким текстом под кнопками (Р-107: удаление). */
function BlockerNote({ subject, action, id }) {
  const blocker = subject.allowedActions.includes(action) && subject.blockers[action];
  if (!blocker) return null;
  return (
    <BodyXS id={id} className="templates-blocker-note">
      {blocker.message}
    </BodyXS>
  );
}

function FamilyBlock({ family, manage, act, external }) {
  const deleteNoteId = `templates-delete-note-${family.familyId}`;
  const newVersionNoteId = `templates-new-version-note-${family.familyId}`;
  const actionHandlers = {
    open: external.onOpen,
    report: external.onReport,
    decisions: external.onDecisions,
    delete: act.deleteVersion,
  };
  const showActions = family.versions.some((row) =>
    row.allowedActions.some((action) => typeof actionHandlers[action] === 'function'),
  );
  const columns = [
    { id: 'label', label: 'Версия', width: 64 },
    {
      id: 'status',
      label: 'Статус',
      width: 128,
      renderCell: (_, row) => (
        <Badge
          size="m"
          appearance="transparent"
          text={row.statusLabel}
          view={statusView[row.status]}
        />
      ),
    },
    {
      id: 'attribution',
      label: 'Последнее изменение',
      width: 166,
      renderCell: (_, row) => (
        <div className="templates-attribution">
          <Person attribution={row.attribution} />
          <BodyXS>{row.attribution.dateLabel}</BodyXS>
        </div>
      ),
    },
    {
      id: 'appliedCount',
      label: 'Квартиры',
      width: 90,
      renderCell: (_, row) =>
        row.allowedActions.includes('showApplied') && external.onShowApplied ? (
          <Link
            as="button"
            type="button"
            view="accent"
            underline="always"
            className="templates-count"
            aria-haspopup="dialog"
            aria-label={`Квартиры с версией ${row.label}: ${row.appliedCount}`}
            onClick={() => external.onShowApplied(row.id)}
          >
            {row.appliedCount}
          </Link>
        ) : (
          String(row.appliedCount)
        ),
    },
    { id: 'positionsCount', label: 'Устройства', width: 96 },
    {
      id: 'actions',
      width: 348,
      label: () => (
        <span className="templates-actions-label">{manage ? 'Действия' : 'Просмотр'}</span>
      ),
      renderCell: (_, row) => (
        <div className="templates-version-cell">
          <div className="templates-actions templates-version-actions">
            <ActionButton
              subject={row}
              size={TABLE_BUTTON_SIZE}
              action="open"
              text="Открыть"
              onClick={external.onOpen && (() => external.onOpen(row.id))}
            />
            <ActionButton
              subject={row}
              size={TABLE_BUTTON_SIZE}
              action="report"
              text="Отчёт"
              onClick={external.onReport && (() => external.onReport(row.id))}
            />
            <ActionButton
              subject={row}
              size={TABLE_BUTTON_SIZE}
              action="decisions"
              text="Решения по квартирам"
              onClick={external.onDecisions && (() => external.onDecisions(row.id))}
            />
            <ActionButton
              subject={row}
              size={TABLE_BUTTON_SIZE}
              action="delete"
              text="Удалить"
              describedBy={`templates-version-delete-note-${row.id}`}
              onClick={() => act.deleteVersion(family, row)}
            />
          </div>
          <BlockerNote
            subject={row}
            action="delete"
            id={`templates-version-delete-note-${row.id}`}
          />
        </div>
      ),
    },
  ].filter((column) => column.id !== 'actions' || showActions);
  return (
    <Card
      role="region"
      aria-label={`Шаблон ${family.name}`}
      size="s"
      orientation="vertical"
      backgroundType="solid"
      className="templates-family"
    >
      <CardContent orientation="vertical" className="templates-family-content">
        <div className="templates-family-header">
          <div>
            <H4 as="h2">{family.name}</H4>
            {family.archived && <Badge size="s" appearance="transparent" text="Архивный" />}
            <BodyXS className="templates-family-attribution">
              Последнее изменение: <Person attribution={family.attribution} /> ·{' '}
              {family.attribution.dateLabel}
            </BodyXS>
          </div>
          {family.allowedActions.length > 0 && (
            <div className="templates-actions">
              <ActionButton
                subject={family}
                action="newVersion"
                text="Новая версия"
                view="secondary"
                describedBy={family.archived ? newVersionNoteId : undefined}
                onClick={() => act.newVersion(family)}
              />
              <ActionButton
                subject={family}
                action="duplicate"
                text="Дублировать шаблон"
                onClick={family.duplicateSource ? () => act.duplicate(family) : null}
              />
              <ActionButton
                subject={family}
                action="rename"
                text="Переименовать"
                onClick={() => act.rename(family)}
              />
              <ActionButton
                subject={family}
                action="delete"
                text="Удалить шаблон"
                describedBy={deleteNoteId}
                onClick={() => act.deleteFamily(family)}
              />
              <ActionButton
                subject={family}
                action="archive"
                text="Архивировать"
                onClick={() => act.archive(family)}
              />
              <ActionButton
                subject={family}
                action="restore"
                text="Вернуть из архива"
                onClick={() => act.restore(family)}
              />
              {family.archived && (
                <BlockerNote subject={family} action="newVersion" id={newVersionNoteId} />
              )}
              <BlockerNote subject={family} action="delete" id={deleteNoteId} />
            </div>
          )}
        </div>
        <Table
          size="s"
          borderVariant="rows"
          className="templates-table"
          data={family.versions}
          columns={columns}
        />
      </CardContent>
    </Card>
  );
}

/**
 * @param {{
 *   api: object, role: string, actorId?: string, objectId: string,
 *   onOpen?: Function, onReport?: Function, onDecisions?: Function, onShowApplied?: Function, onImport?: Function
 * }} props
 */
export function TemplatesPage({ api, role, actorId, objectId, ...external }) {
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const { data, error, reload } = useTemplateFamilies(api, { role, actorId, objectId, q: query });

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  function close() {
    setDialog(null);
    setName('');
  }

  /** Команда API; ошибка – тост (диалог остаётся открытым, как в 8.12). */
  async function run(operation, input, { onDone } = {}) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api[operation]({
        role,
        actorId,
        objectId,
        expectedRevision: data.revision,
        ...input,
      });
      close();
      reload();
      onDone?.(result);
    } catch (failure) {
      notifyFailure(failure.message || 'Операция не выполнена');
      if (failure.code === 'CONFLICT' || failure.code === 'REFRESH_REQUIRED') reload();
    } finally {
      setBusy(false);
    }
  }

  const openCreated = (result) => {
    if (result.message) setToast(result.message);
    if (result.openTemplateId && external.onOpen) external.onOpen(result.openTemplateId);
  };

  const act = {
    newVersion: (family) =>
      run('createTemplateVersion', { familyId: family.familyId }, { onDone: openCreated }),
    duplicate: (family) => {
      setName('');
      setDialog({ kind: 'duplicate', family, source: family.duplicateSource });
    },
    rename: (family) => {
      setName(family.name);
      setDialog({ kind: 'rename', family });
    },
    deleteFamily: (family) => setDialog({ kind: 'deleteFamily', family }),
    archive: (family) => setDialog({ kind: 'archive', family }),
    // Возврат ничего не удаляет и обратим архивированием: без окна подтверждения, итог – тостом.
    restore: (family) =>
      run(
        'restoreTemplateFamily',
        { familyId: family.familyId },
        { onDone: (result) => result.message && setToast(result.message) },
      ),
    deleteVersion: (family, version) => setDialog({ kind: 'deleteVersion', family, version }),
  };

  const refresh = external.onRefresh && (
    <Button
      size="s"
      view="secondary"
      aria-label="Обновить данные"
      title="Обновить данные"
      onClick={external.onRefresh}
    >
      <span className="templates-refresh-caption">Обновить данные</span>
      <RefreshOutline aria-hidden="true" className="templates-refresh-icon" />
    </Button>
  );
  if (error?.code === 'FORBIDDEN') {
    return (
      <div className="templates-empty" role="status">
        <H4 as="h2">Нет доступа</H4>
        <BodyS>
          Просмотр доступен инженеру, администратору и РП интегратора в доступных объектах.
        </BodyS>
        {refresh}
      </div>
    );
  }
  if (error) {
    return (
      <div>
        <NegativeNotice text={error.message || 'API кабинета недоступен'} />
        {refresh}
      </div>
    );
  }
  if (!data) return <BodyS role="status">Загрузка…</BodyS>;
  const manage = data.mode === 'manage';

  return (
    <div className="templates-page">
      <header className="templates-head">
        <div>
          <H3 role="heading" aria-level={1}>
            Шаблоны
          </H3>
          <BodyS>{data.subtitle}</BodyS>
        </div>
        <div
          className="templates-actions templates-head-actions"
          role="group"
          aria-label="Действия с шаблонами"
        >
          {refresh}
          {data.capabilities.import && external.onImport && (
            <Button
              size="s"
              view="secondary"
              text="Импорт файлов"
              onClick={() => external.onImport()}
            />
          )}
          {data.capabilities.create && (
            <Button
              size="s"
              view={dialog ? 'secondary' : 'accent'}
              text="＋ Создать"
              onClick={() => {
                setName('');
                setDialog({ kind: 'create' });
              }}
            />
          )}
        </div>
      </header>
      <div className="templates-toolbar">
        <TextField
          type="search"
          size="s"
          placeholder="Название или версия"
          aria-label="Название или версия"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {data.families.length ? (
        data.families.map((family) => (
          <FamilyBlock
            key={family.familyId}
            family={family}
            manage={manage}
            act={act}
            external={external}
          />
        ))
      ) : (
        <div className="templates-empty" role="status">
          <H4 as="h2">Шаблонов нет</H4>
          <BodyS>По выбранным условиям шаблонов нет</BodyS>
        </div>
      )}

      {dialog?.kind === 'create' && (
        <TemplatesDialog
          id="templates-create"
          title="Новый шаблон"
          confirmLabel="Создать"
          busy={busy}
          onClose={close}
          onConfirm={() => run('createTemplate', { name }, { onDone: openCreated })}
        >
          <NameField label="Название" value={name} onChange={setName} />
        </TemplatesDialog>
      )}
      {dialog?.kind === 'duplicate' && (
        <TemplatesDialog
          id="templates-duplicate"
          title="Дублировать шаблон"
          confirmLabel="Создать черновик"
          busy={busy}
          onClose={close}
          onConfirm={() =>
            run(
              'duplicateTemplateFamily',
              {
                familyId: dialog.family.familyId,
                sourceTemplateId: dialog.source.templateId,
                name,
              },
              {
                onDone: (result) => {
                  setQuery('');
                  openCreated(result);
                },
              },
            )
          }
        >
          <BodyS as="p">
            Основа: {dialog.family.name} · v{dialog.source.version} ·{' '}
            {dialog.source.published ? 'Опубликована' : 'Черновик (сохранённый)'}
          </BodyS>
          <NameField
            label="Новое название (обязательно)"
            placeholder="Введите новое название шаблона"
            value={name}
            onChange={setName}
          />
          <BodyS as="p">
            Будет создан отдельный шаблон: v1, черновик. Устройства, комнаты, настройки, сценарии и
            размещение копируются. Квартиры и история решений не переносятся.
          </BodyS>
        </TemplatesDialog>
      )}
      {dialog?.kind === 'rename' && (
        <TemplatesDialog
          id="templates-rename"
          title="Название шаблона"
          confirmLabel="Сохранить"
          busy={busy}
          onClose={close}
          onConfirm={() => run('renameTemplateFamily', { familyId: dialog.family.familyId, name })}
        >
          <NameField label="Название" value={name} onChange={setName} />
          <BodyS as="p">
            Имя изменится у всех версий без новой конфигурации, проверок или работ.
          </BodyS>
        </TemplatesDialog>
      )}
      {dialog?.kind === 'archive' && (
        <TemplatesDialog
          id="templates-archive-family"
          title="Архивировать шаблон"
          confirmLabel="Архивировать"
          busy={busy}
          onClose={close}
          onConfirm={() => run('archiveTemplateFamily', { familyId: dialog.family.familyId })}
        >
          <BodyS>
            «{dialog.family.name}» больше нельзя будет выбрать. Уже назначенные квартиры не
            изменятся.
          </BodyS>
        </TemplatesDialog>
      )}
      {dialog?.kind === 'deleteFamily' && (
        <TemplatesDialog
          id="templates-delete-family"
          title="Удалить шаблон"
          confirmLabel="Удалить шаблон"
          danger
          busy={busy}
          onClose={close}
          onConfirm={() => run('deleteTemplateFamily', { familyId: dialog.family.familyId })}
        >
          <BodyS as="p">
            Будут удалены все версии. История кодов и выполненных работ сохраняется.
          </BodyS>
        </TemplatesDialog>
      )}
      {dialog?.kind === 'deleteVersion' && (
        <TemplatesDialog
          id="templates-delete-version"
          title="Удалить версию"
          confirmLabel="Удалить"
          danger
          busy={busy}
          onClose={close}
          onConfirm={() =>
            run('deleteTemplateVersion', { templateId: dialog.version.id, origin: 'list' })
          }
        >
          <BodyS as="p">
            {dialog.family.name} v{dialog.version.version}. Исторические отчёты работ сохраняются.
          </BodyS>
        </TemplatesDialog>
      )}
      {toast && (
        <div className="templates-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
