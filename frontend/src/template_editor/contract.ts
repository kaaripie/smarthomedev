/**
 * Контракт API ЛК области «Редактор шаблона» (операции этой поставки).
 * Формат — как в templates/contract.ts (operationId, method, path, tag, summary, roles, request,
 * response, errors, rules). Базовый путь /api/cabinet/v1. Ручки УД не вызываются: шаблон — данные ЛК.
 * Полный список операций области — inventory/template_editor.md, раздел 5.
 */

export const TEMPLATE_EDITOR_MODES = Object.freeze(['edit', 'view']);

export const TEMPLATE_EDITOR_REASONS = Object.freeze({
  TEMPLATE_NOT_FOUND: 'Шаблон не найден',
  TEMPLATE_READ_DENIED: 'Просмотр этой версии шаблона недоступен по вашей роли или объекту.',
  TEMPLATE_EDIT_DENIED: 'Изменять черновик шаблона может только инженер объекта',
  TEMPLATE_PUBLISHED: 'Опубликованная версия защищена; изменения сохраняются новой версией',
  STALE_REVISION: 'Черновик изменён другим пользователем. Обновите страницу.',
  UNKNOWN_POSITION_TYPE: 'Неизвестный тип позиции',
  TYPE_HAS_NO_MODELS: 'Для типа нет разрешённых моделей',
  CODE_NOT_RESERVED: 'Код позиции не выдан этому шаблону',
  CODE_CHANGED: 'Код позиции изменять нельзя',
  TEMPLATE_STRUCTURE: 'Некорректная структура черновика',
  LAYOUT_REVISION_DENIED: 'Правка размещения доступна инженеру для последней опубликованной версии',
  LAYOUT_NOT_ONLY: 'Изменено не только размещение: такие правки выпускаются новой версией',
  LAYOUT_NOT_ONLY_SHORT: 'Изменено не только размещение',
  LAYOUT_NO_CHANGES: 'Изменений размещения нет',
  LAYOUT_REASON_REQUIRED: 'Основание обязательно',
  LAYOUT_REASON_TOO_LONG: 'Основание — до 300 символов',
});

