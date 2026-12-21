// Контракт UC-01 для Go-разработчиков (документ в коде; в сборку не подключается).
// Транспорт – общий API кабинета: POST {base}/api/cabinet/v1{path}, JSON, X-CSRF-Token, сессия
// по cookie; актор и роли берутся из доверенной сессии (УД за API ЛК), а не из тела запроса.
// Ошибки – { error: { code, reason, message, details } }: 401 AUTH_REQUIRED, 403 FORBIDDEN,
// 409 CONFLICT (ревизия, дубль, занятый идентификатор), 422 VALIDATION.
import { usersObjectRequestFields, usersObjectRoutes } from './routes.ts';

const all = ['admin', 'rp', 'engineer', 'tech', 'manager'];
const level = "'none' | 'read' | 'write'";

const spec = {
  getWorkspace: {
    tag: 'workspace',
    summary: 'Аккаунт, доступные объекты, меню разделов и права по выбранному объекту',
    roles: all,
    response: {
      account: '{ id, displayName, email, initials, roles, roleLabels, side, active }',
      role: 'основная роль: admin > rp > engineer > tech > manager',
      registryRole: "'admin'|'rp'|'engineer'|'tech'|null – роль для операций реестра",
      objects: "Array<{ id, name, type: 'apt'|'hotel', archived?: true }>",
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
      'Квартирный объект: Квартиры; Шаблоны (templates ≥ чтение); Отгрузки (rp/admin); Пользователи (object_users ≥ чтение); Об объекте.',
      'Гостиничный объект: Помещения; Пользователи (если есть право); Об объекте.',
      'Запрет показывается экраном: «Аккаунт деактивирован / Выберите другой демо-вход.», «Нет доступных объектов / Обратитесь к Администратору.».',
    ],
  },
  listObjectTeam: {
    tag: 'team',
    summary: 'Команда объекта в области видимости аккаунта',
    roles: ['admin', 'rp', 'engineer'],
    response: {
      objectName: 'string',
      summary: '«<объект> · Пользователей в объекте: N»',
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
      'revokeObjectAccess: object_users = изменение и canManage; свою строку убрать нельзя.',
    ],
  },
  getAccountRoles: {
    tag: 'team',
    summary: 'Роли аккаунта (только чтение) и его объекты в области видимости',
    roles: ['admin', 'rp', 'engineer'],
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
      editable: 'boolean – только Администратор, объект не в архиве',
      lifecycle:
        "{ archived, apartments, shipped, actions: Array<'deleteObject'|'archiveObject'|'restoreObject'>, blockers: { deleteObject?: { reason: 'OBJECT_HAS_ACTIVE_WORK', message, apartments } } } – Р-04, Р-128",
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
    roles: ['admin', 'rp'],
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
  updateOrganizationContact: {
    tag: 'objects',
    summary: 'Сохранить контакты организации для жителей',
    roles: ['admin'],
    response: { residentContact: '{ phone, email, hours }', revision: 'integer' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: ['Организация определяется по доступному объекту. Необходим телефон или почта.'],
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
  deleteObject: {
    tag: 'objects',
    summary: 'Удалить объект без отгруженных квартир (Р-04)',
    roles: ['admin'],
    response: {
      objectId: 'string',
      deleted: 'true',
      apartments: 'integer – удалено квартир',
      message: 'string',
      revision: 'integer',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT'],
    rules: [
      'Отгруженная квартира (К9–К14) есть – 409, reason OBJECT_HAS_SHIPPED, details { shipped }; ничего не удаляется.',
      'Р-128: квартира вне К1/К2 или открытый сервис – 409 CONFLICT, reason OBJECT_HAS_ACTIVE_WORK, details { apartments: номера }; ничего не удаляется. Та же причина – в lifecycle.blockers.deleteObject.',
      'Удаляются квартиры объекта, их заявки и приглашения, шаблоны, отгрузки, доступ сотрудников к объекту. Журналы аудита и архив работ сохраняются.',
      'Аудит: «Удалён объект <имя> (квартир: N)». После удаления оболочка переходит на первый доступный объект.',
    ],
  },
  archiveObject: {
    tag: 'objects',
    summary: 'Перевести в архив объект с отгруженными квартирами (Р-04)',
    roles: ['admin'],
    response: {
      object: '{ id, name, type, archived: true }',
      message: 'string',
      revision: 'integer',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT'],
    rules: [
      'Отгруженных квартир нет – 409, reason OBJECT_NOTHING_SHIPPED: такой объект удаляется.',
      'Объект уже в архиве – 409, reason OBJECT_ARCHIVED. Вернуть – restoreObject (Р-128).',
      'В архиве: объект и квартиры читаются, работы и сервис по квартирам продолжаются; updateObjectInfo, создание, импорт и удаление квартир – 409 OBJECT_ARCHIVED.',
      'Аудит: «Объект <имя> переведён в архив (отгружено квартир: N)».',
    ],
  },
  restoreObject: {
    tag: 'objects',
    summary: '«Вернуть из архива» объект (Р-128)',
    roles: ['admin'],
    response: {
      object: '{ id, name, type }',
      message: 'string',
      revision: 'integer',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT'],
    rules: [
      'Объект не в архиве – 409, reason OBJECT_NOT_ARCHIVED.',
      'После возврата реквизиты, добавление, импорт и удаление квартир снова доступны; архивация – снова только при отгруженных квартирах.',
      'Аудит: «Объект <имя> возвращён из архива».',
    ],
  },
  listEmployees: {
    tag: 'employees',
    summary: '«Все сотрудники»: пул сотрудников (Администратор – застройщик и РП интегратора)',
    roles: ['admin', 'rp'],
    response: {
      title: 'string',
      subtitle: '«Всего сотрудников: N» – размер пула по стороне',
      actions: "['createEmployee']",
      roleFilterOptions: 'Array<{ id, label }>',
      stateOptions: "Array<{ id: 'active'|'inactive'|'all', label }>",
      objectOptions: 'Array<{ id, name }> – объекты, доступные актору',
      items:
        "Array<{ id, name, email, roleLabels, allObjects, objects: string[], active, selectable, actions: Array<'editEmployee'|'editEmployeeAccess'|'deactivateEmployee'|'restoreEmployee'|'viewAccountRoles'> }>",
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN'],
    rules: [
      'canUseRegistry: активный Администратор либо РП интегратора с доступом к objectId; иначе FORBIDDEN «Реестр доступен администратору и РП интегратора.».',
      'Пул (canSeePool, Р-137): Администратор – администраторы, менеджеры и РП интегратора; РП – сторона интегратора.',
      'state по умолчанию active; объекты сотрудника – только видимые актору (Администратор – все).',
    ],
  },
  getEmployeeForm: {
    tag: 'employees',
    summary: 'Данные формы создания / редактирования сотрудника',
    roles: ['admin', 'rp'],
    response: {
      mode: "'create'|'edit'",
      stamp: 'string|null – отпечаток карточки для updateEmployee',
      givenName: 'string',
      surname: 'string',
      email: 'string',
      roleOptions: 'Array<{ id, label, checked, enabled }>',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN'],
    rules: [
      'Редактирование (canEditEmployee, Р-137): Администратор – менеджеров и РП интегратора, РП – сотрудников интегратора; не себя и не Администратора.',
      'Роли формы: Администратор – manager, rp; РП – rp, engineer, tech.',
    ],
  },
  createEmployee: {
    tag: 'employees',
    summary: 'Создать сотрудника в реестре (без объектных доступов)',
    roles: ['admin', 'rp'],
    response: {
      employee: 'строка listEmployees',
      signature: 'teamSignature для черновика команды',
      revision: 'integer',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      '«Заполните имя, фамилию, email и роли»; «Недоступная роль»; «Не смешивайте роли сторон».',
      'Дубль e-mail в пуле актора – CONFLICT «Сотрудник уже существует», details { reason: employeeExists, name, email, active, hint }; вне пула – «Аккаунт с таким email уже существует; обратитесь к администратору».',
      'Аудит: «Создан сотрудник в реестре <email>».',
    ],
  },
  updateEmployee: {
    tag: 'employees',
    summary: 'Изменить ФИО, e-mail и роли сотрудника',
    roles: ['admin', 'rp'],
    response: {
      employee: 'строка listEmployees',
      pendingApartmentIds: 'string[]',
      revision: 'integer',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      'stamp не совпал – CONFLICT «Данные изменились или редактирование недоступно».',
      'Снятие роли Наладчик переводит начатые работы во всех объектах в pending.',
    ],
  },
  getEmployeeAccess: {
    tag: 'employees',
    summary: '«Роли и доступы: ФИО» – роли аккаунта и объекты',
    roles: ['admin', 'rp'],
    response: {
      isAdmin: 'boolean – для Администратора только уведомление',
      signature: 'string',
      roleOptions: 'Array<{ id, label, checked, enabled, hint }>',
      objectOptions: 'Array<{ id, name, checked }>',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN'],
    rules: [
      'Роли, которые актор не назначает, показываются выключенными с пометкой, кто их назначает.',
      'objectOptions: Администратор – все объекты, РП – доступные ему; объекты вне области актора при сохранении не меняются.',
      'Карточку Администратора Администратор видит только уведомлением (isAdmin).',
    ],
  },
  updateEmployeeAccess: {
    tag: 'employees',
    summary: 'Сохранить роли и объектные доступы (saveUser)',
    roles: ['admin', 'rp'],
    response: {
      employee: 'строка listEmployees',
      pendingApartmentIds: 'string[]',
      revision: 'integer',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      '«Проверьте роли»: пусто, смешение сторон или недоступная роль.',
      'Отозванные объекты (и все, если снята роль Наладчик) – markPending.',
    ],
  },
  deactivateEmployee: {
    tag: 'employees',
    summary: 'Деактивировать во всех объектах',
    roles: ['admin', 'rp'],
    response: {
      employee: 'строка listEmployees',
      pendingApartmentIds: 'string[]',
      revision: 'integer',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT'],
    rules: ['ID и авторство сохраняются; objects = []; начатые работы – pending.'],
  },
  restoreEmployee: {
    tag: 'employees',
    summary: 'Восстановить аккаунт с выбранными объектами',
    roles: ['admin', 'rp'],
    response: { employee: 'строка listEmployees', revision: 'integer' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      'Прежние объекты автоматически не возвращаются.',
      'Объекты передаются в accessObjectIds: поле objectIds зарезервировано сессией и не принимается от клиента.',
    ],
  },
  grantObjectAccess: {
    tag: 'employees',
    summary: 'Добавить выбранных сотрудников в объекты (имеющиеся доступы сохраняются)',
    roles: ['admin', 'rp'],
    response: { changedIds: 'string[]', revision: 'integer' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      '«Выберите доступные объекты»; выбранный сотрудник стал недоступен – CONFLICT «Состав выбранных сотрудников изменился», ничего не применяется.',
    ],
  },
  getTeamDraft: {
    tag: 'team',
    summary: 'Черновик «Состав команды»: активный пул с исходным участием и отпечатками',
    roles: ['admin', 'rp'],
    response: {
      title: '«Состав команды · <объект>»',
      items: 'Array<{ id, name, email, roles, roleLabels, initial, editable, signature }>',
      roleFilterOptions: 'Array<{ id, label }>',
      participationOptions: 'Array<{ id, label }>',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN'],
    rules: ['canUseRegistry и object_users = write; editable = teamCanEdit.'],
  },
  previewTeamChanges: {
    tag: 'team',
    summary: '«Подтвердить состав команды»: точный список изменений и активные работы',
    roles: ['admin', 'rp'],
    response: {
      rows: "Array<{ personId, name, change: 'Добавить в объект'|'Убрать из объекта' }>",
      activeWork: 'Array<{ apartmentId, number, worker }>',
    },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      'Пустой список – VALIDATION «Нет изменений».',
      'Отпечаток или право изменились – CONFLICT, details { reason: teamChanged, title: «Состав команды изменился» }.',
    ],
  },
  applyTeamChanges: {
    tag: 'team',
    summary: 'Применить состав команды – всё или ничего',
    roles: ['admin', 'rp'],
    response: { changedIds: 'string[]', pendingApartmentIds: 'string[]', revision: 'integer' },
    errors: ['AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'VALIDATION'],
    rules: [
      'Конкурентность – по отпечаткам записей (teamSignature: active, roles, участие), а не по общей ревизии: несвязанные изменения не мешают.',
      'Все отпечатки и права проверяются до первой записи; при расхождении ничего не применяется (CONFLICT teamChanged).',
      'Убранные – markPending по объекту. Аудит: «Состав команды <объект>: добавлен …; убран …».',
    ],
  },
};

export const operations = Object.freeze(
  (Object.entries(usersObjectRoutes) as Array<[keyof typeof usersObjectRoutes, string]>).map(
    ([operationId, path]) => ({
      operationId,
      method: 'POST',
      path: `/api/cabinet/v1${path}`,
      request: { body: usersObjectRequestFields[operationId] },
      ...spec[operationId],
    }),
  ),
);
