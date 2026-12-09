/** Тексты и ограничения импорта JSON-шаблонов и списка квартир версии (общие для клиента и сервера ЛК). */
export const IMPORT_FORMAT = 'salut-template-ui-v8.0';
export const IMPORT_MAX_FILES = 30;
export const IMPORT_MAX_BYTES = 2500000;

export const IMPORT_TEXTS = Object.freeze({
  title: 'Импорт шаблонов',
  tooManyFiles: 'Можно загрузить до 30 файлов за один раз',
  noFiles: 'Выберите файлы JSON',
  tooBig: 'Размер больше 2,5 МБ',
  unreadable: 'Файл не прочитан',
  badJson: 'Файл не является корректным JSON',
  badFormat: 'Неизвестный формат (ожидается salut-template-ui-v8.0)',
  noFields: 'Нет обязательных полей',
  tooLarge: 'Слишком большой шаблон',
  unknownModel: (code) => 'Неизвестная модель ' + code,
  typeMismatch: (code) => 'Тип не соответствует модели: ' + code,
  offlineNotList: 'Локальный перечень должен быть списком',
  offlineTooLarge: 'Слишком большой локальный перечень',
  badImage: 'Недопустимое изображение',
  intro: (total, ok) =>
    `Выбрано файлов: ${total}. Успешно прочитано: ${ok}. Каждый файл создаст независимый черновик в выбранном объекте.`,
  source: (name, version) => `${name} · исходная v${version}`,
  counts: (devices, scenarios) => `Устройств: ${devices} · сценариев: ${scenarios}`,
  notice:
    'Существующие шаблоны не перезаписываются. Назначения квартир и реальные экземпляры не импортируются.',
  submit: 'Импортировать выбранные',
  ready: 'Готов',
  error: 'Ошибка',
  checkbox: (file) => 'Импортировать ' + file,
  selectRequired: 'Выберите хотя бы один корректный файл',
  sourceChanged: 'Файл изменился после проверки. Выберите файлы заново',
  audit: (n) => 'Импортировано независимых шаблонов: ' + n,
  done: (n) => 'Импортировано черновиков: ' + n,
});

export const APPLIED_TEXTS = Object.freeze({
  title: (name, version) => `${name} · v${version}`,
  intro: (n) =>
    `Применён к квартирам: ${n}. Учтено фактическое назначение этой версии; публикация других версий не меняет число.`,
  columns: ['Квартира', 'Комплект', 'Отгрузка'],
});
