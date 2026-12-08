/**
 * Описание операций API ЛК области «Шаблоны» для Go-разработчиков. Пути – те же, что использует
 * клиент applicationApi (templateApplicationRoutes), базовый путь – VITE_API_BASE_URL
 * (по умолчанию /api/cabinet/v1). Все вызовы – POST JSON; актор берётся из сессии, команды
 * передают expectedRevision и возвращают revision. Ошибка: { error: { code, reason, message, details? } }.
 */
import { templateApplicationRoutes as routes } from './application-methods.mjs';

export const TEMPLATE_VERSION_ACTIONS = Object.freeze([
  'open',
  'report',
  'decisions',
  'delete',
  'export',
  'showApplied',
]);
export const TEMPLATE_FAMILY_ACTIONS = Object.freeze([
  'newVersion',
  'duplicate',
  'rename',
  'delete',
]);

const attributionSchema = {
  type: 'object',
  required: ['person', 'at', 'label', 'dateLabel'],
  properties: {
    person: {
      type: ['object', 'null'],
      required: ['id', 'name', 'email', 'active'],
      properties: {
        id: { type: ['string', 'null'] },
        name: { type: 'string' },
        email: { type: ['string', 'null'] },
        active: { type: ['boolean', 'null'] },
      },
    },
    at: { type: ['string', 'null'], format: 'date-time' },
    label: {
      type: 'string',
      description: '«<ФИО> · дд.мм.гггг, чч:мм МСК» или «Не зафиксировано»',
    },
    dateLabel: { type: 'string', description: '«дд.мм.гггг, чч:мм МСК» или «Не зафиксировано»' },
  },
};

const blockersSchema = {
  type: 'object',
  description:
    'Действие из allowedActions, которое сейчас недоступно: { action: { reason, message } }',
  additionalProperties: {
    type: 'object',
    required: ['reason', 'message'],
    properties: { reason: { type: 'string' }, message: { type: 'string' } },
  },
};

export const templateSchemas = Object.freeze({
  Attribution: attributionSchema,
  TemplateVersionSummary: {
    type: 'object',
    required: [
      'id',
      'familyId',
      'version',
      'label',
      'status',
      'statusLabel',
      'attribution',
      'appliedCount',
      'positionsCount',
      'scenariosCount',
      'allowedActions',
      'blockers',
    ],
    properties: {
      id: { type: 'string' },
      familyId: { type: 'string' },
      version: { type: 'integer', minimum: 1 },
      label: { type: 'string', description: 'v<N> или v<N>.<rev>' },
      status: { enum: ['draft', 'published'] },
      statusLabel: { enum: ['Черновик', 'Опубликована'] },
      attribution: attributionSchema,
      appliedCount: {
        type: 'integer',
        minimum: 0,
        description: 'Квартиры с фактическим a.tpl = id',
      },
      positionsCount: { type: 'integer', minimum: 0, description: 'Физические позиции' },
      scenariosCount: { type: 'integer', minimum: 0 },
      allowedActions: { type: 'array', items: { enum: TEMPLATE_VERSION_ACTIONS } },
      blockers: blockersSchema,
    },
  },
  TemplateFamily: {
    type: 'object',
    required: ['familyId', 'name', 'attribution', 'allowedActions', 'blockers', 'versions'],
    properties: {
      familyId: { type: 'string' },
      name: { type: 'string' },
      duplicateSource: {
        type: ['object', 'null'],
        description:
          'Основа «Дублировать шаблон» (последняя по номеру версия); только для engineer',
        properties: {
          templateId: { type: 'string' },
          version: { type: 'integer' },
          published: { type: 'boolean' },
        },
      },
      attribution: attributionSchema,
      allowedActions: { type: 'array', items: { enum: TEMPLATE_FAMILY_ACTIONS } },
      blockers: blockersSchema,
      versions: { type: 'array', items: { $ref: '#/components/schemas/TemplateVersionSummary' } },
    },
  },
  TemplateFamilyList: {
    type: 'object',
    required: ['object', 'mode', 'subtitle', 'capabilities', 'query', 'families'],
    properties: {
      object: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
      mode: { enum: ['manage', 'view'] },
      subtitle: { type: 'string' },
      capabilities: {
        type: 'object',
        properties: {
          create: { type: 'boolean' },
          import: { type: 'boolean' },
          export: { type: 'boolean' },
        },
      },
      query: { type: 'string' },
      families: { type: 'array', items: { $ref: '#/components/schemas/TemplateFamily' } },
    },
  },
});

