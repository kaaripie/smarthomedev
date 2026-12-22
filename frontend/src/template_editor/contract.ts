/**
 * Контракт API ЛК области «Редактор шаблона» (операции этой поставки).
 * Формат — как в templates/contract.ts (operationId, method, path, tag, summary, roles, request,
 * response, errors, rules). Базовый путь /api/cabinet/v1, пути и метод – из routes.ts (POST JSON,
 * objectId и templateId – поля тела). Ручки УД не вызываются: шаблон — данные ЛК.
 * Полный список операций области — inventory/template_editor.md, раздел 5.
 */
import { templateEditorApplicationRoutes as routes } from './routes.ts';

export const TEMPLATE_EDITOR_MODES = Object.freeze(['edit', 'view']);

export const TEMPLATE_EDITOR_REASONS = Object.freeze({
  TEMPLATE_NOT_FOUND: 'Шаблон не найден',
  TEMPLATE_READ_DENIED: 'Просмотр этой версии шаблона недоступен по вашей роли или объекту.',
  TEMPLATE_EDIT_DENIED: 'Изменять черновик шаблона может только инженер объекта',
  TEMPLATE_PUBLISHED: 'Опубликованная версия защищена; изменения сохраняются новой версией',
  TEMPLATE_LOCKED: 'Черновик редактирует другой инженер',
  LOCK_RELEASE_DENIED: 'Снять чужую блокировку может только администратор',
  UNKNOWN_POSITION_TYPE: 'Неизвестный тип позиции',
  TYPE_HAS_NO_MODELS: 'Для типа нет разрешённых моделей',
  CODE_NOT_RESERVED: 'Код позиции не выдан этому шаблону',
  CODE_CHANGED: 'Код позиции изменять нельзя',
  TEMPLATE_STRUCTURE: 'Некорректная структура черновика',
});

const template = { $ref: '#/components/schemas/Template' };
// Область запроса: в теле каждой операции редактора.
const scope = { objectId: { type: 'string' }, templateId: { type: 'string' } };
const scopeRequired = ['objectId', 'templateId'];

export const templateEditorSchemas = Object.freeze({
  Template: {
    type: 'object',
    description:
      'Версия шаблона в форме S.templates[i] прототипа v8.12 (общий формат draft с scenarios)',
    required: ['id', 'family', 'obj', 'name', 'version', 'published', 'rooms', 'positions'],
    properties: {
      id: { type: 'string' },
      family: { type: 'string' },
      obj: { type: 'string' },
      name: { type: 'string', maxLength: 160 },
      version: { type: 'integer', minimum: 1 },
      published: { type: 'boolean' },
      rooms: {
        type: 'array',
        maxItems: 100,
        description: 'Первая — { id: "r0", name: "Без комнаты" }',
        items: {
          type: 'object',
          required: ['id', 'name'],
          properties: { id: { type: 'string' }, name: { type: 'string', maxLength: 80 } },
        },
      },
      positions: {
        type: 'array',
        maxItems: 300,
        items: {
          type: 'object',
          required: [
            'code',
            'positionId',
            'type',
            'name',
            'room',
            'model',
            'parent',
            'params',
            'apply',
          ],
          properties: {
            code: { type: 'string', pattern: '^[A-Za-z]+\\d+$' },
            positionId: { type: 'string' },
            type: { type: 'string', description: 'head-{modelId} | typeId каталога' },
            name: { type: 'string', maxLength: 120 },
            room: { type: 'string' },
            model: { type: 'string' },
            parent: { type: 'string', description: '"" у головного' },
            params: { type: 'object' },
            apply: { type: 'object' },
            channels: {
              type: 'array',
              items: {
                type: 'object',
                required: ['id', 'index', 'name', 'room'],
                properties: {
                  id: { type: 'string', description: '{code}~{index}' },
                  index: { type: 'integer', minimum: 1 },
                  name: { type: 'string', maxLength: 120 },
                  room: { type: 'string' },
                  settings: { type: 'object' },
                  apply: { type: 'object' },
                },
              },
            },
          },
        },
      },
      groups: {
        type: 'array',
        maxItems: 100,
        description:
          'Группы устройств: исполнительные логические каналы одного typeId в комнате группы (≥ 2, канал – в одной группе). На сборке сервер создаёт их в УД.',
        items: {
          type: 'object',
          required: ['id', 'name', 'room', 'type', 'members'],
          properties: {
            id: { type: 'string', description: 'grp{N}, уникален в шаблоне' },
            name: {
              type: 'string',
              maxLength: 80,
              description: 'Уникально в шаблоне без регистра',
            },
            room: { type: 'string', description: 'id комнаты, не r0; комната всех участников' },
            type: { type: 'string', description: 'typeId каталога исполнительного типа' },
            members: {
              type: 'array',
              minItems: 2,
              items: {
                type: 'string',
                description: 'Ключ логического канала: {code} | {code}~{index}',
              },
            },
          },
        },
      },
      codeSeq: { type: 'object', additionalProperties: { type: 'integer' } },
      pins: { type: 'array' },
      pinSize: { enum: ['S', 'L'] },
      image: { type: 'string' },
      scenarios: { type: 'array', description: 'Область scenarios' },
      engineerChecks: { type: 'array', description: 'Область scenarios' },
    },
  },
  TemplateEditorView: {
    type: 'object',
    required: [
      'template',
      'mode',
      'capabilities',
      'attribution',
      'lock',
      'idSeed',
      'catalogVersion',
    ],
    properties: {
      template,
      object: {
        type: 'object',
        description: 'Для хлебных крошек «{объект} / Шаблоны / {шаблон}»',
        properties: { id: { type: 'string' }, name: { type: 'string' } },
      },
      mode: { enum: TEMPLATE_EDITOR_MODES },
      capabilities: {
        type: 'object',
        properties: {
          edit: { type: 'boolean' },
          deleteDraft: { type: 'boolean' },
          publish: { type: 'boolean' },
          versionReport: { type: 'boolean' },
          newVersion: { type: 'boolean' },
          assignApartments: { type: 'boolean' },
          releaseLock: {
            type: 'boolean',
            description: 'Р-133: администратор снимает чужую блокировку',
          },
        },
      },
      attribution: { $ref: '#/components/schemas/Attribution' },
      lock: {
        type: ['object', 'null'],
        description:
          'Р-133: действующая блокировка черновика («Редактирует <ФИО>»); null – свободен',
        properties: {
          holderId: { type: 'string' },
          holderName: { type: 'string' },
          since: { type: 'string', format: 'date-time' },
          own: { type: 'boolean', description: 'Блокировка текущего сотрудника' },
        },
      },
      idSeed: { type: 'integer', minimum: 0, description: 'Нижняя граница ID внутри черновика' },
      catalogVersion: { type: 'string' },
    },
  },
  TemplateEditorRequest: {
    type: 'object',
    required: scopeRequired,
    properties: scope,
  },
  OpenTemplateEditorRequest: {
    type: 'object',
    required: scopeRequired,
    properties: {
      ...scope,
      renew: { type: 'boolean', description: 'Пульс: только продлить свою блокировку' },
    },
  },
  ReservePositionCodeRequest: {
    type: 'object',
    required: [...scopeRequired, 'typeKey'],
    properties: { ...scope, typeKey: { type: 'string' } },
  },
  ReservedPositionCode: {
    type: 'object',
    required: ['code', 'positionId'],
    properties: {
      code: { type: 'string' },
      positionId: { type: 'string' },
    },
  },
  SaveTemplateDraftRequest: {
    type: 'object',
    required: [...scopeRequired, 'template'],
    properties: { ...scope, template },
  },
});

