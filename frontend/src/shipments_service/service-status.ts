// Статусы сервисной заявки и их подписи в карточке. Модуль без зависимостей: его читают
// и правила сервиса, и архив работ (work-records), не замыкая цикл импорта через домен.
export const serviceStatuses: Readonly<
  Record<'pending' | 'approved' | 'started' | 'done' | 'rejected' | 'withdrawn', string>
> = Object.freeze({
  pending: 'На подтверждении',
  approved: 'Подтверждена',
  started: 'Работы начаты',
  done: 'Завершена',
  rejected: 'Отклонена',
  withdrawn: 'Отозвана',
});
const statusLabels: Record<string, string> = {
  'Работы начаты': 'Исполняется',
  Подтверждена: 'Одобрена',
  'На подтверждении': 'Создана',
  Создано: 'Ожидает начала работ',
};
export const serviceStatusLabel = (status: string, paused = false) =>
  status === serviceStatuses.started && paused ? 'Пауза' : statusLabels[status] || status;