const write = ['engineer'];
const writeErrors = [
  { code: 'FORBIDDEN', reason: 'TEMPLATES_WRITE_DENIED' },
  { code: 'NOT_FOUND', reason: 'OBJECT_NOT_FOUND' },
  { code: 'CONFLICT', reason: 'REVISION_MISMATCH' },
];
const command = (operationId, summary, body, response, errors, rules = []) => ({
  operationId,
  method: 'POST',
  path: routes[operationId],
  tag: 'templates',
  summary,
  roles: write,
  request: { body: { objectId: 'string', expectedRevision: 'integer', ...body } },
  response: { 200: { revision: 'integer', ...response } },
  errors: [...writeErrors, ...errors],
  rules,
});

export const templateOperations = Object.freeze([
  {
    operationId: 'listTemplateFamilies',
    method: 'POST',
    path: routes.listTemplateFamilies,
    tag: 'templates',
    summary: 'Страница «Шаблоны»: семейства и версии с правами на действия',
    roles: ['admin', 'rp', 'engineer'],
    request: {
      body: {
        objectId: 'string',
        q: { type: 'string', maxLength: 200, description: 'Подстрока «<имя> v<версия>»' },
      },
    },
    response: { 200: 'TemplateFamilyList + revision' },
    errors: [
      { code: 'UNAUTHENTICATED', reason: 'UNKNOWN_ACTOR' },
      { code: 'FORBIDDEN', reason: 'ACCOUNT_INACTIVE' },
      { code: 'FORBIDDEN', reason: 'TEMPLATES_READ_DENIED' },
      { code: 'NOT_FOUND', reason: 'OBJECT_NOT_FOUND' },
      { code: 'NOT_FOUND', reason: 'TEMPLATES_NOT_SUPPORTED' },
      { code: 'VALIDATION', reason: 'QUERY_INVALID' },
    ],
    rules: [
      'Чтение – по ACCESS_MATRIX.templates (admin, rp, engineer) при активном аккаунте и доступе к объекту; tech, dev, manager – FORBIDDEN.',
      'Изменяющие действия (allowedActions кроме open) – только при роли engineer; admin не наследует (allow("engineer")).',
      'Семейства – в порядке создания (первое появление в каталоге), только текущий объект; версии – по убыванию номера.',
      'appliedCount – квартиры объекта с фактическим назначением этой версии (a.tpl), а не «последней опубликованной».',
      'report – только version > 1; decisions – только у последней опубликованной версии > 1 при наличии квартир, требующих решения (versionDecisionRequired).',
      'blockers.delete (VERSION_IN_USE / TEMPLATE_IN_USE) – версия назначена, лежит в снимке квартиры или в незавершённой работе (versionUse).',
      'blockers.newVersion (NO_PUBLISHED_VERSION) – в семействе нет опубликованной версии.',
    ],
  },
  command(
    'createTemplate',
    '«Новый шаблон»: пустой черновик v1 отдельного семейства',
    { name: 'string ≤160' },
    { templateId: 'string', familyId: 'string', openTemplateId: 'string' },
    [
      { code: 'VALIDATION', reason: 'NAME_REQUIRED', message: 'Введите название' },
      {
        code: 'VALIDATION',
        reason: 'NAME_TOO_LONG',
        message: 'Название не должно превышать 160 символов',
      },
    ],
    ['Уникальность имени не проверяется (как в 8.12). Аудит «Создан шаблон <имя>».'],
  ),
  command(
    'createTemplateVersion',
    '«Новая версия»: черновик из последней опубликованной версии семейства',
    { familyId: 'string' },
    {
      templateId: 'string',
      openTemplateId: 'string',
      existingDraft: 'boolean',
      changed: 'boolean',
    },
    [
      { code: 'NOT_FOUND', reason: 'TEMPLATE_FAMILY_NOT_FOUND' },
      { code: 'CONFLICT', reason: 'NO_PUBLISHED_VERSION' },
    ],
    [
      'Если черновик семейства уже есть – возвращается он (existingDraft=true, ревизия не меняется).',
      'Номер = max(versionCounters[family], max версий) + 1: номера не переиспользуются после удаления.',
      'Аудит «Явно создана v<N> на основе v<M>».',
    ],
  ),
  command(
    'duplicateTemplateFamily',
    '«Дублировать шаблон»: отдельное семейство v1 (черновик) из последней по номеру версии',
    { familyId: 'string', sourceTemplateId: 'string', name: 'string ≤160' },
    { templateId: 'string', familyId: 'string', openTemplateId: 'string', message: 'string' },
    [
      {
        code: 'CONFLICT',
        reason: 'SOURCE_CHANGED',
        message: 'Состав версий изменился. Откройте дублирование заново',
      },
      { code: 'VALIDATION', reason: 'NAME_REQUIRED', message: 'Введите новое название' },
      {
        code: 'VALIDATION',
        reason: 'NAME_TOO_LONG',
        message: 'Название не должно превышать 160 символов',
      },
      {
        code: 'CONFLICT',
        reason: 'NAME_TAKEN',
        message: 'Выберите новое название: такое имя шаблона уже используется',
      },
    ],
    [
      'Имя уникально в объекте: trim, схлопывание пробелов, toLocaleLowerCase("ru-RU").',
      'Квартиры, история решений, changeReport, baseSnapshot, публикация и редакции размещения не копируются.',
    ],
  ),
  command(
    'renameTemplateFamily',
    '«Переименовать»: имя всех версий семейства, снимков квартир и работ',
    { familyId: 'string', name: 'string ≤160' },
    { changed: 'boolean' },
    [
      { code: 'VALIDATION', reason: 'NAME_REQUIRED', message: 'Введите название' },
      { code: 'NOT_FOUND', reason: 'TEMPLATE_FAMILY_NOT_FOUND' },
    ],
    [
      'Без новой конфигурации, проверок и работ; уникальность не проверяется (как в 8.12).',
      'Сервер пересчитывает подпись упаковки снимков (packingSignature, область assembly_finish).',
    ],
  ),
  command(
    'deleteTemplateFamily',
    '«Удалить шаблон»: все версии семейства',
    { familyId: 'string' },
    { removedTemplateIds: 'string[]', name: 'string' },
    [{ code: 'CONFLICT', reason: 'TEMPLATE_IN_USE', message: 'Шаблон используется' }],
    [
      'Аудит «Удалён шаблон <familyId>» (как в 8.12). История кодов и выполненных работ сохраняется.',
    ],
  ),
  command(
    'deleteTemplateVersion',
    '«Удалить» версию в списке (origin=list) или «Удалить черновик» в редакторе (origin=editor)',
    { templateId: 'string', origin: "'list' | 'editor'" },
    { openTemplateId: 'string | null', draftMessage: 'string' },
    [
      { code: 'NOT_FOUND', reason: 'TEMPLATE_NOT_FOUND' },
      {
        code: 'CONFLICT',
        reason: 'VERSION_IN_USE',
        message: 'Версия используется квартирой или незавершённой работой',
      },
      { code: 'CONFLICT', reason: 'TEMPLATE_PUBLISHED' },
    ],
    ['openTemplateId – последняя опубликованная версия семейства (куда перейти редактору).'],
  ),
]);
