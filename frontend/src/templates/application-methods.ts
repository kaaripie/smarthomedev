/**
 * Операции области «Шаблоны» в форме существующего applicationApi:
 *  - демо: createTemplateMethods({ read, save, ApiError, now }) подмешивается в createDemoApi,
 *    как createVersionDecisionMethods / createShipmentMethods;
 *  - HTTP: templateApplicationRoutes добавляются в applicationRoutes (POST, role/actorId
 *    HTTP-клиент вырезает, сервер берёт актора из сессии).
 * Вход каждой операции: { role, actorId, objectId, ... }; команды – с expectedRevision.
 * Актор: resolveActor(input, view) от оболочки (авторитетная сессия) или state.people; без fallback.
 */
import type {
  ActorInput,
  ActorView,
  CabinetState,
  Person,
  ResolveActor,
  Role,
  StoreDeps,
} from '../types/domain.ts';
import type { TemplatesCommandContext, TemplatesState } from './read-model.ts';
import { dismissLayoutNote, layoutNoticeScope } from './layout-notices.ts';
import { roles as roleLabels } from '../domain.ts';
import {
  createTemplate,
  createTemplateVersion,
  deleteTemplateFamily,
  archiveTemplateFamily,
  restoreTemplateFamily,
  deleteTemplateVersion,
  duplicateTemplateFamily,
  renameTemplateFamily,
} from './commands.ts';
import {
  buildTemplateFamilyList,
  resolveTemplatesWriteScope,
  TemplatesError,
} from './read-model.ts';
import { templateVersionDecisions } from './decisions.ts';
import {
  commitTemplateImport,
  previewTemplateImport,
  templateAppliedApartments,
} from './import.ts';
import { previewTemplatePublish, publishTemplate, templateVersionReport } from './publish.ts';
import type { TemplateVersionInput } from './publish.ts';

export { templateApplicationRoutes } from './routes.ts';

export const REVISION_CONFLICT_TEXT = 'Данные изменились. Обновите список и повторите действие.';

/** Представление состояния эмулятора для области (ссылки на те же массивы/объекты). */
export function templatesView(state: CabinetState): TemplatesState {
  state.templateFamilies ||= {};
  state.versionCounters ||= {};
  state.audit ||= [];
  const objectIds = [...new Set(state.rows.map((row) => row.obj).filter(Boolean))];
  return {
    objects:
      state.objects ||
      objectIds.map((id, index) => ({ id, name: `Объект ${index + 1}`, type: 'apt' })),
    people: state.people || [],
    templates: state.templates,
    templateFamilies: state.templateFamilies,
    versionCounters: state.versionCounters,
    audit: state.audit,
    codeLedger: (state.codeLedger ||= {}),
    apartments: state.rows,
    services: state.services || [],
  };
}

/**
 * Актор берётся только из учётной записи: state.people по actorId, и роль должна у неё быть.
 * Доступ ни к каким объектам по одной роли не достраивается: неизвестный актор получает null
 * (UNAUTHENTICATED). Оболочка с авторитетной сессией передаёт resolveActor в createTemplateMethods.
 */
export function templatesActor(view: ActorView, { role, actorId }: ActorInput = {}) {
  if (
    typeof role !== 'string' ||
    !(roleLabels as Readonly<Record<string, string | undefined>>)[role] ||
    typeof actorId !== 'string'
  )
    return null;
  const person = view.people.find((item) => item.id === actorId);
  return person && (person.roles || []).includes(role as Role) ? person : null;
}

/** Проверка формы актора от внешней сессии; битая форма – как отсутствие актора. */
export function checkedActor(person: Person | null | undefined) {
  const strings = (list: unknown) =>
    Array.isArray(list) && list.every((item) => typeof item === 'string');
  return person &&
    typeof person.id === 'string' &&
    typeof person.name === 'string' &&
    strings(person.roles) &&
    strings(person.objects) &&
    typeof person.active === 'boolean'
    ? person
    : null;
}

function nextTemplateId(state: CabinetState) {
  const used = new Set(state.templates.map((item) => item.id));
  let id: string;
  do {
    state.templateSequence = (state.templateSequence || 0) + 1;
    id = `t${state.templateSequence}`;
  } while (used.has(id));
  return id;
}

/** Вход операций области: актор, объект, ревизия и поля конкретной команды. */
export interface TemplatesMethodInput extends ActorInput {
  objectId?: string;
  expectedRevision?: number;
  q?: unknown;
}

/** Зависимости методов области «Шаблоны» (демо-эмулятор). */
export interface TemplateMethodsDeps extends StoreDeps {
  now?: () => string;
  resolveActor?: ResolveActor;
}

type View = TemplatesState;
type Scope = (view: View, person: Person | null, objectId: string) => unknown;
/** Вход команды: поля операции поверх общего входа (форма тела не проверяется типами). */
type OperationInput<F> = F extends (view: View, ctx: never, input: infer I) => unknown
  ? I & TemplatesMethodInput
  : never;

