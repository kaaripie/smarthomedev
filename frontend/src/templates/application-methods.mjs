/**
 * Операции области «Шаблоны» в форме существующего applicationApi:
 *  - демо: createTemplateMethods({ read, save, ApiError, now }) подмешивается в createDemoApi,
 *    как createVersionDecisionMethods / createShipmentMethods;
 *  - HTTP: templateApplicationRoutes добавляются в applicationRoutes (POST, role/actorId
 *    HTTP-клиент вырезает, сервер берёт актора из сессии).
 * Вход каждой операции: { role, actorId, objectId, ... }; команды – с expectedRevision.
 * Актор: resolveActor(input, view) от оболочки (авторитетная сессия) или state.people; без fallback.
 */
import { dismissLayoutNote, layoutNoticeScope } from './layout-notices.mjs';
import { roles as roleLabels } from '../domain.mjs';
import {
  createTemplate,
  createTemplateVersion,
  deleteTemplateFamily,
  archiveTemplateFamily,
  deleteTemplateVersion,
  duplicateTemplateFamily,
  renameTemplateFamily,
} from './commands.mjs';
import {
  buildTemplateFamilyList,
  resolveTemplatesWriteScope,
  TemplatesError,
} from './read-model.mjs';
import { templateVersionDecisions } from './decisions.mjs';
import {
  commitTemplateImport,
  previewTemplateImport,
  templateAppliedApartments,
} from './import.mjs';
import { previewTemplatePublish, publishTemplate, templateVersionReport } from './publish.mjs';

export { templateApplicationRoutes } from './routes.mjs';

export const REVISION_CONFLICT_TEXT = 'Данные изменились. Обновите список и повторите действие.';

/** Представление состояния эмулятора для области (ссылки на те же массивы/объекты). */
export function templatesView(state) {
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
export function templatesActor(view, { role, actorId } = {}) {
  if (typeof role !== 'string' || !roleLabels[role] || typeof actorId !== 'string') return null;
  const person = view.people.find((item) => item.id === actorId);
  return person && (person.roles || []).includes(role) ? person : null;
}

/** Проверка формы актора от внешней сессии; битая форма – как отсутствие актора. */
export function checkedActor(person) {
  const strings = (list) => Array.isArray(list) && list.every((item) => typeof item === 'string');
  return person &&
    typeof person.id === 'string' &&
    typeof person.name === 'string' &&
    strings(person.roles) &&
    strings(person.objects) &&
    typeof person.active === 'boolean'
    ? person
    : null;
}

function nextTemplateId(state) {
  const used = new Set(state.templates.map((item) => item.id));
  let id;
  do {
    state.templateSequence = (state.templateSequence || 0) + 1;
    id = `t${state.templateSequence}`;
  } while (used.has(id));
  return id;
}

export function createTemplateMethods({
  read,
  save,
  ApiError,
  now = () => new Date().toISOString(),
  resolveActor = (input, view) => templatesActor(view, input),
}) {
  const actorOf = (view, input) => checkedActor(resolveActor(input || {}, view));

  function toApiError(error) {
    if (!(error instanceof TemplatesError)) return error;
    return Object.assign(new ApiError(error.code, error.message), {
      reason: error.reason,
      ...(error.details ? { details: error.details } : {}),
    });
  }

  function query(input, run) {
    const state = read();
    const view = templatesView(state);
    try {
      return { ...run(view, actorOf(view, input)), revision: state.revision };
    } catch (error) {
      throw toApiError(error);
    }
  }

  function command(input, operation, scope = resolveTemplatesWriteScope) {
    const state = read();
    const view = templatesView(state);
    const actor = actorOf(view, input);
    try {
      // Права и объект проверяются раньше ревизии: чужой роли не сообщаем о состоянии данных.
      scope(view, actor, input?.objectId);
      if (input.expectedRevision !== state.revision) {
        throw new TemplatesError('CONFLICT', 'REVISION_MISMATCH', REVISION_CONFLICT_TEXT);
      }
      const ctx = { person: actor, now, nextTemplateId: () => nextTemplateId(state) };
      const result = operation(view, ctx, input);
      if (result.changed !== false) {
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
    async listTemplateFamilies(input) {
      return query(input, (view, person) =>
        buildTemplateFamilyList(view, { person, objectId: input?.objectId, q: input?.q ?? '' }),
      );
    },
    createTemplate: async (input) => command(input, createTemplate),
    createTemplateVersion: async (input) => command(input, createTemplateVersion),
    duplicateTemplateFamily: async (input) => command(input, duplicateTemplateFamily),
    renameTemplateFamily: async (input) => command(input, renameTemplateFamily),
    archiveTemplateFamily: async (input) => command(input, archiveTemplateFamily),
    deleteTemplateFamily: async (input) => command(input, deleteTemplateFamily),
    deleteTemplateVersion: async (input) => command(input, deleteTemplateVersion),
    // Проверка выпуска – чтение под правом записи (allow('engineer')), состояние не меняется.
    async previewTemplatePublish(input) {
      return query(input, (view, person) => previewTemplatePublish(view, { person }, input));
    },
    publishTemplate: async (input) => command(input, publishTemplate),
    async getTemplateVersionDecisions(input) {
      return query(input, (view, person) => templateVersionDecisions(view, person, input));
    },
    async getTemplateVersionReport(input) {
      return query(input, (view, person) => templateVersionReport(view, person, input));
    },
    // Импорт JSON: проверка файлов – чтение под правом записи, подтверждение – команда.
    async previewTemplateImport(input) {
      return query(input, (view, person) => previewTemplateImport(view, { person }, input));
    },
    commitTemplateImport: async (input) => command(input, commitTemplateImport),
    async getTemplateAppliedApartments(input) {
      return query(input, (view, person) => templateAppliedApartments(view, person, input));
    },
    dismissLayoutNote: async (input) => command(input, dismissLayoutNote, layoutNoticeScope),
  };
}
