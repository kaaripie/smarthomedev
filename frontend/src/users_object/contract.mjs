// Контракт UC-01 для Go-разработчиков (документ в коде; в сборку не подключается).
// Транспорт – общий API кабинета: POST {base}/api/cabinet/v1{path}, JSON, X-CSRF-Token, сессия
// по cookie; актор и роли берутся из доверенной сессии (УД за API ЛК), а не из тела запроса.
// Ошибки – { error: { code, reason, message, details } }: 401 AUTH_REQUIRED, 403 FORBIDDEN,
// 409 CONFLICT (ревизия, дубль, занятый идентификатор), 422 VALIDATION.
import { usersObjectRequestFields, usersObjectRoutes } from './routes.mjs';

const all = ['admin', 'rp', 'engineer', 'tech', 'dev', 'manager'];
const level = "'none' | 'read' | 'write'";

const spec = {
  getWorkspace: {
    tag: 'workspace',
    summary: 'Аккаунт, доступные объекты, меню разделов и права по выбранному объекту',
    roles: all,
    response: {
      account: '{ id, displayName, email, initials, roles, roleLabels, side, active }',
      role: 'основная роль: admin > rp > engineer > tech > dev > manager',
      registryRole: "'admin'|'rp'|'engineer'|'tech'|null – роль для операций реестра",
      objects: "Array<{ id, name, type: 'apt'|'hotel' }>",
      objectId: 'запрошенный objectId (как есть)',
      selectedObjectId: 'objectId, если доступен, иначе null – никогда не подменяется',
      defaultObjectId: 'первый доступный объект или null (подсказка оболочке)',
      objectPlaceholder: '"Нет доступных объектов" | null',
      canCreateObject: 'boolean',
      sections: "Array<{ id: 'apartments'|'templates'|'shipments'|'users'|'info'|'hotel', label }>",
      capabilities: `Record<ключ ACCESS_MATRIX, ${level}>`,
      screen: "{ screen, title?, hint? } – 'empty' (запрет), 'hotel', иначе запрошенная страница",
      crumb: 'string',
      profileMenu: 'Array<{ id, label }>',
      revision: 'integer',
    },
    errors: ['AUTH_REQUIRED'],
    rules: [
      'objects: неактивный – []; Администратор – все; остальные – назначенные.',
      'Права: максимум по ролям аккаунта; объектные ключи – только при доступе к объекту.',
      'Квартирный объект: Квартиры; Шаблоны (templates ≥ чтение); Отгрузки (rp/dev/admin); Пользователи (object_users ≥ чтение); Об объекте.',
      'Гостиничный объект: Помещения; Пользователи (если есть право); Об объекте.',
      'Запрет показывается экраном: «Аккаунт деактивирован / Выберите другой демо-вход.», «Нет доступных объектов / Обратитесь к Администратору.».',
    ],
  },
  listObjectTeam: {
    tag: 'team',
    summary: 'Команда объекта в области видимости аккаунта',
    roles: ['admin', 'rp', 'engineer', 'dev'],
    response: {
      objectName: 'string',
      summary: '«<объект> · В команде N[ · РП a · Инженеры b · Наладчики c]»',
      actions: "Array<'editTeam'|'openAllPeople'> – выдаются только реализованные",
      manageableRoles: 'Role[]',
      roleFilterOptions: 'Array<{ id: "" | Role, label }>',
      items:
        "Array<{ id, name, email, roleLabels, actions: Array<'viewAccountRoles'|'revokeObjectAccess'> }>",
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN'],
    rules: [
      'Список: активные, назначенные на объект, canSee.',
      'filterRole и q (ФИО или email, без учёта регистра) фильтруют список; счётчики – по всей команде.',
      'Счётчики ролей – только для стороны интегратора.',
      'revokeObjectAccess: object_users = изменение и canManage.',
    ],
  },
  getAccountRoles: {
    tag: 'team',
    summary: 'Роли аккаунта (только чтение) и его объекты в области видимости',
    roles: ['admin', 'rp', 'engineer', 'dev'],
    response: { person: '{ id, name, email, roleLabels }', objects: 'string[] – названия' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN'],
    rules: [
      'canReadAccount: account_roles ≥ чтение и (Администратор или участник объекта и canSee).',
    ],
  },
  getObjectInfo: {
    tag: 'objects',
    summary: 'Карточка объекта',
    roles: all,
    response: {
      object: '{ id, name, type, address, customer, integrator }',
      editable: 'boolean – только Администратор',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN'],
    rules: ['Нет доступа к объекту – FORBIDDEN без данных.'],
  },
  getProfile: {
    tag: 'profile',
    summary: 'Мой профиль; контакт для жителей – только у менеджера застройщика',
    roles: all,
    response: {
      account: 'как в getWorkspace',
      actions: 'string[]',
      clientContact: '{ name, phone, email, hours } | null',
      integration: '{ title, status, serviceHome } | null – метаданные рабочей среды, без токенов',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN'],
    rules: ['Неактивный аккаунт – FORBIDDEN.', 'Токены и секреты интеграции в ответ не входят.'],
  },
  revokeObjectAccess: {
    tag: 'team',
    summary: 'Убрать сотрудника из объекта (роли и другие объекты сохраняются)',
    roles: ['admin', 'rp', 'dev'],
    response: { changedIds: 'string[]', pendingApartmentIds: 'string[]', revision: 'integer' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT'],
    rules: [
      'Начатые и не упакованные работы исполнителя на объекте (или с идущими сервисными работами) переводятся в «ждёт безопасной точки» (pending + paused).',
      'Аудит: «Отозван доступ <email>».',
    ],
  },
  updateObjectInfo: {
    tag: 'objects',
    summary: 'Изменить наименование, адрес и заказчика объекта',
    roles: ['admin'],
    response: { object: '{ id, name, type }', revision: 'integer' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      '«Укажите наименование, адрес и заказчика»; «Объект с таким наименованием уже есть» (без учёта регистра, кроме себя).',
      'Длины: 160 / 300 / 200.',
    ],
  },
  updateClientContact: {
    tag: 'profile',
    summary: 'Контакты менеджера для жителей',
    roles: ['manager'],
    response: { clientContact: '{ name, phone, email, hours }', revision: 'integer' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      'Телефон: 10–15 цифр, допустимы +, пробелы, скобки и дефис; e-mail – формат; нужен телефон или e-mail.',
    ],
  },
  reserveObjectId: {
    tag: 'objects',
    summary: 'Зарезервировать идентификатор нового объекта при открытии окна «Добавить объект»',
    roles: ['admin'],
    response: { objectId: 'string', integrator: 'string', revision: 'integer' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT'],
    rules: ['Счётчик увеличивается при каждом открытии окна, как в прототипе.'],
  },
  createObject: {
    tag: 'objects',
    summary: 'Создать объект',
    roles: ['admin'],
    response: { object: '{ id, name, type }', page: "'apartments'|'hotel'", revision: 'integer' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      'Проверки как у updateObjectInfo; «Идентификатор уже занят, откройте окно заново».',
      'После создания оболочка переходит на объект и страницу page.',
    ],
  },
};

export const operations = Object.freeze(
  Object.entries(usersObjectRoutes).map(([operationId, path]) => ({
    operationId,
    method: 'POST',
    path: `/api/cabinet/v1${path}`,
    request: { body: usersObjectRequestFields[operationId] },
    ...spec[operationId],
  })),
);
