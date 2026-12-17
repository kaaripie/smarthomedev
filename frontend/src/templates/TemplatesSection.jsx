import { notifyFailure } from '../notice-channel.ts';
import React, { useEffect, useRef, useState } from 'react';
import { Badge, BodyS, BodyXS, Checkbox, TextArea } from '@salutejs/sdds-serv';
import {
  defaultRenderTab,
  TemplateEditorRoute,
  templateEditorHref,
} from '../template_editor/TemplateEditorRoute.jsx';
import { CabinetTable } from '../CabinetData.jsx';
import { catalogV812 } from '../template_editor/catalog.ts';
import { VersionReport } from './VersionReport.jsx';
import { configDiff, reportRows } from './report.ts';
import { PUBLISH_TEXTS } from './publish.ts';
import { TemplatesDialog, TemplatesPage } from './TemplatesPage.jsx';
import { AssignApartmentsDialog } from './AssignApartmentsDialog.jsx';
import { deleteDraftTexts, previousPublished } from './editor-flow.ts';
import { IMPORT_MAX_BYTES, IMPORT_MAX_FILES, IMPORT_TEXTS } from './import-texts.ts';
import { DeliveryBadge, KitStatusBadges } from '../KitStatusBadges.jsx';
import './templates.css';

/**
 * Раздел «Шаблоны» кабинета: список семейств (TemplatesPage) и редактор версии
 * (#/objects/{objectId}/templates/{templateId}, маршрут и href – из template_editor).
 * Действия редактора области templates (новая версия, удаление черновика, публикация, отчёт)
 * выполняются здесь через тот же applicationApi.
 */
export const EDITOR_ACTIONS = Object.freeze([
  'newVersion',
  'deleteDraft',
  'publish',
  'report',
  'assign',
]);
let reportCatalog = null;

/** Файл → { name, size, text } для проверки сервером; файл больше лимита не читается. */
async function fileForImport(file) {
  return {
    name: file.name,
    size: file.size,
    ...(file.size > IMPORT_MAX_BYTES ? {} : { text: await file.text() }),
  };
}

/** Блок «Основание выпуска и отчёт об изменениях» в режиме просмотра (renderTab 'versionReport'). */
function inlineReportRows(draft) {
  if (Array.isArray(draft.changeReport)) return reportRows(draft.changeReport);
  if (!draft.baseSnapshot) return null;
  return reportRows(configDiff((reportCatalog ||= catalogV812()), draft.baseSnapshot, draft));
}

function renderTab(tab, ctx) {
  if (tab !== 'versionReport') return defaultRenderTab(tab, ctx);
  const rows = inlineReportRows(ctx.draft);
  return rows ? <VersionReport rows={rows} /> : null;
}
const TOAST_MS = 5000;

// Сообщение, переживающее смену маршрута (кабинет перемонтирует раздел на hashchange).
let flash = '';

/**
 * @param {{ api: object, role: string, actorId: string, objectId: string, templateId?: string,
 *           listHash: string,
 *           registerLeaveGuard?: (guard: () => string|null) => () => void }} props
 */
