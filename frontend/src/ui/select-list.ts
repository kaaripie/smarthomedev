/**
 * Общие параметры выпадающего списка SDDS Select для всего кабинета.
 *
 * - `mode: 'radio'` – повторный выбор уже выбранного пункта не снимает выбор. В режиме
 *   по умолчанию SDDS вызывает onChange('') при клике по выбранному пункту; для полей
 *   с обязательным значением это превращалось в «пустое» значение (см. AddDeviceDialog).
 * - `portal` – список рендерится в отдельный узел у body и не обрезается overflow модалки.
 * - `zIndex` – выше модалки SDDS (Popup по умолчанию 9000).
 * - `listMaxHeight` – длинный список прокручивается внутри себя, а не за краем экрана.
 * - `flip` – список открывается вверх, если снизу не хватает места.
 */
export const SELECT_PORTAL_ID = 'cab-select-portal';

export const SELECT_LIST_PROPS = Object.freeze({
  mode: 'radio',
  portal: SELECT_PORTAL_ID,
  zIndex: 9100,
  listMaxHeight: 'min(360px, 50vh)',
  flip: true,
} as const);

/**
 * Значение из аргументов onChange SDDS Select, если это один из разрешённых пунктов.
 * Пустая строка (снятие выбора) и значения вне списка отбрасываются.
 */
export function selectedValue(
  args: readonly unknown[],
  allowed: readonly { value: string; disabled?: boolean }[],
): string | undefined {
  const v = args.find((x): x is string => typeof x === 'string');
  if (!v) return undefined;
  return allowed.some((item) => item.value === v && !item.disabled) ? v : undefined;
}

/**
 * Esc при раскрытом списке закрывает только список. SDDS Modal слушает keydown на window
 * и иначе закрывает всё окно вместе с введёнными данными. Вешается на onKeyDown обёртки
 * Select: срабатывает после обработчика самого Select, пока DOM ещё «раскрыт».
 */
export function keepDialogOnListEscape(event: {
  key: string;
  currentTarget: EventTarget | null;
  stopPropagation(): void;
}) {
  if (event.key !== 'Escape') return;
  const wrapper = event.currentTarget as Element | null;
  if (wrapper?.querySelector?.('[aria-expanded="true"]')) event.stopPropagation();
}
