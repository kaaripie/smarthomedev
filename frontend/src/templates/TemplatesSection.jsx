import React, { useEffect, useRef, useState } from 'react';
import { Badge, BodyS, BodyXS, Button, Checkbox, H5, TextArea } from '@salutejs/sdds-serv';
import {
  defaultRenderTab,
  TemplateEditorRoute,
  templateEditorHref,
} from '../template_editor/TemplateEditorRoute.jsx';
import { catalogV812 } from '../template_editor/catalog.mjs';
import { VersionReport } from './VersionReport.jsx';
import { configDiff, reportRows } from './report.mjs';
import { PUBLISH_TEXTS } from './publish.mjs';
import { DECISION_TEXTS } from './decisions.mjs';
import { TemplatesDialog, TemplatesPage } from './TemplatesPage.jsx';
import { deleteDraftTexts, previousPublished } from './editor-flow.mjs';
import { IMPORT_MAX_BYTES, IMPORT_MAX_FILES, IMPORT_TEXTS } from './import-texts.mjs';
import './templates.css';

/**
 * Раздел «Шаблоны» кабинета: список семейств (TemplatesPage) и редактор версии
 * (#/objects/{objectId}/templates/{templateId}, маршрут и href – из template_editor).
 * Действия редактора области templates (новая версия, удаление черновика, публикация, отчёт)
 * выполняются здесь через тот же applicationApi. Правка размещения – встроенный режим редактора.
 */
