/**
 * Сеанс редактора шаблона: буфер черновика + вызовы API ЛК. Без React и DOM — тестируется в node.
 * Хук useTemplateEditor подписывается на изменения через subscribe().
 * Поведение — как в прототипе: изменения копятся в буфере (dirty), «Сохранить черновик» пишет
 * весь draft; добавление позиции сразу резервирует код на сервере.
 */
import { catalogV812 } from './catalog.mjs';
import { validateNewPosition, materializePosition } from './compatibility.mjs';
import {
  DRAFT_TEXT,
  openDraft,
  addRoom,
  renameRoom,
  removeRoom,
  updateLogical,
  changeModel,
  changeParent,
  planDeletePosition,
  nextDraftId,
} from './draft-model.mjs';
import { updateSetting } from './settings.mjs';
import { validateTemplate } from './validate.mjs';
import * as layout from './layout.mjs';

/**
 * @param {{ api: ReturnType<import('./api.mjs').createTemplateEditorApi>, objectId: string,
 *           templateId: string, catalog?: object, scenariosUsing?: Function,
 *           hasScenarioHint?: Function }} options
 */
export function createEditorSession({
  api,
  objectId,
  templateId,
  catalog = catalogV812(),
  scenariosUsing = () => [],
  hasScenarioHint = () => false,
  scenarioErrors = () => [],
}) {
  const cat = catalog;
  let state = {
    status: 'loading',
    error: null,
    view: null,
    draft: null,
    dirty: false,
    selected: '',
    busy: false,
    toast: null,
    // Режим «Правка размещения» опубликованной версии (editorRevision прототипа).
    revisionMode: false,
  };
  let toastSeq = 0;
  const listeners = new Set();
  const set = (patch) => {
    state = { ...state, ...patch };
    for (const fn of listeners) fn(state);
  };
  const toast = (text, view = 'positive') => (text ? { text, id: ++toastSeq, view } : state.toast);
  const editable = () => state.view?.mode === 'edit';
  const edit = (draft, extra = {}) => set({ draft, dirty: true, ...extra });
  // Слой размещения правится в черновике и в режиме редакции опубликованной версии.
  const layoutEditable = () => editable() || state.revisionMode;
  const editLayout = (next) => {
    if (!layoutEditable() || next === state.draft) return;
    if (JSON.stringify(next) !== JSON.stringify(state.draft)) edit(next);
  };
  const say = (text, view = 'negative') => set({ toast: toast(text, view) });

  const session = {
    get state() {
      return state;
    },
    catalog: cat,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    nextId(prefix) {
      return nextDraftId(state.draft, prefix, state.view?.idSeed || 0);
    },

    async load() {
      set({ status: 'loading', error: null });
      try {
        const view = await api.getTemplateEditor({ objectId, templateId });
        const opened = openDraft(cat, view.template);
        set({ status: 'ready', view, ...opened });
      } catch (error) {
        set({ status: 'error', error });
      }
    },

    /** Тост от UI (проверки диалога «Добавить устройство»). */
    toast(text) {
      set({ toast: toast(text) });
    },

    select(key) {
      set({ selected: key });
    },

    /** Общая точка замены draft для вкладок других областей (scenarios). */
    replaceDraft(next) {
      if (editable()) edit(next);
    },

    addRoom(name) {
      if (!editable()) return { ok: false };
      const r = addRoom(state.draft, name, session.nextId('room'));
      if (r.ok) edit(r.draft, { toast: toast(r.message) });
      else set({ toast: toast(r.message, 'negative') });
      return r;
    },

    renameRoom(id, name) {
      if (!editable()) return { ok: false };
      const r = renameRoom(state.draft, id, name);
      if (!r.ok) set({ toast: toast(r.message, 'negative') });
      else if (!r.noop) edit(r.draft);
      return r;
    },

    removeRoom(id) {
      if (!editable()) return { ok: false };
      const r = removeRoom(state.draft, id);
      if (!r.noop) edit(r.draft);
      return r;
    },

    updateLogical(key, patch) {
      if (!editable()) return;
      const next = updateLogical(cat, state.draft, key, patch);
      if (JSON.stringify(next) !== JSON.stringify(state.draft)) edit(next);
    },

    changeModel(code, modelId) {
      if (!editable()) return { ok: false };
      const r = changeModel(cat, state.draft, code, modelId);
      if (r.ok) edit(r.draft, { toast: toast(r.message) });
      else set({ toast: toast(r.message, 'negative') });
      return r;
    },

    changeParent(code, headCode) {
      if (!editable()) return { ok: false };
      const r = changeParent(cat, state.draft, code, headCode, hasScenarioHint);
      if (!r.ok) set({ toast: toast(r.message, 'negative') });
      else if (!r.noop) edit(r.draft, { toast: toast(r.message) });
      return r;
    },

    /**
     * «Применить к черновику» (applyDevice): буфер не меняется, только проверка и тост.
     * Полный validateTemplate без сценариев — первой ошибкой; затем со сценариями — подсказка.
     */
    apply() {
      if (!editable()) return { ok: false };
      const issues = validateTemplate(cat, { ...state.draft, scenarios: [] });
      if (issues.length) {
        say(issues[0]);
        return { ok: false, message: issues[0] };
      }
      const all = validateTemplate(cat, state.draft, { scenarioErrors });
      const text = all.length ? DRAFT_TEXT.appliedCheckScenarios : DRAFT_TEXT.applied;
      say(text, all.length ? 'negative' : 'positive');
      return { ok: true, message: text };
    },

    /** Вкладка «Индивидуальные настройки»: { apply?, value? } для настройки канала key. */
    updateSetting(key, settingKey, patch) {
      if (!editable()) return;
      const next = updateSetting(cat, state.draft, key, settingKey, patch);
      if (next !== state.draft) edit(next);
    },

    // ---------- Размещение ----------
    addDevicePin(code) {
      editLayout(layout.addDevicePin(state.draft, code));
    },
    addRoomPin(id) {
      if (!layoutEditable()) return;
      const r = layout.addRoomPin(state.draft, id);
      if (r.message) say(r.message);
      else editLayout(r.draft);
    },
    movePin(index, x, y) {
      editLayout(layout.movePin(state.draft, index, x, y));
    },
    nudgePin(index, key) {
      editLayout(layout.nudgePin(state.draft, index, key));
    },
    setPinSize(size) {
      editLayout(layout.setPinSize(state.draft, size));
    },
    addPinNote(code) {
      editLayout(layout.addPinNote(state.draft, code));
    },
    setPinNote(code, value) {
      editLayout(layout.setPinNote(state.draft, code, value));
    },
    /** Текст подтверждения (для непустого комментария) или null — UI спрашивает до remove. */
    removePinNoteConfirm(code) {
      return layout.removePinNoteConfirm(state.draft, code);
    },
    removePinNote(code) {
      editLayout(layout.removePinNote(state.draft, code));
    },
    /** Файл плана уже проверен planFileIssue и прочитан в data URL. */
    setPlanImage(dataUrl) {
      editLayout(layout.setPlanImage(state.draft, dataUrl));
    },
    planFile(file) {
      const issue = layout.planFileIssue(file);
      if (issue?.message) say(issue.message);
      return !issue;
    },

    // ---------- Редакция размещения опубликованной версии ----------
    startLayoutRevision() {
      if (!state.view?.capabilities?.layoutRevision) {
        say(layout.LAYOUT_TEXT.revForbidden);
        return { ok: false };
      }
      const draft = openDraft(cat, state.view.template).draft;
      delete draft.revision;
      set({ revisionMode: true, draft, dirty: false });
      return { ok: true };
    },
    /** null — можно выйти; иначе текст подтверждения «Отменить правку размещения? …». */
    cancelLayoutRevisionConfirm() {
      return state.revisionMode && state.dirty ? layout.LAYOUT_TEXT.revCancelConfirm : null;
    },
    cancelLayoutRevision() {
      if (!state.revisionMode) return;
      set({ revisionMode: false, draft: openDraft(cat, state.view.template).draft, dirty: false });
    },
    /** «Опубликовать редакцию»: локальные запреты прототипа, затем предпросмотр сервера. */
    async previewLayoutRevision() {
      if (!state.revisionMode || state.busy) return { ok: false };
      const draft = layout.stripEmptyPinNotes(state.draft);
      const base = state.view.template;
      if (layout.nonLayout(draft) !== layout.nonLayout(openDraft(cat, base).draft)) {
        say(layout.LAYOUT_TEXT.revNotOnlyLayout);
        return { ok: false };
      }
      if (!layout.layoutDiffList(base, draft).length) {
        say(layout.LAYOUT_TEXT.revNoChanges);
        return { ok: false };
      }
      set({ busy: true });
      try {
        const preview = await api.previewLayoutRevision({ objectId, templateId, template: draft });
        set({ busy: false });
        return { ok: true, preview };
      } catch (error) {
        set({ busy: false, toast: toast(error.message, 'negative') });
        return { ok: false, error };
      }
    },
    async publishLayoutRevision(reason) {
      if (!state.revisionMode || state.busy) return { ok: false };
      if (!String(reason || '').trim()) {
        say(layout.LAYOUT_TEXT.revReasonRequired);
        return { ok: false };
      }
      set({ busy: true });
      try {
        const out = await api.publishLayoutRevision({
          objectId,
          templateId,
          template: layout.stripEmptyPinNotes(state.draft),
          reason: String(reason).trim(),
          expectedRevision: state.view.revision,
        });
        const view = { ...out };
        const message = view.message;
        delete view.result;
        delete view.message;
        set({
          view,
          draft: openDraft(cat, view.template).draft,
          revisionMode: false,
          dirty: false,
          busy: false,
          toast: toast(message),
        });
        return { ok: true, result: out.result };
      } catch (error) {
        set({ busy: false, toast: toast(error.message, 'negative') });
        return { ok: false, error };
      }
    },

    /** Шаг 1 удаления: запреты или текст подтверждения. Шаг 2 — confirmDelete(plan). */
    planDelete(code) {
      if (!editable()) return { ok: false };
      const r = planDeletePosition(cat, state.draft, code, scenariosUsing);
      if (!r.ok) set({ toast: toast(r.message, 'negative') });
      return r;
    },
    confirmDelete(plan) {
      if (!editable() || !plan?.ok) return;
      const { draft, selected, message } = plan.apply();
      edit(draft, { selected, toast: toast(message) });
    },

    /**
     * «Добавить устройство»: проверка в буфере → резерв кода на сервере → позиция в буфер.
     * → { ok:false, message } | { ok:true, code }
     */
    async addPosition(input) {
      if (!editable()) return { ok: false };
      const checked = validateNewPosition(cat, state.draft, input);
      if (!checked.ok) {
        set({ toast: toast(checked.message, 'negative') });
        return checked;
      }
      set({ busy: true });
      try {
        const { code, positionId, revision } = await api.reservePositionCode({
          objectId,
          templateId,
          typeKey: input.type,
        });
        const done = materializePosition(cat, state.draft, checked.draftPosition, code, positionId);
        // Общая ревизия: принимаем только «свой» шаг (+1), иначе сохранение честно получит конфликт.
        const view =
          Number.isInteger(revision) && revision === state.view.revision + 1
            ? { ...state.view, revision }
            : state.view;
        edit(done.template, {
          view,
          selected: done.selected,
          busy: false,
          toast: toast(done.message),
        });
        return { ok: true, code };
      } catch (error) {
        set({ busy: false, toast: toast(error.message, 'negative') });
        return { ok: false, message: error.message, error };
      }
    },

    async preparePublish() {
      if (!editable() || state.busy) return false;
      if (!state.dirty) return true;
      const saved = await session.save();
      return saved.ok && !state.dirty;
    },

    async save() {
      if (!editable() || state.busy) return { ok: false };
      set({ busy: true });
      const sent = state.draft;
      try {
        const view = await api.saveDraft({
          objectId,
          templateId,
          template: sent,
          expectedRevision: state.view.revision,
        });
        const selected = state.selected;
        if (state.draft !== sent) {
          // Пока шёл запрос, черновик изменили (например, выбрали файл плана): сохранённое
          // принимается, а более поздние правки не затираются ответом и остаются несохранёнными.
          set({
            view,
            dirty: true,
            busy: false,
            selected,
            toast: toast('Новые изменения ещё не сохранены', 'negative'),
          });
          return { ok: true };
        }
        set({
          view,
          draft: openDraft(cat, view.template).draft,
          dirty: false,
          busy: false,
          selected,
          toast: toast(DRAFT_TEXT.saved),
        });
        return { ok: true };
      } catch (error) {
        set({ busy: false, toast: toast(error.message, 'negative') });
        return { ok: false, error };
      }
    },
  };
  return session;
}
