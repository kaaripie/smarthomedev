/**
 * Сеанс редактора шаблона: буфер черновика + вызовы API ЛК. Без React и DOM — тестируется в node.
 * Хук useTemplateEditor подписывается на изменения через subscribe().
 * Поведение — как в прототипе: изменения копятся в буфере (dirty), «Сохранить черновик» пишет
 * весь draft; добавление позиции сразу резервирует код на сервере.
 */
import { catalogV812 } from './catalog.ts';
import { validateNewPosition, materializePosition } from './compatibility.ts';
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
} from './draft-model.ts';
import { updateSetting } from './settings.ts';
import * as groups from './groups.ts';
import { validateTemplate } from './validate.ts';
import * as layout from './layout.ts';
import { EDITOR_LOCK_TEXT } from './editor-lock.ts';
import type { Catalog } from './catalog.ts';
import type { NewPositionInput } from './compatibility.ts';
import type { SettingValue, Template } from '../types/domain.ts';
import type { TemplateEditorView } from '../api/types/index.ts';
import type { createTemplateEditorApi } from './api.ts';

/** Транспорт сеанса: createTemplateEditorApi или createTemplateEditorApplicationClient. */
export type TemplateEditorSessionApi = Pick<
  ReturnType<typeof createTemplateEditorApi>,
  | 'getTemplateEditor'
  | 'reservePositionCode'
  | 'saveDraft'
  | 'openTemplateEditor'
  | 'releaseTemplateEditor'
>;

/** Тост сеанса: текст, номер показа и вид (positive | negative). */
export interface EditorToast {
  text: string;
  id: number;
  view: string;
}

/** Состояние сеанса редактора (подписчики получают его целиком). */
export interface EditorSessionState {
  status: 'loading' | 'ready' | 'error';
  error: unknown;
  view: TemplateEditorView | null;
  draft: Template | null;
  dirty: boolean;
  selected: string;
  busy: boolean;
  toast: EditorToast | null;
}

export interface EditorSessionOptions {
  api: TemplateEditorSessionApi;
  objectId: string;
  templateId: string;
  catalog?: Catalog;
  scenariosUsing?: (t: Template, code: string) => Array<{ name: string }>;
  hasScenarioHint?: (draft: Template) => boolean;
  scenarioErrors?: (t: Template) => string[];
}

type PinnedTemplate = Parameters<typeof layout.addDevicePin>[0];
type DeletePlan = ReturnType<typeof planDeletePosition>;

/** Префикс выделения группы в структуре: selected = 'group:' + id. */
export const GROUP_SELECTION = 'group:';