export function TemplatesSection({
  api,
  role,
  actorId,
  objectId,
  templateId,
  listHash,
  registerLeaveGuard,
  onRefresh,
}) {
  const [toast, setToast] = useState(() => {
    const text = flash;
    flash = '';
    return text;
  });
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [publishDialog, setPublishDialog] = useState(null);
  const [report, setReport] = useState(null);
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [listEpoch, setListEpoch] = useState(0);
  const [importReview, setImportReview] = useState(null);
  const [applied, setApplied] = useState(null);
  const [assigning, setAssigning] = useState(null);
  const fileInput = useRef(null);
  const identity = { role, actorId, objectId };

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const openHref = (id) => templateEditorHref(objectId, id);

  async function editorAction({ type, templateId: id, dirty, draft }) {
    try {
      if (type === 'newVersion') {
        const list = await api.listTemplateFamilies(identity);
        const result = await api.createTemplateVersion({
          ...identity,
          templateId: id,
          expectedRevision: list.revision,
        });
        // Кнопка есть только в режиме просмотра (несохранённых правок нет) – обычный переход.
        if (result.openTemplateId && result.openTemplateId !== id)
          location.hash = openHref(result.openTemplateId);
        return;
      }
      if (type === 'publish') {
        // Редактор сохраняет несохранённые правки до вызова; проверяет сохранённый черновик сервер.
        const preview = await api.previewTemplatePublish({ ...identity, templateId: id });
        if (!preview.ok)
          return notifyFailure([preview.title, ...preview.errors].filter(Boolean).join('\n'));
        setPublishDialog({ ...preview, templateId: id, reason: '' });
        return;
      }
      if (type === 'report') return openReport(id, draft);
      if (type === 'assign') return setAssigning(id);
      if (type === 'deleteDraft') {
        const list = await api.listTemplateFamilies(identity);
        const found = previousPublished(list, id);
        if (!found.version) throw new Error('Шаблон не найден');
        // Решение откроется диалогом; переход выполнит confirmDelete.
        setDialog({ ...found, dirty, revision: list.revision });
      }
    } catch (failure) {
      notifyFailure(failure.message || 'Операция не выполнена');
    }
  }

  async function openReport(id, draft = null) {
    try {
      setReport(
        await api.getTemplateVersionReport({
          ...identity,
          templateId: id,
          ...(draft ? { draft } : {}),
        }),
      );
    } catch (failure) {
      notifyFailure(failure.message || 'Операция не выполнена');
    }
  }

  // proto importTemplates: выбор файлов; разбор и проверка – на сервере ЛК (previewTemplateImport).
  function startImport() {
    if (busy || !fileInput.current) return;
    fileInput.current.value = '';
    fileInput.current.click();
  }

  async function readImportFiles(event) {
    const files = [...(event.target.files || [])];
    if (!files.length) return;
    if (files.length > IMPORT_MAX_FILES) return notifyFailure(IMPORT_TEXTS.tooManyFiles);
    setBusy(true);
    try {
      const payload = await Promise.all(files.map(fileForImport));
      const preview = await api.previewTemplateImport({ ...identity, files: payload });
      setImportReview({
        ...preview,
        files: payload,
        selected: preview.items.filter((item) => item.ok).map((item) => item.index),
      });
    } catch (failure) {
      notifyFailure(failure.message || 'Операция не выполнена');
    } finally {
      setBusy(false);
    }
  }

  function toggleImport(index, checked) {
    setImportReview(
      (current) =>
        current && {
          ...current,
          selected: checked
            ? [...new Set([...current.selected, index])]
            : current.selected.filter((value) => value !== index),
        },
    );
  }

  async function confirmImport() {
    if (busy || !importReview) return;
    if (!importReview.selected.length) return notifyFailure(IMPORT_TEXTS.selectRequired);
    setBusy(true);
    try {
      const result = await api.commitTemplateImport({
        ...identity,
        files: importReview.files,
        selected: importReview.selected,
        expectedRevision: importReview.revision,
      });
      setImportReview(null);
      // Как commitImport 8.12: список шаблонов заново, поиск сброшен.
      setListEpoch((value) => value + 1);
      setToast(result.message);
    } catch (failure) {
      notifyFailure(failure.message || 'Операция не выполнена');
    } finally {
      setBusy(false);
    }
  }

  async function openApplied(id) {
    try {
      setApplied(await api.getTemplateAppliedApartments({ ...identity, templateId: id }));
    } catch (failure) {
      setApplied(null);
      notifyFailure(failure.message || 'Операция не выполнена');
    }
  }

  async function confirmPublish() {
    if (busy || !publishDialog?.ok) return;
    if (!publishDialog.reason.trim()) return notifyFailure(PUBLISH_TEXTS.reasonRequired);
    setBusy(true);
    try {
      const result = await api.publishTemplate({
        ...identity,
        templateId: publishDialog.templateId,
        reason: publishDialog.reason,
        expectedRevision: publishDialog.revision,
      });
      setPublishDialog(null);
      setToast(result.message);
      // Редактор перечитывает версию: она опубликована, режим – просмотр.
      setEditorEpoch((value) => value + 1);
    } catch (failure) {
      notifyFailure(failure.message || 'Операция не выполнена');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api.deleteTemplateVersion({
        ...identity,
        templateId: dialog.version.id,
        origin: 'editor',
        expectedRevision: dialog.revision,
      });
      flash = result.draftMessage || '';
      setDialog(null);
      // Черновик удалён: уход без вопроса о несохранённых изменениях (proto deleteDraft: dirty=false).
      leaveWithoutGuard(result.openTemplateId ? openHref(result.openTemplateId) : listHash);
    } catch (failure) {
      notifyFailure(failure.message || 'Операция не выполнена');
    } finally {
      setBusy(false);
    }
  }

  // Черновик удалён: редактор сначала размонтируется (снимая свой вопрос о несохранённых
  // изменениях), затем выполняется переход.
  const [pendingHash, setPendingHash] = useState(null);
  function leaveWithoutGuard(hash) {
    setPendingHash(hash);
  }
  useEffect(() => {
    if (pendingHash !== null) location.hash = pendingHash;
  }, [pendingHash]);

  return (
    <>
      {templateId && pendingHash === null ? (
        <TemplateEditorRoute
          key={editorEpoch}
          renderTab={renderTab}
          route={{ objectId, templateId }}
          application={api}
          actor={{ role, actorId }}
          showCrumbs={false}
          onAction={editorAction}
          availableActions={EDITOR_ACTIONS}
          registerLeaveGuard={registerLeaveGuard}
        />
      ) : templateId ? null : (
        <TemplatesPage
          api={api}
          role={role}
          actorId={actorId}
          objectId={objectId}
          onOpen={(id) => {
            location.hash = openHref(id);
          }}
          key={listEpoch}
          onRefresh={onRefresh}
          onReport={(id) => openReport(id)}
          onShowApplied={openApplied}
          onImport={startImport}
        />
      )}
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        multiple
        hidden
        aria-hidden="true"
        tabIndex={-1}
        data-testid="templates-import-input"
        onChange={readImportFiles}
      />
      {assigning && (
        <AssignApartmentsDialog
          api={api}
          identity={identity}
          templateId={assigning}
          onClose={() => setAssigning(null)}
          onDone={(message) => {
            setAssigning(null);
            setToast(message);
            // Квартиры версии изменились: шапка перечитывает capabilities.
            setEditorEpoch((value) => value + 1);
          }}
        />
      )}
      {importReview && (
        <TemplatesDialog
          id="templates-import"
          title={importReview.title}
          confirmLabel={importReview.submit}
          busy={busy}
          onClose={() => setImportReview(null)}
          onConfirm={confirmImport}
        >
          <BodyS as="p">{importReview.intro}</BodyS>
          <ul className="templates-import-list" aria-label="Файлы">
            {importReview.items.map((item) => (
              <li key={item.index} className="templates-import-row">
                <Checkbox
                  aria-label={IMPORT_TEXTS.checkbox(item.file)}
                  checked={importReview.selected.includes(item.index)}
                  disabled={!item.ok || busy}
                  onChange={(event) => toggleImport(item.index, event.target.checked)}
                />
                <div className="templates-import-file">
                  <BodyS as="div" className="templates-import-name">
                    {item.file}
                  </BodyS>
                  {item.ok ? (
                    <BodyS as="p">
                      {item.summary}
                      <br />
                      <BodyXS as="small">{item.counts}</BodyXS>
                    </BodyS>
                  ) : (
                    <BodyS as="p" className="templates-import-error">
                      {item.error}
                    </BodyS>
                  )}
                </div>
                <Badge size="s" view={item.ok ? 'positive' : 'negative'} text={item.badge} />
              </li>
            ))}
          </ul>
          <BodyS as="p" className="templates-muted">
            {importReview.notice}
          </BodyS>
        </TemplatesDialog>
      )}
      {applied && (
        <TemplatesDialog
          id="templates-applied"
          title={applied.title}
          wide
          onClose={() => setApplied(null)}
          onConfirm={() => setApplied(null)}
        >
          <BodyS as="p">{applied.intro}</BodyS>
          {applied.rows.length ? (
            <CabinetTable
              label={applied.title}
              data={applied.rows}
              columns={[
                { id: 'number', label: applied.columns[0] },
                {
                  id: 'kitLabel',
                  label: applied.columns[1],
                  renderCell: (_, row) => <KitStatusBadges row={row} />,
                },
                {
                  id: 'deliveryLabel',
                  label: applied.columns[2],
                  renderCell: (_, row) => <DeliveryBadge row={row} />,
                },
              ]}
            />
          ) : null}
        </TemplatesDialog>
      )}
      {dialog && (
        <TemplatesDialog
          id="templates-delete-draft"
          title="Удалить черновик"
          confirmLabel="Удалить черновик"
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={confirmDelete}
        >
          {deleteDraftTexts(dialog).map((text) => (
            <BodyS as="p" key={text}>
              {text}
            </BodyS>
          ))}
        </TemplatesDialog>
      )}
      {publishDialog && (
        <TemplatesDialog
          id="templates-publish"
          title={publishDialog.title}
          confirmLabel={publishDialog.submit}
          wide={Boolean(publishDialog.report)}
          busy={busy}
          onClose={() => setPublishDialog(null)}
          onConfirm={confirmPublish}
        >
          {publishDialog.report ? <VersionReport rows={publishDialog.report.rows} /> : null}
          <TextArea
            label={publishDialog.reasonLabel}
            labelPlacement="outer"
            aria-label={publishDialog.reasonLabel}
            maxLength={publishDialog.reasonMaxLength}
            rows={4}
            value={publishDialog.reason}
            onChange={(event) => {
              const reason = event.target.value;
              setPublishDialog((current) => current && { ...current, reason });
            }}
          />
          <BodyS as="p">{publishDialog.notice}</BodyS>
        </TemplatesDialog>
      )}
      {report && (
        <TemplatesDialog
          id="templates-report"
          title={report.title}
          wide
          onClose={() => setReport(null)}
          onConfirm={() => setReport(null)}
        >
          <VersionReport rows={report.rows} />
          <BodyS as="p">{report.reason}</BodyS>
        </TemplatesDialog>
      )}
      {toast && (
        <div className="templates-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </>
  );
}
