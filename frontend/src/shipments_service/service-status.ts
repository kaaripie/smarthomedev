// Статусы сервиса и их подписи в карточке. Модуль без зависимостей: его читают и правила
// сервиса, и архив работ (work-records), не замыкая цикл импорта через домен.
// Р-131: сервис начинается сразу «Вернуть в работу» отгруженного комплекта – заявок,
// подтверждения, отклонения и отзыва нет. Итог в «Работах» один – «выполнена».
export const serviceStatuses: Readonly<Record<'started' | 'done', string>> = Object.freeze({
  started: 'Работы начаты',
  done: 'Завершена',
});
const statusLabels: Record<string, string> = {
  'Работы начаты': 'В работе',
};
export const serviceStatusLabel = (status: string, paused = false) =>
  status === serviceStatuses.started && paused ? 'Приостановлен' : statusLabels[status] || status;
