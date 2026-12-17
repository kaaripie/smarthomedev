/**
 * Операции редактора шаблона в форме общего applicationApi (как templates/application-methods.ts):
 *  - демо: createTemplateEditorMethods({ read, save, ApiError, now }) подмешивается в createDemoApi;
 *    работает поверх общего состояния эмулятора (state.templates, state.revision) — второго
 *    хранилища нет;
 *  - HTTP: templateEditorApplicationRoutes добавляются в applicationRoutes (POST; role/actorId
 *    HTTP-клиент вырезает, сервер берёт актора из сессии).
 * Вход: { role, actorId, objectId, templateId, ... }; актор – state.people или resolveActor оболочки.
 */
import type {
  ActorInput,
  ActorView,
  CabinetState,
  Person,
  ResolveActor,
  Role,
  StoreDeps,
  Template,
} from '../types/domain.ts';
import type { Catalog } from './catalog.ts';
import type { TemplateEditorHandlerBody, TemplateEditorHandlerRequest } from './demo-handlers.ts';
import type { ReservedPositionCode } from '../api/types/index.ts';
import { roles as roleLabels } from '../domain.ts';
import { createTemplateEditorDemoHandlers } from './demo-handlers.ts';
import { TemplateEditorError } from './access.ts';
import { validateTemplateEditorView, TemplateEditorContractError } from './api.ts';
import { LAYOUT_TEXT } from './layout.ts';

const hasPlanImage = (state: CabinetState) => (state?.templates || []).some((t) => t.image);

export { templateEditorApplicationRoutes } from './routes.ts';

/** Вход операций редактора в форме applicationApi. */
export interface TemplateEditorInput extends ActorInput {
  objectId?: string;
  templateId?: string;
  typeKey?: string;
  template?: Template;
  renew?: boolean;
}

/**
 * Объекты/люди для проверки прав. Актор – только учётная запись (state.people по actorId с этой
 * ролью) или ответ авторитетной сессии оболочки (resolveActor). Доступ по одной роли не
 * достраивается: неизвестный актор не попадает в people и получает UNAUTHENTICATED.
 * (Перенесено из templates d3ce62e.)
 */
