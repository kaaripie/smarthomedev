// Тексты и проверки ввода UC-01 – дословно из прототипа v8.12. Без зависимостей (HTTP-безопасно).

export const messages = Object.freeze({
  revisionConflict: 'Данные изменились. Обновите список и повторите действие.',
  objectRequired: 'Укажите наименование, адрес и заказчика',
  objectDuplicate: 'Объект с таким наименованием уже есть',
  objectIdTaken: 'Идентификатор уже занят, откройте окно заново',
  objectTooLong: 'Наименование до 160, адрес до 300, заказчик до 200 символов',
  objectSaved: 'Данные объекта сохранены',
  phoneInvalid: 'Телефон: от 10 до 15 цифр, допустимы +, пробелы, скобки и дефис',
  emailInvalid: 'Проверьте адрес e-mail',
  contactRequired: 'Укажите телефон или e-mail — иначе жителю будет не с кем связаться',
  contactSaved: 'Контакты сохранены',
});

export const ui = Object.freeze({
  usersTitle: 'Пользователи',
  searchLabel: 'Поиск команды',
  searchPlaceholder: 'ФИО или email',
  roleFilterLabel: 'Фильтр ролей',
  columns: ['ФИО / email', 'Роли', 'Действия'],
  viewAccountRoles: 'Роли аккаунта',
  revoke: 'Убрать из объекта',
  revokeTitle: 'Убрать из объекта',
  revokeHint: 'Роли и доступы остальных объектов сохраняются.',
  revokeConfirm: 'Убрать',
  close: 'Закрыть',
  readOnly: 'Только чтение',
  globalRoles: 'Глобальные роли',
  globalRolesHint: 'Роли относятся ко всему аккаунту. Изменять их может только администратор.',
  accountObjects: 'Доступные вам объекты аккаунта',
  accountObjectsEmpty: 'Нет объектов в вашей области видимости',
  aptSubtitle: 'Многоквартирный объект',
  hotelSubtitle: 'Объект гостиничного типа',
  fieldName: 'Наименование объекта',
  fieldAddress: 'Адрес объекта',
  fieldCustomer: 'Заказчик (юрлицо)',
  fieldIntegrator: 'Интегратор (юрлицо)',
  fieldId: 'Уникальный идентификатор объекта',
  fieldType: 'Тип',
  save: 'Сохранить',
  addObjectTitle: 'Добавить объект',
  create: 'Создать',
  hotelCardTitle: 'Существующий гостиничный контур',
  hotelCardText: 'Управление командой и данными гостиничного объекта.',
  profileTitle: 'Мой профиль',
  salutTitle: 'Рабочая среда Салют',
  salutLinked: 'Демонстрационный аккаунт связан.',
  salutHome: 'Служебный дом: DEMO-SERVICE-HOME',
  salutTokens: 'Токены не раскрываются.',
  contactTitle: 'Контакты для жителей',
  contactIntro:
    'Эти данные видят жители на навигационной странице приглашения ваших квартир, если у них что-то не получается. Заполните хотя бы телефон или e-mail.',
  contactName: 'Имя для жителей',
  contactNameHelp: 'Если пусто, показывается ваше ФИО',
  contactPhone: 'Телефон',
  contactEmail: 'E-mail',
  contactHours: 'Часы связи',
  contactPhonePlaceholder: '+7 495 000-00-00',
  contactEmailPlaceholder: 'name@company.ru',
  contactHoursPlaceholder: 'Пн–Пт, 10:00–18:00',
  contactSave: 'Сохранить контакты',
  contactPreview: 'Так увидит житель',
  previewHead: 'Ответственный менеджер',
  previewEmptyHead: 'Нужна помощь?',
  previewEmpty:
    'Контакты менеджера пока не указаны. Обратитесь к тому, кто передал вам эту ссылку.',
});

export function validPhone(value) {
  const digits = value.replace(/\D/g, '');
  return /^\+?[\d\s()\-.]+$/.test(value) && digits.length >= 10 && digits.length <= 15;
}

export function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}