export function createEditorSession({
  api,
  objectId,
  templateId,
  catalog = catalogV812(),
  scenariosUsing = () => [],
  hasScenarioHint = () => false,
  scenarioErrors = () => [],
}: EditorSessionOptions) {
  const cat = catalog;
  let state: EditorSessionState = {
    status: 'loading',
    error: null,
    view: null,
    draft: null,
    dirty: false,
    selected: '',
    busy: false,
    toast: null,
  };
  let toastSeq = 0;
  const listeners = new Set<(state: EditorSessionState) => void>();
  // До load() draft и view = null; правки и команды вызываются после загрузки (UI их не
  // показывает раньше), поэтому draft()/view() приводят тип без проверки — как в прототипе.
  const draft = () => state.draft as Template;
  const pinned = () => state.draft as PinnedTemplate;
  const loaded = () => state.view as TemplateEditorView;
  const set = (patch: Partial<EditorSessionState>) => {
    state = { ...state, ...patch };
    for (const fn of listeners) fn(state);
  };
  const toast = (text: string | undefined, view = 'positive') =>
    text ? { text, id: ++toastSeq, view } : state.toast;
  const editable = () => state.view?.mode === 'edit';
  const edit = (next: Template, extra: Partial<EditorSessionState> = {}) =>
    set({ draft: next, dirty: true, ...extra });
  // Р-133: слой размещения правится только в черновике (редакций опубликованной версии нет).
  const layoutEditable = () => editable();
  const editLayout = (next: Template) => {
    if (!layoutEditable() || next === state.draft) return;
    if (JSON.stringify(next) !== JSON.stringify(state.draft)) edit(next);
  };
  const say = (text: string, view = 'negative') => set({ toast: toast(text, view) });

  const session = {
    get state() {
      return state;
    },
    catalog: cat,
    subscribe(fn: (state: EditorSessionState) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    nextId(prefix: string) {
      return nextDraftId(draft(), prefix, state.view?.idSeed || 0);
    },

    async load() {
      set({ status: 'loading', error: null });
      try {
        // Р-133: открытие берёт блокировку черновика (или показывает «Редактирует <ФИО>»).
        const view = await api.openTemplateEditor({ objectId, templateId });
        const opened = openDraft(cat, view.template);
        set({ status: 'ready', view, ...opened });
      } catch (error) {
        set({ status: 'error', error });
      }
    },

    /** Тост от UI (проверки диалога «Добавить устройство»). */
    toast(text: string) {
      set({ toast: toast(text) });
    },

    select(key: string) {
      set({ selected: key });
    },

    /** Общая точка замены draft для вкладок других областей (scenarios). */
    replaceDraft(next: Template) {
      if (editable()) edit(next);
    },

    addRoom(name: string) {
      if (!editable()) return { ok: false };
      const r = addRoom(draft(), name, session.nextId('room'));
      if (r.ok) edit(r.draft, { toast: toast(r.message) });
      else set({ toast: toast(r.message, 'negative') });
      return r;
    },

    renameRoom(id: string, name: string) {
      if (!editable()) return { ok: false };
      const r = renameRoom(draft(), id, name);
      if (!r.ok) set({ toast: toast(r.message, 'negative') });
      else if (!r.noop) edit(r.draft);
      return r;
    },

    removeRoom(id: string) {
      if (!editable()) return { ok: false };
      const r = removeRoom(draft(), id);
      const gone = (r as { dissolved?: string[] }).dissolved || [];
      if (!r.noop)
        edit(
          r.draft,
          gone.length ? { toast: toast(gone.map(groups.GROUP_TEXT.dissolved).join('. ')) } : {},
        );
      return r;
    },

    // ---------- Группы устройств (groups.ts) ----------
    /** «Сохранить» в модалке «Добавить группу»: выделяется новая группа. */
    createGroup(input: { name?: unknown; room?: string; members?: string[] }) {
      if (!editable()) return { ok: false };
      const r = groups.createGroup(cat, draft(), input, session.nextId('grp'));
      if (r.ok) edit(r.draft, { selected: GROUP_SELECTION + r.group.id, toast: toast(r.message) });
      else say(r.message);
      return r;
    },
    updateGroup(id: string, patch: { name?: unknown; room?: string }) {
      if (!editable()) return { ok: false };
      const r = groups.updateGroup(cat, draft(), id, patch);
      if (!r.ok) {
        if (r.message) say(r.message);
      } else if (!r.noop) edit(r.draft);
      return r;
    },
    dissolveGroup(id: string) {
      if (!editable()) return { ok: false };
      const g = groups.groupById(draft(), id);
      const r = groups.dissolveGroup(draft(), id);
      if (r.ok)
        edit(r.draft, { selected: g?.members[0] || state.selected, toast: toast(r.message) });
      return r;
    },
    removeFromGroup(key: string) {
      if (!editable()) return { ok: false };
      const r = groups.removeFromGroup(draft(), key);
      if (r.ok) edit(r.draft, { toast: toast(r.message) });
      return r;
    },

    updateLogical(key: string, patch: { name?: unknown; room?: string }) {
      if (!editable()) return;
      const next = updateLogical(cat, draft(), key, patch);
      if (JSON.stringify(next) !== JSON.stringify(state.draft)) edit(next);
    },

    changeModel(code: string, modelId: string) {
      if (!editable()) return { ok: false };
      const r = changeModel(cat, draft(), code, modelId);
      if (r.ok) edit(r.draft, { toast: toast(r.message) });
      else set({ toast: toast(r.message, 'negative') });
      return r;
    },

    changeParent(code: string, headCode: string) {
      if (!editable()) return { ok: false };
      const r = changeParent(cat, draft(), code, headCode, hasScenarioHint);
      if (!r.ok) set({ toast: toast(r.message, 'negative') });
      else if (!(r as { noop?: boolean }).noop) edit(r.draft, { toast: toast(r.message) });
      return r;
    },

    /**
     * «Применить к черновику» (applyDevice): буфер не меняется, только проверка и тост.
     * Полный validateTemplate без сценариев — первой ошибкой; затем со сценариями — подсказка.
     */
    apply() {
      if (!editable()) return { ok: false };
      const issues = validateTemplate(cat, { ...draft(), scenarios: [] });
      if (issues.length) {
        say(issues[0]);
        return { ok: false, message: issues[0] };
      }
      const all = validateTemplate(cat, draft(), { scenarioErrors });
      const text = all.length ? DRAFT_TEXT.appliedCheckScenarios : DRAFT_TEXT.applied;
      say(text, all.length ? 'negative' : 'positive');
      return { ok: true, message: text };
    },

    /** Вкладка «Индивидуальные настройки»: { apply?, value? } для настройки канала key. */
    updateSetting(
      key: string,
      settingKey: string,
      patch: { apply?: boolean; value?: SettingValue },
    ) {
      if (!editable()) return;
      const next = updateSetting(cat, draft(), key, settingKey, patch);
      if (next !== state.draft) edit(next);
    },

    // ---------- Размещение ----------
    addDevicePin(code: string) {
      editLayout(layout.addDevicePin(pinned(), code));
    },
    addRoomPin(id: string) {
      if (!layoutEditable()) return;
      const r = layout.addRoomPin(pinned(), id);
      if (r.message) say(r.message);
      else editLayout(r.draft);
    },
    movePin(index: number, x: number, y: number) {
      editLayout(layout.movePin(pinned(), index, x, y));
    },
    nudgePin(index: number, key: string) {
      editLayout(layout.nudgePin(pinned(), index, key));
    },
    setPinSize(size: string) {
      editLayout(layout.setPinSize(pinned(), size));
    },
    addPinNote(code: string) {
      editLayout(layout.addPinNote(pinned(), code));
    },
    setPinNote(code: string, value: unknown) {
      editLayout(layout.setPinNote(pinned(), code, value));
    },
    /** Текст подтверждения (для непустого комментария) или null — UI спрашивает до remove. */
    removePinNoteConfirm(code: string) {
      return layout.removePinNoteConfirm(pinned(), code);
    },
    removePinNote(code: string) {
      editLayout(layout.removePinNote(pinned(), code));
    },
    /** Файл плана уже проверен planFileIssue и прочитан в data URL. */
    setPlanImage(dataUrl: string) {
      editLayout(layout.setPlanImage(pinned(), dataUrl));
    },
    planFile(file: Parameters<typeof layout.planFileIssue>[0]) {
      const issue = layout.planFileIssue(file);
      if (issue?.message) say(issue.message);
      return !issue;
    },

    /** Шаг 1 удаления: запреты или текст подтверждения. Шаг 2 — confirmDelete(plan). */
    planDelete(code: string) {
      if (!editable()) return { ok: false };
      const r = planDeletePosition(cat, draft(), code, scenariosUsing);
      if (!r.ok) set({ toast: toast(r.message, 'negative') });
      return r;
    },
    confirmDelete(plan: DeletePlan | null | undefined) {
      if (!editable() || !plan?.ok) return;
      const { draft: next, selected, message, dissolved } = plan.apply();
      const text = [message, ...dissolved.map(groups.GROUP_TEXT.dissolvedLast)].join('. ');
      edit(next, { selected, toast: toast(text) });
    },

    /**
     * «Добавить устройство»: проверка в буфере → резерв кода на сервере → позиция в буфер.
     * → { ok:false, message } | { ok:true, code }
     */
    async addPosition(input: NewPositionInput) {
      if (!editable()) return { ok: false };
      const checked = validateNewPosition(cat, draft(), input);
      if (!checked.ok) {
        set({ toast: toast(checked.message, 'negative') });
        return checked;
      }
      set({ busy: true });
      try {
        const { code, positionId } = await api.reservePositionCode({
          objectId,
          templateId,
          typeKey: input.type,
        });
        const done = materializePosition(cat, draft(), checked.draftPosition, code, positionId);
        edit(done.template, {
          selected: done.selected,
          busy: false,
          toast: toast(done.message),
        });
        return { ok: true, code };
      } catch (caught) {
        const error = caught as Error;
        set({ busy: false, toast: toast(error.message, 'negative') });
        await lockLost(error);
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
      const sent = draft();
      try {
        const view = await api.saveDraft({ objectId, templateId, template: sent });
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
      } catch (caught) {
        const error = caught as Error;
        set({ busy: false, toast: toast(error.message, 'negative') });
        await lockLost(error);
        return { ok: false, error };
      }
    },

    // ---------- Р-133: блокировка редактора ----------
    /** Пульс открытого редактора: продлевает свою блокировку; чужую – не трогает. */
    async heartbeat() {
      if (state.status !== 'ready' || state.busy) return;
      try {
        const view = await api.openTemplateEditor({ objectId, templateId, renew: true });
        // Режим поменялся (блокировку сняли или она освободилась) – открыть заново.
        if (view.mode !== loaded().mode) set({ view, ...openDraft(cat, view.template) });
        else set({ view: { ...loaded(), lock: view.lock, capabilities: view.capabilities } });
      } catch {
        // Пульс не мешает работе: ошибка сети проявится при сохранении.
      }
    },
    /** Выход из редактора: своя блокировка снимается (ошибки не показываются). */
    async release() {
      if (!state.view?.lock?.own) return;
      try {
        await api.releaseTemplateEditor({ objectId, templateId });
      } catch {
        // Не снялась – снимет таймаут.
      }
    },
    /** Администратор снимает чужую блокировку вручную. */
    async releaseLock() {
      if (!state.view?.capabilities?.releaseLock || state.busy) return { ok: false };
      set({ busy: true });
      try {
        const view = await api.releaseTemplateEditor({ objectId, templateId });
        set({ view, busy: false, toast: toast(EDITOR_LOCK_TEXT.released) });
        return { ok: true };
      } catch (caught) {
        const error = caught as Error;
        set({ busy: false, toast: toast(error.message, 'negative') });
        return { ok: false, error };
      }
    },
  };
  /** Блокировку перехватили (таймаут): черновик открывается заново только на чтение. */
  async function lockLost(error: unknown) {
    if ((error as { reason?: string } | null)?.reason !== 'TEMPLATE_LOCKED') return;
    try {
      const view = await api.getTemplateEditor({ objectId, templateId });
      set({ view, ...openDraft(cat, view.template) });
    } catch {
      // Остаёмся в текущем состоянии: тост с причиной уже показан.
    }
  }
  return session;
}
