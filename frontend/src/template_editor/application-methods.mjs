/**
 * Операции редактора шаблона в форме общего applicationApi (как templates/application-methods.mjs):
 *  - демо: createTemplateEditorMethods({ read, save, ApiError, now }) подмешивается в createDemoApi;
 *    работает поверх общего состояния эмулятора (state.templates, state.revision) — второго
 *    хранилища нет;
 *  - HTTP: templateEditorApplicationRoutes добавляются в applicationRoutes (POST; role/actorId
 *    HTTP-клиент вырезает, сервер берёт актора из сессии).
 * Вход: { role, actorId, objectId, templateId, ... }; актор – state.people или resolveActor оболочки.
 */
import { roles as roleLabels } from '../domain.mjs';
import { createTemplateEditorDemoHandlers } from './demo-handlers.mjs';
import { TemplateEditorError } from './access.mjs';
import { validateTemplateEditorView, TemplateEditorContractError } from './api.mjs';
import { LAYOUT_TEXT } from './layout.mjs';

const hasPlanImage = (state) => (state?.templates || []).some((t) => t.image);

export { templateEditorApplicationRoutes } from './routes.mjs';

/**
 * Объекты/люди для проверки прав. Актор – только учётная запись (state.people по actorId с этой
 * ролью) или ответ авторитетной сессии оболочки (resolveActor). Доступ по одной роли не
 * достраивается: неизвестный актор не попадает в people и получает UNAUTHENTICATED.
 * (Перенесено из templates d3ce62e.)
 */
function editorState(state, input, resolveActor) {
  const objectIds = [...new Set((state.rows || []).map((row) => row.obj).filter(Boolean))];
  const objects =
    state.objects ||
    [...new Set([...objectIds, ...state.templates.map((t) => t.obj).filter(Boolean)])].map(
      (id, index) => ({ id, name: `Объект ${index + 1}`, type: 'apt' }),
    );
  const base = { ...state, objects, people: state.people || [], apartments: state.rows || [] };
  const actor = resolveActor ? resolveActor(input || {}, base) : defaultActor(base, input);
  const valid =
    actor &&
    typeof actor.id === 'string' &&
    Array.isArray(actor.roles) &&
    Array.isArray(actor.objects) &&
    typeof actor.active === 'boolean';
  const people = base.people.filter((p) => p.id !== actor?.id);
  if (valid) people.push(actor);
  return { state, view: { ...base, people }, actorId: valid ? actor.id : null };
}

function defaultActor(view, input) {
  if (typeof input?.actorId !== 'string' || !roleLabels[input?.role]) return null;
  const person = view.people.find((p) => p.id === input.actorId);
  return person && (person.roles || []).includes(input.role) ? person : null;
}

export function createTemplateEditorMethods({
  read,
  save,
  ApiError,
  now = () => new Date().toISOString(),
  catalog,
  prepare = (state) => state,
  resolveActor,
}) {
  const toApiError = (error) =>
    error instanceof TemplateEditorError
      ? Object.assign(new ApiError(error.code, error.message), {
          reason: error.reason,
          ...(error.details ? { details: error.details } : {}),
        })
      : error;

  function run(operationId, input, body) {
    // prepare — демо-подготовка состояния (например, withTemplateEditorFixture); в реестр она
    // попадает только вместе с первой записью команды редактора.
    const shared = prepare(read());
    const { view, actorId } = editorState(shared, input, resolveActor);
    let written = null;
    const handlers = createTemplateEditorDemoHandlers({
      getState: () => view,
      setState: (next) => {
        written = next;
      },
      now,
      catalog,
      revisions: 'global',
    });
    try {
      const result = handlers[operationId]({
        actorId,
        params: { objectId: input?.objectId, templateId: input?.templateId },
        body,
      });
      if (written) {
        // Переносим в общее состояние только поля области; служебные objects/people/apartments
        // эмулятора реестра не трогаем.
        for (const key of ['templates', 'templateFamilies', 'codeLedger', 'counter', 'audit'])
          if (written[key] !== undefined) shared[key] = written[key];
        // Редакция размещения меняет квартиры (снимки и пометки) — это строки реестра.
        if (operationId === 'publishLayoutRevision') shared.rows = written.apartments;
        shared.revision = written.revision;
        try {
          save(shared);
        } catch (error) {
          // Прототип: при переполнении хранилища — подсказка уменьшить план.
          if (error?.code === 'STORAGE' && hasPlanImage(written))
            throw new ApiError('STORAGE', LAYOUT_TEXT.storageFull);
          throw error;
        }
      }
      return result;
    } catch (error) {
      throw toApiError(error);
    }
  }

  return {
    async getTemplateEditor(input) {
      return run('getTemplateEditor', input, {});
    },
    async reserveTemplatePositionCode(input) {
      return run('reserveTemplatePositionCode', input, { typeKey: input?.typeKey });
    },
    async saveTemplateDraft(input) {
      return run('saveTemplateDraft', input, {
        template: input?.template,
        expectedRevision: input?.expectedRevision,
      });
    },
    async previewLayoutRevision(input) {
      return run('previewLayoutRevision', input, { template: input?.template });
    },
    async publishLayoutRevision(input) {
      return run('publishLayoutRevision', input, {
        template: input?.template,
        reason: input?.reason,
        expectedRevision: input?.expectedRevision,
      });
    },
  };
}

/**
 * Клиент редактора поверх общего applicationApi (демо или HTTP): тот же интерфейс, что у
 * createTemplateEditorApi, — сеанс и UI не знают, какой транспорт под ними.
 * @param {object} application — applicationApi с методами templateEditorApplicationRoutes
 * @param {() => {role: string, actorId?: string, displayName?: string}} actor
 */
export function createTemplateEditorApplicationClient(application, actor) {
  const call = (name, input) => {
    if (typeof application?.[name] !== 'function') throw new TemplateEditorContractError();
    return application[name]({ ...actor(), ...input });
  };
  return Object.freeze({
    async getTemplateEditor({ objectId, templateId }) {
      return validateTemplateEditorView(await call('getTemplateEditor', { objectId, templateId }));
    },
    async reservePositionCode({ objectId, templateId, typeKey }) {
      const body = await call('reserveTemplatePositionCode', { objectId, templateId, typeKey });
      if (!body || typeof body.code !== 'string' || typeof body.positionId !== 'string')
        throw new TemplateEditorContractError();
      return body;
    },
    async saveDraft({ objectId, templateId, template, expectedRevision }) {
      return validateTemplateEditorView(
        await call('saveTemplateDraft', { objectId, templateId, template, expectedRevision }),
      );
    },
    async previewLayoutRevision({ objectId, templateId, template }) {
      const body = await call('previewLayoutRevision', { objectId, templateId, template });
      if (!body || !Array.isArray(body.summary) || !body.counts)
        throw new TemplateEditorContractError();
      return body;
    },
    async publishLayoutRevision({ objectId, templateId, template, reason, expectedRevision }) {
      const body = await call('publishLayoutRevision', {
        objectId,
        templateId,
        template,
        reason,
        expectedRevision,
      });
      return { ...validateTemplateEditorView(body), result: body.result, message: body.message };
    },
  });
}