const commonErrors = [
  { code: 'UNAUTHENTICATED', reason: 'UNKNOWN_ACTOR' },
  { code: 'FORBIDDEN', reason: 'ACCOUNT_INACTIVE' },
  { code: 'NOT_FOUND', reason: 'OBJECT_NOT_FOUND' },
  { code: 'NOT_FOUND', reason: 'TEMPLATE_NOT_FOUND' },
];

export const templateEditorOperations = Object.freeze([
  {
    operationId: 'getTemplateEditor',
    method: 'POST',
    path: routes.getTemplateEditor,
    tag: 'templateEditor',
    summary: 'Версия шаблона для редактора или просмотра и права текущего сотрудника',
    roles: ['admin', 'rp', 'engineer'],
    request: { body: 'TemplateEditorRequest' },
    response: { 200: 'TemplateEditorView' },
    errors: [...commonErrors, { code: 'FORBIDDEN', reason: 'TEMPLATE_READ_DENIED' }],
    rules: [
      'Чтение: template_published / template_draft ≥ чтение по ACCESS_MATRIX и шаблон текущего объекта (canReadTemplate).',
      'mode=edit только для неопубликованной версии, template_draft = изменение (engineer) и без чужой действующей блокировки (Р-133); иначе view.',
      'lock – действующая блокировка черновика: holderName для уведомления «Редактирует <ФИО>», own – своя. Чтение блокировку не берёт – её берёт openTemplateEditor.',
      'capabilities.releaseLock – администратору при чужой действующей блокировке («Снять блокировку»).',
      'capabilities.deleteDraft=false, если версия используется квартирой (versionUse).',
      'Каналы многоканальных позиций отдаются нормализованными (ensureChannels).',
      "capabilities.assignApartments – «Назначить квартирам» в режиме «Только чтение»: последняя опубликованная версия неархивного семейства и template_assign = изменение. Кандидаты – квартиры объекта без шаблона из getRegistry; назначение – previewAssignment / assign с kind 'template' (Р-133: назначается шаблон, квартира до начала сборки идёт за последней опубликованной версией).",
      'capabilities.versionReport – «Отчёт изменений» при version > 1 и в просмотре, и в черновике; для черновика оболочка передаёт живую модель в getTemplateVersionReport.draft.',
    ],
  },
  {
    operationId: 'openTemplateEditor',
    method: 'POST',
    path: routes.openTemplateEditor,
    tag: 'templateEditor',
    summary: 'Р-133: открыть редактор – взять или продлить блокировку черновика',
    roles: ['admin', 'rp', 'engineer'],
    request: { body: 'OpenTemplateEditorRequest' },
    response: { 200: 'TemplateEditorView' },
    errors: [...commonErrors, { code: 'FORBIDDEN', reason: 'TEMPLATE_READ_DENIED' }],
    rules: [
      'Инженер с правом правки черновика берёт свободную (или истёкшую) блокировку либо продлевает свою; срок – 15 минут без активности.',
      'Чужая действующая блокировка не перехватывается: ответ – просмотр (mode=view) с lock.holderName.',
      'Без права правки и для опубликованной версии – тот же ответ, что getTemplateEditor; блокировка не берётся.',
      'Открытый редактор продлевает блокировку пульсом: вызов с renew=true раз в 4 минуты только продлевает свою действующую блокировку; снятую администратором или истёкшую не забирает – редактор переходит в просмотр.',
    ],
  },
  {
    operationId: 'releaseTemplateEditor',
    method: 'POST',
    path: routes.releaseTemplateEditor,
    tag: 'templateEditor',
    summary: 'Р-133: снять блокировку черновика (выход из редактора или вручную администратором)',
    roles: ['admin', 'engineer'],
    request: { body: 'TemplateEditorRequest' },
    response: { 200: 'TemplateEditorView' },
    errors: [...commonErrors, { code: 'FORBIDDEN', reason: 'LOCK_RELEASE_DENIED' }],
    rules: [
      'Держатель снимает свою блокировку при выходе из редактора; администратор – чужую (аудит «Снята блокировка черновика …»).',
      'Нет действующей блокировки – ответ без изменений. Публикация и удаление черновика снимают блокировку сами.',
    ],
  },
  {
    operationId: 'reserveTemplatePositionCode',
    method: 'POST',
    path: routes.reserveTemplatePositionCode,
    tag: 'templateEditor',
    summary:
      'Выдать код и positionId новой позиции. Код «сгорает» сразу, даже если черновик не сохранят',
    roles: ['engineer'],
    request: {
      body: 'ReservePositionCodeRequest',
    },
    response: { 200: 'ReservedPositionCode' },
    errors: [
      ...commonErrors,
      { code: 'FORBIDDEN', reason: 'TEMPLATE_EDIT_DENIED' },
      { code: 'CONFLICT', reason: 'TEMPLATE_PUBLISHED' },
      { code: 'CONFLICT', reason: 'TEMPLATE_LOCKED' },
      { code: 'VALIDATION', reason: 'UNKNOWN_POSITION_TYPE' },
      { code: 'VALIDATION', reason: 'TYPE_HAS_NO_MODELS' },
    ],
    rules: [
      'code = префикс + (max(codeSeq, реестр кодов семьи, коды всех версий семьи) + 1) — nextCode прототипа.',
      'Код и positionId сразу записываются в реестр семьи (S.codeLedger); повторно код не выдаётся.',
    ],
  },
  {
    operationId: 'saveTemplateDraft',
    method: 'POST',
    path: routes.saveTemplateDraft,
    tag: 'templateEditor',
    summary: 'Сохранить рабочий черновик целиком («Сохранить черновик»)',
    roles: ['engineer'],
    request: {
      body: 'SaveTemplateDraftRequest',
    },
    response: { 200: 'TemplateEditorView' },
    errors: [
      ...commonErrors,
      { code: 'FORBIDDEN', reason: 'TEMPLATE_EDIT_DENIED' },
      { code: 'CONFLICT', reason: 'TEMPLATE_PUBLISHED' },
      { code: 'CONFLICT', reason: 'TEMPLATE_LOCKED' },
      { code: 'CONFLICT', reason: 'CODE_NOT_RESERVED' },
      { code: 'CONFLICT', reason: 'CODE_CHANGED' },
      { code: 'VALIDATION', reason: 'TEMPLATE_STRUCTURE' },
    ],
    rules: [
      'Р-133: запись – только держателю блокировки (берётся или продлевается этой командой); чужая действующая блокировка – CONFLICT TEMPLATE_LOCKED «Редактирует <ФИО>». Конфликта ревизий (expectedRevision) нет.',
      'Р-133: сохранение проверяет только структуру; полная проверка (validateTemplate) сохранение НЕ блокирует и выполняется в предпросмотре публикации.',
      'VALIDATION TEMPLATE_STRUCTURE: лимиты (позиции ≤300, комнаты ≤100), комната r0, известная модель того же типа, известные комнаты, формат кода, каналы по числу logicalDevices, форма groups (≤100, известная комната).',
      'Правила групп (один тип, ≥ 2 каналов, канал в одной группе, комната канала = комнате группы) проверяет validateTemplate при публикации; правка групп – обычная правка черновика (новая версия шаблона).',
      'id, family, obj, version, published и атрибуция берутся с сервера, из тела игнорируются.',
      'Пустые комментарии к ярлыкам удаляются; штамп updated* ставится, только если содержимое изменилось.',
      'Аудит «Сохранён черновик {name} v{N}» — при каждом сохранении.',
    ],
  },
]);
