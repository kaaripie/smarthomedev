/**
 * Описание операций API ЛК области «Шаблоны» для Go-разработчиков. Пути – те же, что использует
 * клиент applicationApi (templateApplicationRoutes), базовый путь – VITE_API_BASE_URL
 * (по умолчанию /api/cabinet/v1). Все вызовы – POST JSON; актор берётся из сессии, команды
 * передают expectedRevision и возвращают revision. Ошибка: { error: { code, reason, message, details? } }.
 */
import { templateApplicationRoutes as routes } from './routes.ts';

export const TEMPLATE_VERSION_ACTIONS = Object.freeze([
  'open',
  'report',
  'decisions',
  'delete',
  'export',
  'showApplied',
]);
export const TEMPLATE_FAMILY_ACTIONS = Object.freeze([
  'archive',
  'restore',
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
      archived: { type: 'boolean' },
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

const readTemplates = ['admin', 'rp', 'engineer'];
const write = ['engineer'];
const writeErrors = [
  { code: 'FORBIDDEN', reason: 'TEMPLATES_WRITE_DENIED' },
  { code: 'NOT_FOUND', reason: 'OBJECT_NOT_FOUND' },
  { code: 'CONFLICT', reason: 'REVISION_MISMATCH' },
];
/** Ошибка операции в описании контракта. */
interface ContractError {
  code: string;
  reason: string;
  message?: string;
  details?: unknown;
}

const command = (
  operationId: keyof typeof routes,
  summary: string,
  body: Record<string, unknown>,
  response: Record<string, unknown>,
  errors: ContractError[],
  rules: string[] = [],
) => ({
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
    roles: readTemplates,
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
      'blockers.newVersion (NO_PUBLISHED_VERSION) – в семействе нет опубликованной версии; (FAMILY_ARCHIVED) – семейство в архиве, сначала restore.',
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
      { code: 'CONFLICT', reason: 'FAMILY_ARCHIVED' },
    ],
    [
      'Архивное семейство – CONFLICT FAMILY_ARCHIVED (и для существующего черновика): сначала restoreTemplateFamily.',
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
    'archiveTemplateFamily',
    'Архивировать семейство для новых назначений и смены шаблона',
    { familyId: 'string' },
    { changed: 'boolean' },
    [{ code: 'NOT_FOUND', reason: 'TEMPLATE_FAMILY_NOT_FOUND' }],
    [],
  ),
  command(
    'restoreTemplateFamily',
    '«Вернуть из архива»: семейство снова доступно для назначения и смены шаблона',
    { familyId: 'string' },
    { changed: 'boolean', message: 'string?' },
    [{ code: 'NOT_FOUND', reason: 'TEMPLATE_FAMILY_NOT_FOUND' }],
    [
      'Право – как у archiveTemplateFamily. Действие restore в allowedActions только у архивного семейства.',
      'Версии, назначения квартир, решения по версиям и коды не меняются; к назначению доступна последняя опубликованная версия.',
      'Повтор по неархивному семейству – успех, changed: false, ревизия прежняя. Аудит «Возвращён из архива шаблон <имя>».',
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
  {
    operationId: 'previewTemplatePublish',
    method: 'POST',
    path: routes.previewTemplatePublish,
    tag: 'templates',
    summary: '«Опубликовать» в редакторе: проверка сохранённого черновика и данные модалки выпуска',
    roles: write,
    request: { body: { objectId: 'string', templateId: 'string' } },
    response: {
      200: {
        revision: 'integer',
        ok: 'boolean',
        title: "'Проверьте шаблон' | 'Выпуск версии v<N>'",
        errors: 'string[] (ok=false)',
        report:
          '{ title, rows: [{ label, type, categories }] } | null (ok=true, только version > 1)',
        reasonLabel: 'string',
        reasonMaxLength: 4000,
        notice: 'string',
        submit: "'Опубликовать'",
      },
    },
    errors: [...writeErrors, { code: 'CONFLICT', reason: 'TEMPLATE_PUBLISHED' }],
    rules: [
      'Проверяется сохранённый черновик (редактор сохраняет несохранённые правки до вызова).',
      'Ошибки в порядке 8.12: validateTemplate, codeIssues (коды позиций против baseSnapshot и реестра кодов семейства), «Нужна хотя бы одна голова».',
      'Отчёт – configDiff(baseSnapshot || предыдущая опубликованная, черновик) с категориями работ changeWorkCategories.',
    ],
  },
  command(
    'publishTemplate',
    '«Опубликовать» в модалке «Выпуск версии vN»',
    { templateId: 'string', reason: 'string 1..4000 (после trim)' },
    { templateId: 'string', version: 'integer', updatedIds: 'string[]', message: 'string' },
    [
      { code: 'VALIDATION', reason: 'REASON_REQUIRED', message: 'Обоснование обязательно' },
      { code: 'VALIDATION', reason: 'REASON_TOO_LONG' },
      {
        code: 'VALIDATION',
        reason: 'TEMPLATE_INVALID',
        message: 'первая ошибка проверки',
        details: '{ errors: string[] }',
      },
      { code: 'CONFLICT', reason: 'TEMPLATE_PUBLISHED' },
    ],
    [
      'Проверки повторяются на сервере в момент выпуска, права – по текущей сессии.',
      'Сохраняются reason, changeReport (version > 1), publishedAt/By/ByName/ByEmail; коды позиций закрепляются в реестре семейства.',
      'Автоматически получают версию (как assignConfig без сохранения прогресса) квартиры этого объекта на более ранней версии семейства: без жителя, не начатые (нет started/paused/sealed/shipped, привязок и шагов), без сервиса, доработки, ожидания и активной работы изменения. Остальные – решение инженера (UC-04).',
      'Аудит «Выпущена <имя> vN; основание: <обоснование>; автоматически обновлено неначатых квартир: <число>». Ответ message – «Версия опубликована. Автоматически обновлено: <число>».',
    ],
  ),
  {
    operationId: 'getTemplateVersionReport',
    method: 'POST',
    path: routes.getTemplateVersionReport,
    tag: 'templates',
    summary: '«Отчёт» версии в списке и «Отчёт изменений» в редакторе',
    roles: ['admin', 'rp', 'engineer'],
    request: {
      body: {
        objectId: 'string',
        templateId: 'string',
        draft:
          'TemplateDraft? (только неопубликованная версия: живой несохранённый черновик редактора)',
      },
    },
    response: {
      200: {
        revision: 'integer',
        title: "'Отчёт · <имя> v<N>'",
        heading: "'Изменения и категории работ'",
        columns: 'string[3]',
        rows: '[{ label, type, categories }]',
        empty: 'string',
        reason: "'Обоснование выпуска: <обоснование | Заполняется при публикации>'",
      },
    },
    errors: [
      { code: 'NOT_FOUND', reason: 'TEMPLATE_NOT_FOUND' },
      { code: 'NOT_FOUND', reason: 'REPORT_NOT_AVAILABLE' },
      { code: 'VALIDATION', reason: 'DRAFT_MISMATCH' },
    ],
    rules: [
      'Только version > 1. Опубликованная версия – сохранённый changeReport, черновик – сравнение сохранённого состояния с baseSnapshot или предыдущей опубликованной.',
      'Как showVersionReport 8.12: для неопубликованной версии с draft сравнивается живой несохранённый черновик (содержимое: name, description, rooms, positions, scenarios, engineerChecks, offlineChecks, extra, pins, image, notes); id/family/obj/version/baseSnapshot/reason – из сохранённого состояния. Это query: ничего не сохраняется, revision не меняется. Для опубликованной версии draft игнорируется (сохранённый changeReport).',
    ],
  },
  {
    operationId: 'getTemplateVersionDecisions',
    method: 'POST',
    path: routes.getTemplateVersionDecisions,
    tag: 'templates',
    summary: '«Решения по квартирам» у последней опубликованной версии (UC-04)',
    roles: write,
    request: { body: { objectId: 'string', templateId: 'string' } },
    response: {
      200: {
        revision: 'integer',
        title: "'Решения по квартирам · v<N>'",
        templateId: 'string',
        version: 'integer',
        intro: 'string',
        rows: '[{ id, number, version, keepVersion, state }]',
      },
    },
    errors: [...writeErrors, { code: 'NOT_FOUND', reason: 'DECISIONS_NOT_AVAILABLE' }],
    rules: [
      'Квартиры – versionDecisionRequired: начатые, без жителя, на более ранней версии семейства, без замены шаблона и без принятого решения по этой версии; сортировка по номеру.',
      'Решения выполняет decideTemplateVersion (choice apply | keep, reason для keep обязателен) – тот же контракт, что в карточке квартиры.',
    ],
  },
  {
    operationId: 'previewTemplateImport',
    method: 'POST',
    path: routes.previewTemplateImport,
    tag: 'templates',
    summary: '«Импорт файлов»: проверка выбранных JSON-файлов шаблонов (proto showImportReview)',
    roles: write,
    request: {
      body: {
        objectId: 'string',
        files: '[{ name: string, size: integer, text: string }] (1…30)',
      },
    },
    response: {
      200: {
        revision: 'integer',
        title: "'Импорт шаблонов'",
        intro:
          "'Выбрано файлов: N. Успешно прочитано: M. Каждый файл создаст независимый черновик в выбранном объекте.'",
        notice: 'string',
        submit: "'Импортировать выбранные' | null (нет корректных файлов)",
        items:
          '[{ index, file, ok, error, badge: Готов|Ошибка, name?, sourceVersion?, summary?, counts?, devices?, scenarios? }]',
      },
    },
    errors: [
      { code: 'UNAUTHENTICATED', reason: 'UNKNOWN_ACTOR' },
      { code: 'FORBIDDEN', reason: 'TEMPLATES_WRITE_DENIED' },
      { code: 'NOT_FOUND', reason: 'OBJECT_NOT_FOUND' },
      { code: 'VALIDATION', reason: 'IMPORT_FILES_REQUIRED' },
      {
        code: 'VALIDATION',
        reason: 'IMPORT_TOO_MANY_FILES',
        message: 'Можно загрузить до 30 файлов за один раз',
      },
    ],
    rules: [
      'Query под правом записи (allow(engineer)): ничего не сохраняется, revision не меняется.',
      'Один файл – один шаблон. Ошибка файла не прерывает проверку остальных: items[].error – «Размер больше 2,5 МБ» (заявленный size или UTF-8 длина text > 2 500 000 байт), «Файл не прочитан», «Файл не является корректным JSON», «Неизвестный формат (ожидается salut-template-ui-v8.0)», ошибки normalizeTemplate/validateTemplate 8.12 через «; ».',
      'Формат файла: { format: salut-template-ui-v8.0, catalog?, sourceVersion?, template }. Совместимость со старыми форматами не поддерживается.',
      'Тело запроса до 30 × 2,5 МБ текста: лимит тела HTTP на сервере должен это допускать.',
    ],
  },
  command(
    'commitTemplateImport',
    '«Импортировать выбранные» (proto commitImport)',
    {
      files: 'те же [{ name, size, text }], что в previewTemplateImport',
      selected: 'integer[] – индексы выбранных корректных файлов',
    },
    { created: '[{ templateId, name, file }]', message: "'Импортировано черновиков: N'" },
    [
      {
        code: 'VALIDATION',
        reason: 'IMPORT_NOTHING_SELECTED',
        message: 'Выберите хотя бы один корректный файл',
      },
      { code: 'CONFLICT', reason: 'IMPORT_FILE_INVALID' },
      { code: 'VALIDATION', reason: 'IMPORT_TOO_MANY_FILES' },
    ],
    [
      'Сервер разбирает тексты заново; выбранный файл с ошибкой отклоняет команду целиком (CONFLICT), ничего не создаётся.',
      'Каждый файл – независимое семейство: id = family = новый id, obj = objectId запроса, version 1, published false, sourceVersion = версия из файла; имя «<имя> • импорт» (затем « 2», « 3»… при совпадении в объекте), не длиннее 160 символов.',
      'Из файла переносится только содержимое по белому списку: name, description, notes, rooms, positions (type, code, name, room, model, parent, params, apply, channels), scenarios (поля схемы сценария), pins, pinSize, image, extra, offlineChecks, engineerChecks (id, title, text, mode), codeSeq. Атрибуция, снимки, отчёты, ревизии и прочие поля файла (в т. ч. персональные) отбрасываются; created*/updated* – актор сессии.',
      'positionId = <templateId>:<code>, коды закрепляются в codeLedger семейства (сохранение черновика редактором).',
      'Существующие шаблоны не перезаписываются; назначения квартир и экземпляры не импортируются. Аудит «Импортировано независимых шаблонов: N».',
    ],
  ),
  {
    operationId: 'getTemplateAppliedApartments',
    method: 'POST',
    path: routes.getTemplateAppliedApartments,
    tag: 'templates',
    summary: 'Число в колонке «Квартиры» списка шаблонов (proto showApplied)',
    roles: readTemplates,
    request: { body: { objectId: 'string', templateId: 'string' } },
    response: {
      200: {
        revision: 'integer',
        templateId: 'string',
        title: "'<имя> · v<N>'",
        intro:
          "'Применён к квартирам: N. Учтено фактическое назначение этой версии; публикация других версий не меняет число.'",
        columns: "['Квартира', 'Комплект', 'Отгрузка']",
        rows: '[{ id, number, kitKey: design|ready|assembly|pause|packed, kitLabel, delivery: resident|shipped|none, deliveryLabel }]',
      },
    },
    errors: [
      { code: 'FORBIDDEN', reason: 'TEMPLATES_READ_DENIED' },
      { code: 'FORBIDDEN', reason: 'ACCOUNT_INACTIVE' },
      { code: 'UNAUTHENTICATED', reason: 'UNKNOWN_ACTOR' },
      { code: 'NOT_FOUND', reason: 'OBJECT_NOT_FOUND' },
      { code: 'NOT_FOUND', reason: 'TEMPLATES_NOT_SUPPORTED' },
      { code: 'NOT_FOUND', reason: 'TEMPLATE_NOT_FOUND' },
    ],
    rules: [
      'Список доступен на чтение всем, кто может просматривать шаблоны выбранного объекта. Операция не меняет данные.',
      'Строки – квартиры объекта с tpl = templateId (фактическое назначение), число совпадает с appliedCount списка.',
    ],
  },
  {
    operationId: 'dismissLayoutNote',
    method: 'POST',
    path: routes.dismissLayoutNote,
    tag: 'templates',
    summary:
      '«Понятно» в пометке «Размещение обновлено» карточки квартиры (proto dismissLayoutNote)',
    roles: ['admin', 'rp', 'engineer', 'tech'],
    request: {
      body: { objectId: 'string', rowId: 'string', expectedRevision: 'integer' },
    },
    response: { 200: { revision: 'integer', rowId: 'string' } },
    errors: [
      { code: 'UNAUTHENTICATED', reason: 'NO_ACTOR' },
      { code: 'FORBIDDEN', reason: 'LAYOUT_NOTICE_DENIED' },
      { code: 'NOT_FOUND', reason: 'APARTMENT_NOT_FOUND' },
      { code: 'CONFLICT', reason: 'LAYOUT_NOTICE_GONE' },
      { code: 'CONFLICT', reason: 'REVISION_MISMATCH' },
    ],
    rules: [
      'Доступно стороне интегратора (у учётной записи нет dev/manager) с доступом к объекту; застройщик пометок не видит и команду получает FORBIDDEN.',
      'Меняется только layoutNote.seen = true; snapshot, пломба, документы и архив не меняются.',
      'GET /registry: rows[].layoutNotices = [{ kind: updated|pending, title, at?, summary?, text, action?, rowId }] по proto layoutNoticeHTML – updated для неопечатанного и неотгруженного с layoutNote.seen=false, pending для опечатанного/отгруженного с layoutPending; стороне застройщика всегда [].',
    ],
  },
]);
