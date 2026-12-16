/** Тексты «Вернуть в работу» (Р-130): один источник для карточки, тестов и документации. */
export const RETURN_TEXTS = Object.freeze({
  action: 'Вернуть в работу',
  title: (number: string | number) => `Вернуть в работу · квартира ${number}`,
  lead: 'Пломба и фото будут аннулированы. Выбранный этап и все следующие сбрасываются, привязки и маркировка сохраняются.',
  reason: 'Причина возврата',
  worker: 'Наладчик',
  stage: 'Вернуть на этап',
  cancel: 'Отмена',
  next: 'Продолжить',
  back: 'Назад',
  confirmTitle: (number: string | number) => `Вернуть квартиру ${number} в работу?`,
  confirmText:
    'Вы уверены? Комплект потребуется упаковать повторно, даже если возврат наладчику был ошибочным',
  summary: (stage: string, worker: string) => `Этап: ${stage}. Наладчик: ${worker}.`,
  reasonLine: (reason: string) => `Причина: ${reason}`,
});