const template = { $ref: '#/components/schemas/Template' };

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
      'revision',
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
          layoutRevision: { type: 'boolean' },
          newVersion: { type: 'boolean' },
          versionDecisions: { type: 'boolean' },
        },
      },
      attribution: { $ref: '#/components/schemas/Attribution' },
      revision: { type: 'integer', minimum: 0, description: 'Для expectedRevision при сохранении' },
      idSeed: { type: 'integer', minimum: 0, description: 'Нижняя граница ID внутри черновика' },
      catalogVersion: { type: 'string' },
    },
  },
  ReservePositionCodeRequest: {
    type: 'object',
    required: ['typeKey'],
    properties: { typeKey: { type: 'string' } },
  },
  ReservedPositionCode: {
    type: 'object',
    required: ['code', 'positionId'],
    properties: {
      code: { type: 'string' },
      positionId: { type: 'string' },
      revision: { type: 'integer', minimum: 0, description: 'ревизия после резерва' },
    },
  },
  SaveTemplateDraftRequest: {
    type: 'object',
    required: ['template', 'expectedRevision'],
    properties: { template, expectedRevision: { type: 'integer', minimum: 0 } },
  },
  LayoutRevisionRequest: {
    type: 'object',
    required: ['template'],
    description:
      'Шаблон целиком (как в редакторе); отличаться от опубликованного может только слой размещения: pins, image, pinSize',
    properties: { template },
  },
  LayoutRevisionPreview: {
    type: 'object',
    required: ['label', 'summary', 'counts', 'documentWarning', 'revision'],
    properties: {
      label: { type: 'string', description: 'v{N}.{rev+1}' },
      summary: { type: 'array', items: { type: 'string' }, description: 'layoutDiffList' },
      counts: {
        type: 'object',
        properties: {
          updated: { type: 'integer', description: 'не опечатан и не отгружен' },
          ready: { type: 'integer', description: 'опечатан, не отгружен' },
          shipped: { type: 'integer' },
        },
      },
      documentWarning: {
        type: 'boolean',
        description: 'у части обновляемых комплектов уже сформирован документ квартиры',
      },
      revision: { type: 'integer' },
    },
  },
  PublishLayoutRevisionRequest: {
    type: 'object',
    required: ['template', 'reason', 'expectedRevision'],
    properties: {
      template,
      reason: { type: 'string', minLength: 1, maxLength: 300 },
      expectedRevision: { type: 'integer', minimum: 0 },
    },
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
    method: 'GET',
    path: '/objects/{objectId}/templates/{templateId}/editor',
    tag: 'templateEditor',
    summary: 'Версия шаблона для редактора или просмотра и права текущего сотрудника',
    roles: ['admin', 'rp', 'engineer'],
    request: { params: { objectId: { type: 'string' }, templateId: { type: 'string' } } },
    response: { 200: 'TemplateEditorView' },
    errors: [...commonErrors, { code: 'FORBIDDEN', reason: 'TEMPLATE_READ_DENIED' }],
    rules: [
      'Чтение: template_published / template_draft ≥ чтение по ACCESS_MATRIX и шаблон текущего объекта (canReadTemplate).',
      'mode=edit только для неопубликованной версии и template_draft = изменение (engineer); иначе view.',
      'capabilities.deleteDraft=false, если версия используется квартирой или незавершённой работой (versionUse).',
      'Каналы многоканальных позиций отдаются нормализованными (ensureChannels).',
      'capabilities.versionDecisions – «Решения по квартирам» в режиме «Только чтение»: template_assign = изменение и hasVersionDecisions (последняя опубликованная vN>1 и есть начатые квартиры без решения). Диалог и решения – getTemplateVersionDecisions / decideTemplateVersion (UC-04).',
      'capabilities.versionReport – «Отчёт изменений» при version > 1 и в просмотре, и в черновике; для черновика оболочка передаёт живую модель в getTemplateVersionReport.draft.',
    ],
  },
  {
    operationId: 'reserveTemplatePositionCode',
    method: 'POST',
    path: '/objects/{objectId}/templates/{templateId}/position-codes',
    tag: 'templateEditor',
    summary:
      'Выдать код и positionId новой позиции. Код «сгорает» сразу, даже если черновик не сохранят',
    roles: ['engineer'],
    request: {
      params: { objectId: { type: 'string' }, templateId: { type: 'string' } },
      body: 'ReservePositionCodeRequest',
    },
    response: { 201: 'ReservedPositionCode' },
    errors: [
      ...commonErrors,
      { code: 'FORBIDDEN', reason: 'TEMPLATE_EDIT_DENIED' },
      { code: 'CONFLICT', reason: 'TEMPLATE_PUBLISHED' },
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
    method: 'PUT',
    path: '/objects/{objectId}/templates/{templateId}/draft',
    tag: 'templateEditor',
    summary: 'Сохранить рабочий черновик целиком («Сохранить черновик»)',
    roles: ['engineer'],
    request: {
      params: { objectId: { type: 'string' }, templateId: { type: 'string' } },
      body: 'SaveTemplateDraftRequest',
    },
    response: { 200: 'TemplateEditorView' },
    errors: [
      ...commonErrors,
      { code: 'FORBIDDEN', reason: 'TEMPLATE_EDIT_DENIED' },
      { code: 'CONFLICT', reason: 'TEMPLATE_PUBLISHED' },
      { code: 'CONFLICT', reason: 'STALE_REVISION' },
      { code: 'CONFLICT', reason: 'CODE_NOT_RESERVED' },
      { code: 'CONFLICT', reason: 'CODE_CHANGED' },
      { code: 'VALIDATION', reason: 'TEMPLATE_STRUCTURE' },
    ],
    rules: [
      'Бизнес-валидация (validateTemplate) сохранение НЕ блокирует — как в прототипе; проверяется при публикации.',
      'VALIDATION TEMPLATE_STRUCTURE: лимиты (позиции ≤300, комнаты ≤100), комната r0, известная модель того же типа, известные комнаты, формат кода, каналы по числу logicalDevices.',
      'id, family, obj, version, published и атрибуция берутся с сервера, из тела игнорируются.',
      'Пустые комментарии к ярлыкам удаляются; штамп updated* ставится, только если содержимое изменилось.',
      'Аудит «Сохранён черновик {name} v{N}» — при каждом сохранении.',
    ],
  },
  {
    operationId: 'previewLayoutRevision',
    method: 'POST',
    path: '/objects/{objectId}/templates/{templateId}/layout-revisions/preview',
    tag: 'templateEditor',
    summary: 'Окно «Выпуск редакции vN.M»: что изменилось и какие комплекты затронет',
    roles: ['engineer'],
    request: {
      params: { objectId: { type: 'string' }, templateId: { type: 'string' } },
      body: 'LayoutRevisionRequest',
    },
    response: { 200: 'LayoutRevisionPreview' },
    errors: [
      ...commonErrors,
      { code: 'FORBIDDEN', reason: 'LAYOUT_REVISION_DENIED' },
      { code: 'VALIDATION', reason: 'LAYOUT_NOT_ONLY' },
      { code: 'VALIDATION', reason: 'LAYOUT_NO_CHANGES' },
      { code: 'VALIDATION', reason: 'TEMPLATE_STRUCTURE' },
    ],
    rules: [
      'Доступно инженеру объекта для последней опубликованной версии семьи (canLayoutRevision).',
      'Отличие от опубликованной версии допускается только в pins/image/pinSize (nonLayout); пустые комментарии отбрасываются.',
      'Квартиры версии без жильцов: updated = !sealed && !shipped; ready = sealed && !shipped; shipped.',
    ],
  },
  {
    operationId: 'publishLayoutRevision',
    method: 'POST',
    path: '/objects/{objectId}/templates/{templateId}/layout-revisions',
    tag: 'templateEditor',
    summary: 'Опубликовать редакцию размещения vN.M',
    roles: ['engineer'],
    request: {
      params: { objectId: { type: 'string' }, templateId: { type: 'string' } },
      body: 'PublishLayoutRevisionRequest',
    },
    response: { 200: 'TemplateEditorView' },
    errors: [
      ...commonErrors,
      { code: 'FORBIDDEN', reason: 'LAYOUT_REVISION_DENIED' },
      { code: 'CONFLICT', reason: 'STALE_REVISION' },
      { code: 'VALIDATION', reason: 'LAYOUT_REASON_REQUIRED' },
      { code: 'VALIDATION', reason: 'LAYOUT_REASON_TOO_LONG' },
      { code: 'VALIDATION', reason: 'LAYOUT_NOT_ONLY_SHORT' },
      { code: 'VALIDATION', reason: 'LAYOUT_NO_CHANGES' },
      { code: 'VALIDATION', reason: 'TEMPLATE_STRUCTURE' },
    ],
    rules: [
      'Шаблон: rev+1, layoutAt, revision {rev, at, by, byName, reason, summary}; предыдущие редакции не хранятся.',
      'Неопечатанные комплекты: размещение копируется в snapshot (и changeWork.target той же версии), layoutNote {seen:false}; документ квартиры становится недействительным по layoutKey (tpl|rev) — его формируют заново.',
      'Опечатанные/отгруженные комплекты блокированы: не меняются, получают пометку layoutPending.',
      'Черновики следующих версий семьи: размещение переносится, если не правилось относительно базы; иначе layoutBehind (повторить вручную).',
      'Аудит «Опубликована редакция …»; ответ содержит result {updated, ready, shipped, reset, drafts, behind} и message для тоста.',
    ],
  },
  {
    operationId: 'previewLayoutRevision',
    method: 'POST',
    path: '/objects/{objectId}/templates/{templateId}/layout-revisions/preview',
    tag: 'templateEditor',
    summary: 'Окно «Выпуск редакции vN.M»: что изменилось и какие комплекты затронет',
    roles: ['engineer'],
    request: {
      params: { objectId: { type: 'string' }, templateId: { type: 'string' } },
      body: 'LayoutRevisionRequest',
    },
    response: { 200: 'LayoutRevisionPreview' },
    errors: [
      ...commonErrors,
      { code: 'FORBIDDEN', reason: 'LAYOUT_REVISION_DENIED' },
      { code: 'VALIDATION', reason: 'LAYOUT_NOT_ONLY' },
      { code: 'VALIDATION', reason: 'LAYOUT_NO_CHANGES' },
      { code: 'VALIDATION', reason: 'TEMPLATE_STRUCTURE' },
    ],
    rules: [
      'Доступно инженеру объекта для последней опубликованной версии семьи (canLayoutRevision).',
      'Отличие от опубликованной версии допускается только в pins/image/pinSize (nonLayout); пустые комментарии отбрасываются.',
      'Квартиры версии без жильцов: updated = !sealed && !shipped; ready = sealed && !shipped; shipped.',
    ],
  },
  {
    operationId: 'publishLayoutRevision',
    method: 'POST',
    path: '/objects/{objectId}/templates/{templateId}/layout-revisions',
    tag: 'templateEditor',
    summary: 'Опубликовать редакцию размещения vN.M',
    roles: ['engineer'],
    request: {
      params: { objectId: { type: 'string' }, templateId: { type: 'string' } },
      body: 'PublishLayoutRevisionRequest',
    },
    response: { 200: 'TemplateEditorView' },
    errors: [
      ...commonErrors,
      { code: 'FORBIDDEN', reason: 'LAYOUT_REVISION_DENIED' },
      { code: 'CONFLICT', reason: 'STALE_REVISION' },
      { code: 'VALIDATION', reason: 'LAYOUT_REASON_REQUIRED' },
      { code: 'VALIDATION', reason: 'LAYOUT_REASON_TOO_LONG' },
      { code: 'VALIDATION', reason: 'LAYOUT_NOT_ONLY_SHORT' },
      { code: 'VALIDATION', reason: 'LAYOUT_NO_CHANGES' },
      { code: 'VALIDATION', reason: 'TEMPLATE_STRUCTURE' },
    ],
    rules: [
      'Шаблон: rev+1, layoutAt, revision {rev, at, by, byName, reason, summary}; предыдущие редакции не хранятся.',
      'Неопечатанные комплекты: размещение копируется в snapshot (и changeWork.target той же версии), layoutNote {seen:false}; документ квартиры становится недействительным по layoutKey (tpl|rev) — его формируют заново.',
      'Опечатанные/отгруженные комплекты блокированы: не меняются, получают пометку layoutPending.',
      'Черновики следующих версий семьи: размещение переносится, если не правилось относительно базы; иначе layoutBehind (повторить вручную).',
      'Аудит «Опубликована редакция …»; ответ содержит result {updated, ready, shipped, reset, drafts, behind} и message для тоста.',
    ],
  },
]);
