# План: прямая замена кастомных элементов на SDDS

> Устарел частично. Действующие продуктовые правила – [docs/product](../product/README.md). Удаление – после согласования заказчика.

База: `feat/sdds-prototype` на `d9f15a7`. SDDS: `@salutejs/sdds-serv` 0.379.1.
В план входят только прямые замены, где у SDDS есть готовый компонент с тем же поведением. Бизнес-логику и тексты не меняем.

## Правила экономии

- Один пакет – один push. Пакеты S1–S6 независимы, порядок ниже – по выгоде.
- Gate: prettier и eslint на изменённых файлах, полный unit, Chromium только по спекам, которые грепают изменённые файлы, селекторы или тексты. Проверка диапазона – только последний.
- После push ждём только CI. Smoke Pages не делаем. Один кадр на пакет.
- Селекторы в e2e меняем на роли и подписи (`getByRole`, `getByLabel`), а не на классы SDDS.
- Вместе с разметкой удаляем осиротевший CSS. Новый CSS пишем только для отступов сетки, без цветов и шрифтов.

## Пакеты

| Пакет | Что меняем                                  | Где                                                                                                                                                                                                                                             | SDDS                                                                        |
| ----- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| S1    | Мини-баннер подтверждения и `RegistryToast` | `Cabinet.jsx`, `registry/RegistryToast.jsx`, `main.jsx` и вызовы `setNotice`/`toast`                                                                                                                                                            | Notification. Отдельная задача: `task-notifications.md`                     |
| S2    | 5 нативных `<table>`                        | `users_object/TeamEditorDialog.jsx` (2), `AllPeoplePage.jsx`, `UsersPage.jsx`, `change_work/ChangeWorkPanel.jsx`                                                                                                                                | Table, size s                                                               |
| S3    | 10 `<details>`                              | `DevicePairingPanel.jsx` (2), `demo/DemoControls.jsx`, `Cabinet.jsx`, `main.jsx`, `scenarios/ScenariosTab.jsx`, `scenarios/ChecksTab.jsx`, `users_object/AllPeoplePage.jsx`, `change_work/ChangeWorkPanel.jsx`, `assembly_finish/ui-common.jsx` | Accordion. Для меню действий (`Cabinet.jsx`, `DemoControls.jsx`) – Dropdown |
| S4    | 4 нативных `<select>`                       | `shipments_service/ServicePanel.jsx`, `ServiceAssignWorker.jsx`, `resident/ResidentRegistry.jsx`, `InvitationDialog.jsx`                                                                                                                        | Select                                                                      |
| S5    | 6 `<textarea>`                              | `returns/ReturnPanel.jsx`, `shipments_service/ServicePanel.jsx` (3), `ShipmentsPage.jsx`, `resident/InvitationDialog.jsx`                                                                                                                       | TextArea                                                                    |
| S6    | Кнопки-ссылки и действия                    | Карточка наладки, навигация наладчика, возврат, карточка квартиры, страница жителя и редактор шаблона                                                                                                                                           | Button (view secondary, clear или negative), Link, IconButton               |

## Не входит: прямой замены нет

- `<input type="file">` в импорте, упаковке и редакторе плана – остаются скрытыми нативными полями под SDDS Button или Dropzone.
- `template_editor/PlanEditor.jsx` – холст плана, его кнопки и поле позиционируются по координатам.
- `<button>` в `TemplateEditorPage.jsx:388` – элемент холста.
- Раздел `templates` и импорт – уже на SDDS (b747522). Отгрузки – уже на SDDS (36ed59d).

## Готово, когда

- `rg -F -e '<table' -e '<details' -e '<select' -e '<textarea' frontend/src --glob '*.jsx'` возвращает пусто.
- Оставшиеся `<button>` и `<input>` – только из списка «Не входит».
- CI build и browser зелёные на последнем коммите.