export const EDITOR_ACTIONS = Object.freeze([
  'newVersion',
  'deleteDraft',
  'publish',
  'report',
  'decisions',
]);
let reportCatalog = null;
const kitViews = { packed: 'positive', pause: 'warning', design: 'warning' };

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
  const [decisions, setDecisions] = useState(null);
  const [keep, setKeep] = useState(null);
  const [listEpoch, setListEpoch] = useState(0);
  const [importReview, setImportReview] = useState(null);
  const [applied, setApplied] = useState(null);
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
        setPublishDialog({ ...preview, templateId: id, reason: '' });
        return;
      }
      if (type === 'report') return openReport(id, draft);
      if (type === 'decisions') return openDecisions(id);
      if (type === 'deleteDraft') {
        const list = await api.listTemplateFamilies(identity);
        const found = previousPublished(list, id);
        if (!found.version) throw new Error('Шаблон не найден');
        // Решение откроется диалогом; переход выполнит confirmDelete.
        setDialog({ ...found, dirty, revision: list.revision });
      }
    } catch (failure) {
      setToast(failure.message || 'Операция не выполнена');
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
      setToast(failure.message || 'Операция не выполнена');
    }
  }

  async function openDecisions(id) {
    try {
      setDecisions(await api.getTemplateVersionDecisions({ ...identity, templateId: id }));
    } catch (failure) {
      setDecisions(null);
      setToast(failure.message || 'Операция не выполнена');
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
    if (files.length > IMPORT_MAX_FILES) return setToast(IMPORT_TEXTS.tooManyFiles);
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
      setToast(failure.message || 'Операция не выполнена');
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
    if (!importReview.selected.length) return setToast(IMPORT_TEXTS.selectRequired);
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
      setToast(failure.message || 'Операция не выполнена');
    } finally {
      setBusy(false);
    }
  }

  async function openApplied(id) {
    try {
      setApplied(await api.getTemplateAppliedApartments({ ...identity, templateId: id }));
    } catch (failure) {
      setApplied(null);
      setToast(failure.message || 'Операция не выполнена');
    }
  }

  async function decide(row, choice, reason = '') {
    if (busy) return;
    setBusy(true);
    try {
      await api.decideTemplateVersion({
        ...identity,
        rowId: row.id,
        targetId: decisions.templateId,
        choice,
        reason,
        expectedRevision: decisions.revision,
      });
      setKeep(null);
      setListEpoch((value) => value + 1);
      // Открыт из редактора: шапка перечитывает capabilities (кнопка исчезает, когда решать нечего).
      if (templateId) setEditorEpoch((value) => value + 1);
    } catch (failure) {
      setToast(failure.message || 'Операция не выполнена');
    } finally {
      setBusy(false);
    }
    // Как в 8.12: после решения список открывается заново с актуальными квартирами.
    await openDecisions(decisions.templateId);
  }

  async function confirmPublish() {
    if (busy || !publishDialog?.ok) return;
    if (!publishDialog.reason.trim()) return setToast(PUBLISH_TEXTS.reasonRequired);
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
      setToast(failure.message || 'Операция не выполнена');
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
      setToast(failure.message || 'Операция не выполнена');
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
          onDecisions={openDecisions}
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
      {importReview && (
        <TemplatesDialog
          id="templates-import"
          title={importReview.title}
          confirmLabel={importReview.submit}
          confirmView="accent"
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
            <div className="templates-report-scroll templates-report">
              <table>
                <thead>
                  <tr>
                    {applied.columns.map((name) => (
                      <th key={name} scope="col">
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {applied.rows.map((row) => (
                    <tr key={row.id}>
                      <td>{row.number}</td>
                      <td>
                        <Badge
                          size="s"
                          view={kitViews[row.kitKey] || 'default'}
                          text={row.kitLabel}
                        />
                      </td>
                      <td>
                        <Badge
                          size="s"
                          view={row.delivery === 'resident' ? 'positive' : 'default'}
                          text={row.deliveryLabel}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
      {publishDialog && !publishDialog.ok && (
        <TemplatesDialog
          id="templates-publish-check"
          title={publishDialog.title}
          onClose={() => setPublishDialog(null)}
          onConfirm={() => setPublishDialog(null)}
        >
          {publishDialog.errors.map((text) => (
            <BodyS as="p" key={text}>
              {text}
            </BodyS>
          ))}
        </TemplatesDialog>
      )}
      {publishDialog?.ok && (
        <TemplatesDialog
          id="templates-publish"
          title={publishDialog.title}
          confirmLabel={publishDialog.submit}
          confirmView="accent"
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
      {decisions && !keep && (
        <TemplatesDialog
          id="templates-decisions"
          title={decisions.title}
          wide
          onClose={() => setDecisions(null)}
          onConfirm={() => setDecisions(null)}
        >
          <BodyS as="p">{decisions.intro}</BodyS>
          {decisions.rows.length ? (
            <div className="templates-report-scroll templates-report">
              <table>
                <thead>
                  <tr>
                    {DECISION_TEXTS.columns.map((name) => (
                      <th key={name} scope="col">
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {decisions.rows.map((row) => (
                    <tr key={row.id}>
                      <td>{row.number}</td>
                      <td>{'v' + row.version}</td>
                      <td>{row.state}</td>
                      <td>
                        <div className="templates-decision-actions">
                          <Button
                            size="s"
                            view="accent"
                            text={DECISION_TEXTS.apply}
                            disabled={busy}
                            onClick={() => decide(row, 'apply')}
                          />
                          <Button
                            size="s"
                            view="secondary"
                            text={DECISION_TEXTS.keep}
                            disabled={busy}
                            onClick={() => setKeep({ row, reason: '' })}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div>
              <H5 as="h3">{DECISION_TEXTS.emptyTitle}</H5>
              <BodyS as="p">{DECISION_TEXTS.emptyText}</BodyS>
            </div>
          )}
        </TemplatesDialog>
      )}
      {decisions && keep && (
        <TemplatesDialog
          id="templates-keep-version"
          title={DECISION_TEXTS.keepTitle(keep.row.number)}
          confirmLabel={DECISION_TEXTS.keep}
          busy={busy}
          onClose={() => setKeep(null)}
          onConfirm={() => {
            if (!keep.reason.trim()) return setToast(DECISION_TEXTS.reasonRequired);
            decide(keep.row, 'keep', keep.reason.trim());
          }}
        >
          <BodyS as="p">{DECISION_TEXTS.keepText(keep.row.keepVersion, decisions.version)}</BodyS>
          <TextArea
            label={DECISION_TEXTS.keepReason}
            labelPlacement="outer"
            aria-label={DECISION_TEXTS.keepReason}
            maxLength={4000}
            rows={4}
            value={keep.reason}
            onChange={(event) => {
              const reason = event.target.value;
              setKeep((current) => current && { ...current, reason });
            }}
          />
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