export function createTemplateMethods({
  read,
  save,
  ApiError,
  now = () => new Date().toISOString(),
  resolveActor = (input, view) => templatesActor(view, input),
}: TemplateMethodsDeps) {
  const actorOf = (view: View, input: ActorInput | undefined) =>
    checkedActor(resolveActor(input || {}, view));

  function toApiError(error: unknown) {
    if (!(error instanceof TemplatesError)) return error;
    return Object.assign(new ApiError(error.code, error.message), {
      reason: error.reason,
      ...(error.details ? { details: error.details } : {}),
    });
  }

  function query<R extends object>(
    input: TemplatesMethodInput | undefined,
    run: (view: View, person: Person | null) => R,
  ) {
    const state = read();
    const view = templatesView(state);
    try {
      return { ...run(view, actorOf(view, input)), revision: state.revision };
    } catch (error) {
      throw toApiError(error);
    }
  }

  function command<I, R extends object>(
    input: I & TemplatesMethodInput,
    operation: (view: View, ctx: TemplatesCommandContext, input: I) => R,
    scope: Scope = resolveTemplatesWriteScope,
  ) {
    const state = read();
    const view = templatesView(state);
    const actor = actorOf(view, input);
    try {
      // Права и объект проверяются раньше ревизии: чужой роли не сообщаем о состоянии данных.
      scope(view, actor, input?.objectId as string);
      if (input.expectedRevision !== state.revision) {
        throw new TemplatesError('CONFLICT', 'REVISION_MISMATCH', REVISION_CONFLICT_TEXT);
      }
      // scope отклонил запрос без актора (UNAUTHENTICATED): здесь actor задан.
      const ctx = { person: actor!, now, nextTemplateId: () => nextTemplateId(state) };
      const result = operation(view, ctx, input);
      if ((result as { changed?: unknown }).changed !== false) {
        if (!Number.isSafeInteger(state.revision + 1)) {
          throw new TemplatesError('VALIDATION', 'REVISION_EXHAUSTED', 'Исчерпан счётчик ревизий');
        }
        state.revision++;
        save(state);
      }
      return { ...result, revision: state.revision };
    } catch (error) {
      throw toApiError(error);
    }
  }

  return {
    async listTemplateFamilies(input?: TemplatesMethodInput) {
      return query(input, (view, person) =>
        buildTemplateFamilyList(view, {
          // Без актора и объекта resolveTemplatesScope отвечает UNAUTHENTICATED / NOT_FOUND.
          person: person as Person,
          objectId: input?.objectId as string,
          q: input?.q ?? '',
        }),
      );
    },
    createTemplate: async (input: OperationInput<typeof createTemplate>) =>
      command(input, createTemplate),
    createTemplateVersion: async (input: OperationInput<typeof createTemplateVersion>) =>
      command(input, createTemplateVersion),
    duplicateTemplateFamily: async (input: OperationInput<typeof duplicateTemplateFamily>) =>
      command(input, duplicateTemplateFamily),
    renameTemplateFamily: async (input: OperationInput<typeof renameTemplateFamily>) =>
      command(input, renameTemplateFamily),
    archiveTemplateFamily: async (input: OperationInput<typeof archiveTemplateFamily>) =>
      command(input, archiveTemplateFamily),
    restoreTemplateFamily: async (input: OperationInput<typeof restoreTemplateFamily>) =>
      command(input, restoreTemplateFamily),
    deleteTemplateFamily: async (input: OperationInput<typeof deleteTemplateFamily>) =>
      command(input, deleteTemplateFamily),
    deleteTemplateVersion: async (input: OperationInput<typeof deleteTemplateVersion>) =>
      command(input, deleteTemplateVersion),
    // Проверка выпуска – чтение под правом записи (allow('engineer')), состояние не меняется.
    async previewTemplatePublish(input: TemplatesMethodInput & TemplateVersionInput) {
      return query(input, (view, person) => previewTemplatePublish(view, { person }, input));
    },
    publishTemplate: async (input: OperationInput<typeof publishTemplate>) =>
      command(input, publishTemplate),
    async getTemplateVersionDecisions(input: TemplatesMethodInput & { templateId?: string }) {
      return query(input, (view, person) => templateVersionDecisions(view, person, input));
    },
    async getTemplateVersionReport(input: TemplatesMethodInput & TemplateVersionInput) {
      return query(input, (view, person) => templateVersionReport(view, person, input));
    },
    // Импорт JSON: проверка файлов – чтение под правом записи, подтверждение – команда.
    async previewTemplateImport(
      input: TemplatesMethodInput & { objectId: string; files?: unknown },
    ) {
      return query(input, (view, person) => previewTemplateImport(view, { person }, input));
    },
    commitTemplateImport: async (input: OperationInput<typeof commitTemplateImport>) =>
      command(input, commitTemplateImport),
    async getTemplateAppliedApartments(
      input: TemplatesMethodInput & { objectId: string; templateId: string },
    ) {
      return query(input, (view, person) => templateAppliedApartments(view, person, input));
    },
    dismissLayoutNote: async (input: OperationInput<typeof dismissLayoutNote>) =>
      command(input, dismissLayoutNote, layoutNoticeScope),
  };
}