function editorState(
  state: CabinetState,
  input: TemplateEditorInput | undefined,
  resolveActor: ResolveActor | undefined,
) {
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

function defaultActor(view: ActorView, input: ActorInput | undefined): Person | null {
  if (
    typeof input?.actorId !== 'string' ||
    !(roleLabels as Readonly<Record<string, string | undefined>>)[input?.role as string]
  )
    return null;
  const actorId = input.actorId;
  const person = view.people.find((p) => p.id === actorId);
  return person && (person.roles || []).includes(input.role as Role) ? person : null;
}

/** Зависимости методов редактора (демо-эмулятор). */
export interface TemplateEditorMethodsDeps extends StoreDeps {
  now?: () => string;
  catalog?: Catalog;
  prepare?: (state: CabinetState) => CabinetState;
  resolveActor?: ResolveActor;
}

export function createTemplateEditorMethods({
  read,
  save,
  ApiError,
  now = () => new Date().toISOString(),
  catalog,
  prepare = (state: CabinetState) => state,
  resolveActor,
}: TemplateEditorMethodsDeps) {
  const toApiError = (error: unknown) =>
    error instanceof TemplateEditorError
      ? Object.assign(new ApiError(error.code, error.message), {
          reason: error.reason,
          ...(error.details ? { details: error.details } : {}),
        })
      : error;

  function run(
    operationId: string,
    input: TemplateEditorInput | undefined,
    body: TemplateEditorHandlerBody,
  ) {
    // prepare — демо-подготовка состояния (например, withTemplateEditorFixture); в реестр она
    // попадает только вместе с первой записью команды редактора.
    const shared = prepare(read());
    const { view, actorId } = editorState(shared, input, resolveActor);
    // Записывается из setState обработчика (замыкание), поэтому тип объявлен явно.
    let written = null as CabinetState | null;
    const handlers: Readonly<Record<string, (request: TemplateEditorHandlerRequest) => unknown>> =
      createTemplateEditorDemoHandlers({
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
        // Без валидного актора actorId = null: resolveScope отвечает UNAUTHENTICATED.
        actorId: actorId as string,
        params: { objectId: input?.objectId, templateId: input?.templateId },
        body,
      });
      if (written) {
        // Переносим в общее состояние только поля области; служебные objects/people/apartments
        // эмулятора реестра не трогаем.
        const area = written as unknown as Record<string, unknown>;
        const target = shared as unknown as Record<string, unknown>;
        for (const key of [
          'templates',
          'templateFamilies',
          'templateLocks',
          'codeLedger',
          'counter',
          'audit',
        ])
          if (area[key] !== undefined) target[key] = area[key];
        shared.revision = written.revision;
        try {
          save(shared);
        } catch (error) {
          // Прототип: при переполнении хранилища — подсказка уменьшить план.
          if ((error as { code?: string } | null)?.code === 'STORAGE' && hasPlanImage(written))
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
    async getTemplateEditor(input?: TemplateEditorInput) {
      return run('getTemplateEditor', input, {});
    },
    async reserveTemplatePositionCode(input?: TemplateEditorInput) {
      return run('reserveTemplatePositionCode', input, { typeKey: input?.typeKey });
    },
    async openTemplateEditor(input?: TemplateEditorInput) {
      return run('openTemplateEditor', input, input?.renew === true ? { renew: true } : {});
    },
    async releaseTemplateEditor(input?: TemplateEditorInput) {
      return run('releaseTemplateEditor', input, {});
    },
    async saveTemplateDraft(input?: TemplateEditorInput) {
      return run('saveTemplateDraft', input, { template: input?.template });
    },
  };
}

/** Актор сеанса редактора: роль и учётная запись оболочки. */
export type TemplateEditorActor = () => { role: string; actorId?: string; displayName?: string };

type Loose = Record<string, unknown>;

/**
 * Клиент редактора поверх общего applicationApi (демо или HTTP): тот же интерфейс, что у
 * createTemplateEditorApi, — сеанс и UI не знают, какой транспорт под ними.
 * application — applicationApi с методами templateEditorApplicationRoutes.
 */
export function createTemplateEditorApplicationClient(
  application: object | null | undefined,
  actor: TemplateEditorActor,
) {
  const methods = application as Readonly<Record<string, unknown>> | null | undefined;
  const call = (name: string, input: Omit<TemplateEditorInput, 'role' | 'actorId'>) => {
    const method = methods?.[name];
    if (typeof method !== 'function') throw new TemplateEditorContractError();
    return (method as (request: unknown) => Promise<unknown>).call(methods, {
      ...actor(),
      ...input,
    });
  };
  type Target = { objectId: string; templateId: string };
  return Object.freeze({
    async getTemplateEditor({ objectId, templateId }: Target) {
      return validateTemplateEditorView(await call('getTemplateEditor', { objectId, templateId }));
    },
    async reservePositionCode({
      objectId,
      templateId,
      typeKey,
    }: Target & { typeKey: string }): Promise<ReservedPositionCode> {
      const body = (await call('reserveTemplatePositionCode', {
        objectId,
        templateId,
        typeKey,
      })) as Loose | null | undefined;
      if (!body || typeof body.code !== 'string' || typeof body.positionId !== 'string')
        throw new TemplateEditorContractError();
      return body as unknown as ReservedPositionCode;
    },
    async openTemplateEditor({ objectId, templateId, renew }: Target & { renew?: boolean }) {
      return validateTemplateEditorView(
        await call('openTemplateEditor', {
          objectId,
          templateId,
          ...(renew ? { renew: true } : {}),
        }),
      );
    },
    async releaseTemplateEditor({ objectId, templateId }: Target) {
      return validateTemplateEditorView(
        await call('releaseTemplateEditor', { objectId, templateId }),
      );
    },
    async saveDraft({ objectId, templateId, template }: Target & { template: Template }) {
      return validateTemplateEditorView(
        await call('saveTemplateDraft', { objectId, templateId, template }),
      );
    },
  });
}
