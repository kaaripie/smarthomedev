# API кабинета: передача Go-разработчикам

В схеме хранения 3 поле `kitStatus` задаёт состояние комплекта: `K1`–`K14`. Статуса `K4d` нет (Р-129): сохранённая раньше `K4d` читается как пауза `K4`, поле `pauseStartedAt` при чтении отбрасывается. У прежних экранов остаются производные признаки; они не хранятся в строке и не являются входом публичной команды. Команда меняет статус в той же записи, что и данные операции, только по разрешённому переходу. Чтение прежних схем не изменяет хранилище: перевод происходит при следующем успешном сохранении.

**Исполнитель сборки.** Сервер не сохраняет начатый, приостановленный или готовый комплект без наладчика. Для свободной квартиры `startAssembly` принимает `assigneeId`: для наладчика это его собственный ID, для РП/администратора интегратора это действующий наладчик данного объекта. Команда проверяет актуальность ревизии, владельца, подготовку и занятость выбранного исполнителя до записи. Назначение, история и старт сохраняются в одной транзакции. Уже назначенный наладчик может начать работу без повторного указания себя.

До начала работы снять назначение можно в К1/К2. После начала допустима смена исполнителя, но не снятие. В К5 можно назначить другого наладчика: история сборщика и снимок при пломбировании не меняются.

Это контракт клиента, а не описание уже развёрнутого Go-сервера. Базовый путь: `/api/cabinet/v1`. Адреса и методы задают [адаптер кабинета](../frontend/src/api/http-application.ts) и [файловые маршруты](../frontend/src/assembly_finish/routes.ts). Даже чтение редактора отправляется как POST JSON.

## Сессия, согласованность и ошибки

- **Bootstrap:** `GET /session` возвращает `actorId, role, displayName, csrfToken`; `GET /registry?objectId=…` несёт сессию и согласованный снимок: `revision, rows, templates, workers, roles, stages, capabilities`. При указанном объекте ответ и строки должны соответствовать ему. `capabilities[role].report` необязателен: без него кнопку отчёта видят роли отчёта (`REPORT_ROLES`), `false` её скрывает. Пассивный `GET /device-operations/{rowId}/{operationId}` возвращает идентификаторы, `revision, status, pauseRequested`; состояния: `running, applied, interrupted, unknown, superseded`.
- **Транспорт сотрудника:** cookie-сессия, `credentials: include`, без кеширования и автоматического перехода по редиректам. На JSON POST, включая queries/previews, отправляются `Content-Type: application/json` и `X-CSRF-Token`. Поля полномочий `role, roles, actorId, objectIds, displayName` клиент удаляет, а сервер не должен им доверять. Cookie-флаги, ОС, способ логина и конкретный identity provider этим клиентом не задаются; для боевого сервера нужны защищённые cookies и собственная проверка CSRF, origin и прав.
- **Запись:** рабочая ревизия целая неотрицательная. Там, где форма передаёт `expectedRevision`, сравнить её с актуальной внутри транзакции; при несовпадении не применять ни одной части записи. Сверять также привязку, объект и контекстный токен, если их требует операция. Не все команды требуют один и тот же набор полей: например, `returnToWork` передаёт `stage` и `workerId`. Успешная JSON-команда возвращает как минимум `revision` (не пустой 204). Изменение нескольких связанных сущностей публикуется атомарно.
- **Отказ:** для HTTP-ошибки тело `{error:{message,reason,details}}`; бизнес-код может присутствовать, но клиент определяет верхний класс по HTTP: 401 `AUTH_REQUIRED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 422 `VALIDATION`. В доменном слое есть `BLOCKED` для недопустимого шага; это не отдельный универсальный HTTP-статус. `BLOCKED` и `UNSUPPORTED` отдаются как 409, `CORRUPT` и `STORAGE` как 5xx (для записи клиент выставит `OUTCOME_UNKNOWN`); так же их отдаёт HTTP-стенд e2e. `details` несёт поля предметной причины, если операция их описывает. Сохраните предметный `reason` и не выдавайте подробности чужой строки. `CONTRACT` означает, что клиент отклонил форму/область ответа; не подменяйте его пустым успешным DTO.
- **Интерфейс:** ошибку команды или API показывают SDDS-уведомлением `notify(text, { view: 'negative' })`. В теле карточки остаются причины недоступности действий (`blockers`). Если команда не запускалась, уведомления о её ошибке нет.
- **Неопределённость:** обрыв/таймаут, HTTP 408/5xx при записи, некорректный успешный ответ без ревизии дают `OUTCOME_UNKNOWN`. Клиент не повторяет команду; следующие действия получают `REFRESH_REQUIRED`. Явно перечитать реестр или сделать согласованное обновление workspace, затем проверить состояние исходной сущности; пассивное чтение статуса УД само по себе глобальную блокировку не снимает.
- **Коды клиента:** помимо классов по HTTP клиент выставляет:

| Код | Условие |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INSTALLER_REQUIRED` | 422 с `reason: INSTALLER_REQUIRED`: `startAssembly` без действующего наладчика объекта, `assign` `kind: worker` без `targetId`, сохранение статуса без наладчика |
| `INSTALLER_LOCKED` | 409 с `reason: INSTALLER_LOCKED`: `assign` `kind: worker`, ни одна строка не изменена, есть опломбированная, отгруженная или у жителя |
| `VALIDATION` | ещё 413 и 422 у файловых `stagePackingPhoto`, `getPackingPhoto` |
| `CONTRACT` | `previewAssignment`: нет `revision`; пришедшие `role`, `kind` не совпали с сессией и запросом, `items` не массив элементов `{id, number?, eligible?, reason?}` |
| `OUTCOME_UNKNOWN` | `assign`: пришедшие `changedIds` не подмножество `ids`, `skipped` не массив элементов |
| `HTTP` | иной не-2xx, кроме 408/5xx у записи |
| `NETWORK` | обрыв или таймаут чтения; у файловых операций также записи |
| `CONFIG` | неверный `baseUrl`, `fetch` или `timeoutMs` клиента, неизвестный режим API |
| `DEMO_DISABLED` | демооперация в HTTP-режиме |

## Карточка наладки и журнал

- **Чтение:** `POST /apartments/workspace` возвращает общие этапы, `allowedActions` и `blockers` для сессии, объекта и квартиры. Карточка всегда полная (Р-05): `AssemblyWorkspace` строит одни и те же панели этапов для любого `source`; различие – только в источнике данных и в отсутствии действий. Карточку редактируют, если сервер разрешил хотя бы одно действие наладки; иначе кнопки не выводятся, отметки шагов с ФИО и временем по Москве остаются. `source: 'missing'` – та же карточка по текущей строке с уведомлением SDDS «Снимок готовности не сохранён».
- **Данные карточки:** поле `card: { row, people }` – шаги наладки (поля [`CARD_FIELDS`](../frontend/src/archive/ready-record.ts): привязки, сверка, маркировка, проверки, настройки, итоговые проверки, упаковка, история этапов) и `{id, name}` исполнителей отметок. Для `source: 'snapshot'` (К5, К9, К14) `row` берётся из `readySnapshot.card`, записанного при упаковке в той же транзакции, что и пломба; для `live` – из текущей строки. Сервис К12/К13 (Р-131) – `live`: упаковка не повторяется, этап «Упаковка» показывает прежние отметки, фото и пломбу из `readySnapshot.card.packing` только для чтения. Ссылки на бинарь фото (`ref`) есть только у фото из `photos` по контракту фото (dev и manager – без ссылок). Видимость данных шагов одна для всех ролей (Р-05): dev и manager видят в `card.row` те же Device ID, S/N, статусы шагов, исполнителей и время, что и интегратор; отличие только в отсутствии действий и в ссылках на бинарь фото. Поля `checks`, `packing`, `events`, `history`, `responsible` упрощённого вида снимка удалены. `headControls`, `deviceControls`, `finishControls` считаются от имени наладчика карточки для любой роли и источника, в том числе для dev и manager. При отсутствии шаблона или состава показываются лишь шапка и сообщение об отсутствии состава, без этапов.
- **Пауза сборки:** `POST /commands/change-work-session` с `action: 'pause'` требует `pauseReason` из справочника `pauseReasons` (`returns/episode.ts`: «Нет оборудования», «Неисправность», «Решение инженера», «Прочее» – как у сервиса, Р-52); иное значение – `VALIDATION` «Выберите причину паузы». Пауза сборки остаётся `K4` без срока: автоматического перехода, поля `longPauseAt` и фильтра `kitKey=longPause` нет (Р-129). Начатый сервис не входит в ограничение одной активной квартиры наладчика.
- **Блокировка продолжения:** DTO рабочего пространства квартиры несёт `resumeBlocker: { code, message, resolver: { roles, label, action } } | null`. Сервер считает её от имени назначенного наладчика для любой роли во всех живых контекстах: пауза обычной сборки (в том числе возвращённой в работу, Р-130), назначенная работа по изменению (начать) и пауза сервиса; `null` — продолжать можно или открыт архив/снимок. `message` равен строковой причине отказа `change-work-session`, `resolver.label` — подпись «Снимает: …», `action` — переход карточки (`assignWorker`, `templateDecision {version}`, `openApartment {rowId, number}`) или `null`. Текстовое поле строки `problem` больше не блокирует ни одно правило и не входит в DTO: причины внимания строятся из провалов этапов (`workflow.failures`, `deviceFailures`, `finalChecks.results.failures`). [Конструкторы блокировок](../frontend/src/api/session-blockers.ts).

| `code` | Когда | Снимает (`resolver`) |
| ---------------------------- | ------------------------------------------------------------------------ | ----------------------------------------- |
| `REASSIGNMENT_REQUIRED` | строка требует переназначения | admin, rp · `assignWorker` |
| `NOT_ASSIGNEE` | команду шлёт не назначенный наладчик или наладчика нет | admin, rp |
| `SERVICE_CONTEXT` | сервис вне единого контекста: связан с работой по изменению или назначение расходится | назначенный наладчик сервиса |
| `KIT_FINISHED` | комплект опломбирован, отгружен или у жителя | admin, rp, engineer: «Вернуть в работу» у К5 (Р-130) |
| `CHANGE_CONTEXT` | работа по изменению не применена в мастере | исполнитель работы |
| `NO_PUBLISHED_TEMPLATE` | нет опубликованной конфигурации | engineer |
| `TEMPLATE_DECISION_REQUIRED` | на паузе вышла новая версия шаблона, решения нет; `message` содержит `vN` | engineer · `templateDecision {version}` |
| `OTHER_ACTIVE_APARTMENT` | у наладчика другая активная квартира – сборка или сервис в работе (Р-131); `message` содержит её номер | наладчик · `openApartment {rowId,number}` |
| `SAFE_POINT` | идёт поиск, проверка или операция УД — пауза только в безопасной точке | наладчик: дождаться завершения |
| `WORK_REASON_REQUIRED` | у работы по изменению пустое основание (`reason`) | admin, rp |
| `WORK_PAUSED` | квартира или сервис на паузе (только `position.replace`) | наладчик: продолжить работу |
| `SHIPPED_NO_SERVICE` | комплект отгружен, начатого сервиса нет (только `position.replace`) | admin, rp, engineer: «Вернуть в работу» (Р-131) |
| `HEAD_HAS_DEPENDENTS` | к головному привязаны подчинённые (только `position.replace`, Р-132); `message` «Сначала отвяжите подчинённые устройства» | наладчик: «Заменить устройство» у подчинённых |
| `RESIDENT` | комплект у жителя (только `position.replace`) | не снимается |
| `REPLACE_UNAVAILABLE` | этап или состояние позиции не позволяют замену (только `position.replace`) | наладчик: перейти к нужному этапу |

- **Текст плашки:** `resumeBlockerAction: 'start' | 'resume' | null` говорит, что блокируется: начало назначенной работы по изменению (`start` → «Начать нельзя: …») или возобновление (`resume` → «Продолжить нельзя: …»). Если плашка есть, `accessNote` пуст — строка «Только просмотр: …» не дублирует причину.
- **Замена устройства:** каждая привязанная позиция DTO несёт `replace: { dependents: string[], blocker } | null` (`null` — позиция не привязана или замена неприменима). `dependents` — коды привязанных исполнительных устройств головного; пока список не пуст, замена головного недоступна (`HEAD_HAS_DEPENDENTS`), команда `returnHeadDevice` отвечает 409 `BLOCKED` без записи; автопереноса и каскада нет (Р-132). `blocker` той же формы, что `resumeBlocker`, или `null`, если `rejectPairedDevice`/`returnHeadDevice` есть в `allowedActions`. Замена доступна на любом этапе квартиры в работе (сборка, в том числе возвращённая в работу, работа по изменению, начатый сервис). Каскад: у исполнительного — отвязка, сброс его проверок и маркировки, позиция снова к поиску, мастер возвращается на «Устройства» с удалением итоговой проверки и упаковки; у головного — то же для него и всех `dependents`, мастер на «Головных». Запись истории этапа несёт причину `assembly-replace` или `service-reset`; в сервисе сбрасываются только проверки заменённых позиций, сохранённая упаковка не сбрасывается. [Предикат и зависимые](../frontend/src/api/device-replace.ts).

- **Основание работ:** DTO рабочего пространства несёт `workBasis: [{ kind: 'change', id, title, reason, author, at }]` — активная работа по изменению; карточка показывает его над этапами, работа по изменению не повторяет основание строкой «Обоснование». Доработки и её основания нет (Р-130): причина «Вернуть в работу» – запись `return-to-work` журнала квартиры. Сервис — один блок со статусом и кнопками; номер, наладчик и кто передал в карточке не повторяются.
- **Уведомление о возврате:** DTO рабочего пространства несёт `returnNotice: { kind: 'assembly' | 'service', reason, stage } | null` — только назначенному наладчику (роль `tech`, `actorId` = наладчик строки). Источник — последняя запись `return-to-work` журнала квартиры; поле есть, пока квартира в работе, не у жителя и не пройден этап, с которого вернули (у сборки — до пломбы). Карточка показывает компактное SDDS-уведомление «Возврат в работу: <причина>» или «Сервис: <описание работ>» (Р-130, Р-131).
- **Передача жителю:** `handoff: { receivedAt, responsible } | null` – факты передачи для шапки квартиры, вне карточки наладки; не null только у переданного жителю комплекта (К14). `receivedAt` – время приёма жителем из квитанции (`null`, если не записано); `responsible` – ФИО ответственного застройщика из квитанции, только для dev и manager, для остальных ролей – пустая строка.
- **Бейджи комплекта:** реестр и шапка карточки строят бейджи одной функцией [`kitBadges`](../frontend/src/registry-view.ts): этап комплекта; у сервиса – этап комплекта + «Сервис». Бейджей доработки нет (Р-130), поле `reworkState` удалено. Цвета — одна таблица `kitViews` (реестр, карточка, отгрузки, «Работы», диалоги): зелёный (positive) — только «Собран» и «У жителя»; серый (default) — «Не готов к сборке», «Не начат», «Не отгружен»; синий (info, токены `--text-info`/`--surface-transparent-info`, в теме SDDS Serv accent зелёный) — «В работе», «У застройщика»; оранжевый (warning) — «Приостановлен», «Сервис» (Р-112). Все бейджи статусов — размер основного бейджа таблиц (SDDS m, 24 px). `author` и `at` всегда заполнены (имя, справочник сотрудников или роль). Назначить работу по изменению (`reason`) без непустого основания нельзя (`VALIDATION`); если основание пустое в данных, начать, отчитаться и завершить нельзя (`BLOCKED`, `WORK_REASON_REQUIRED`).
- **Полная карточка:** живая карточка интегратора всегда содержит все пять этапов и поля позиций (`headControls`, `deviceControls`, `finishControls`) — от имени назначенного наладчика; без права записи `allowedActions` пусты, карточка только для чтения с причиной. Контекст (сервис, изменение) добавляет свой блок и меняет доступность, но не урезает карточку.
- **Замена:** команды возврата головного или конечного прибора разрешает сервер только назначенному исполнителю в активной сборке (в том числе возвращённой в работу) или сервисе. Замена возвращает экземпляр и снимает затронутые подтверждения; отдельной команды поломки нет.
- **Журнал:** подтверждение и сброс каждого из пяти этапов добавляют запись с исполнителем, временем и ревизией; сброс содержит причину. История не заменяется снимком. При сервисной замене сохранённая упаковка не считается сброшенной. Даты и время в разделе «Работы» показываются по Москве (`Europe/Moscow`).

## Реестр действующих маршрутов

Поля ниже обозначают используемые входы, не утверждают, что каждый из них обязателен для каждой ветви. Для краткости в выходе указаны основные поля или назначение DTO; «Н» означает назначенного исполнителя с правом наладки. Таблица не отменяет проверок строки, статуса, объектной области и [ролевых условий](roles-and-locks.md).

| Операция UI | HTTP относительно базы | Вход | Результат | Проверка доступа |
| -------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `getApartmentArchive` | `POST /archive/apartment` | `objectId, rowId` | архивная проекция стороны | Доступ к объекту и строке |
| `getApartmentWorkspace` | `POST /apartments/workspace` | `objectId, rowId` | stages, current, positions, card, allowedActions, blockers, source, revision | Доступ к объекту и строке; dev, manager: отгруженные |
| `getWorkArchive` | `POST /archive/work` | `objectId, rowId` | objectId, rowId, actorId, role, records | admin, rp, engineer, dev (dev: сервис отгруженных) |
| `getWorkspace` | `POST /queries/workspace` | `objectId, page` | account, role, objects, selectedObjectId, capabilities, sections, revision и сведения навигации | admin, rp, engineer, tech, dev, manager |
| `listObjectTeam` | `POST /queries/object-team` | `objectId, q, filterRole` | objectName, summary, actions, manageableRoles, roleFilterOptions, items | admin, rp, engineer, dev |
| `getAccountRoles` | `POST /queries/account-roles` | `objectId, personId` | person, objects | admin, rp, engineer, dev |
| `getObjectInfo` | `POST /queries/object-info` | `objectId` | object, editable, lifecycle (Р-04, Р-128) | admin, rp, engineer, tech, dev, manager |
| `getProfile` | `POST /queries/profile` | `objectId` | account, actions, clientContact, integration | admin, rp, engineer, tech, dev, manager |
| `revokeObjectAccess` | `POST /commands/revoke-object-access` | `objectId, personId, expectedRevision` | changedIds, pendingApartmentIds, revision | admin, rp, dev |
| `updateObjectInfo` | `POST /commands/update-object-info` | `objectId, name, address, customer, expectedRevision` | object, revision | admin |
| `deleteObject` | `POST /commands/delete-object` | `objectId, expectedRevision` | objectId, deleted, apartments, message, revision | admin |
| `archiveObject` | `POST /commands/archive-object` | `objectId, expectedRevision` | object (archived: true), message, revision | admin |
| `restoreObject` | `POST /commands/restore-object` | `objectId, expectedRevision` | object (archived снят), message, revision | admin |
| `updateOrganizationContact` | `POST /commands/update-organization-contact` | `objectId, phone, email, hours, expectedRevision` | residentContact, revision | dev |
| `updateClientContact` | `POST /commands/update-client-contact` | `name, phone, email, hours, expectedRevision` | clientContact, revision | manager |
| `reserveObjectId` | `POST /commands/reserve-object-id` | `expectedRevision` | objectId, integrator, revision | admin |
| `createObject` | `POST /commands/create-object` | `objectId, type, name, address, customer, expectedRevision` | object, page, revision | admin |
| `listEmployees` | `POST /queries/employees` | `objectId, q, filterRole, state` | title, subtitle, actions, roleFilterOptions, stateOptions, objectOptions, items | admin, rp, dev |
| `getEmployeeForm` | `POST /queries/employee-form` | `objectId, personId` | mode, stamp, givenName, surname, email, roleOptions | admin, rp, dev; mode=edit: admin (Р-118) |
| `getEmployeeAccess` | `POST /queries/employee-access` | `objectId, personId` | isAdmin, signature, roleOptions, objectOptions | admin |
| `getTeamDraft` | `POST /queries/team-draft` | `objectId` | title, items, roleFilterOptions, participationOptions | admin, rp, dev |
| `previewTeamChanges` | `POST /queries/team-changes-preview` | `objectId, changes` | rows, activeWork | admin, rp, dev |
| `createEmployee` | `POST /commands/create-employee` | `objectId, givenName, surname, email, accountRoles, expectedRevision` | employee, signature, revision | admin, rp, dev (Р-118) |
| `updateEmployee` | `POST /commands/update-employee` | поля `createEmployee` + `personId, stamp` | employee, pendingApartmentIds, revision | admin |
| `updateEmployeeAccess` | `POST /commands/update-employee-access` | `objectId, personId, signature, accountRoles, accessObjectIds, expectedRevision` | employee, pendingApartmentIds, revision | admin |
| `deactivateEmployee` | `POST /commands/deactivate-employee` | `objectId, personId, expectedRevision` | employee, pendingApartmentIds, revision | admin |
| `restoreEmployee` | `POST /commands/restore-employee` | `objectId, personId, accessObjectIds, expectedRevision` | employee, revision | admin |
| `grantObjectAccess` | `POST /commands/grant-object-access` | `objectId, personIds, accessObjectIds, expectedRevision` | changedIds, revision | admin, rp, dev |
| `applyTeamChanges` | `POST /commands/apply-team-changes` | `objectId, changes` (без `expectedRevision`) | changedIds, pendingApartmentIds, revision | admin, rp, dev |
| `listShipmentCandidates` | `POST /shipments/candidates` | `objectId` | revision, items, total | rp (Р-77) |
| `listShipments` | `POST /shipments/history` | `objectId` | revision, items | admin, rp, dev |
| `checkShipment` | `POST /previews/shipment` | `objectId, apartmentIds` | отбор строк и причины отказа | rp (Р-77) |
| `createShipment` | `POST /commands/create-shipment` | `objectId, apartmentIds, agreedApartmentIds, date, basis, idempotencyKey` | запись передачи, revision | rp (Р-77) |
| `getApartmentService` | `POST /service-requests/apartment` | `objectId, apartmentId` | open, history, действия/блокировки, идентичность | Доступ к объекту и строке |
| `completeServiceWork` | `POST /commands/complete-service-work` | `objectId, requestId, completion` | запись сервиса и revision | Н: владелец работы |
| `listTemplateFamilies` | `POST /queries/template-families` | `objectId, q` | TemplateFamilyList + revision | admin, rp, engineer |
| `createTemplate` | `POST /commands/create-template` | `objectId, expectedRevision, name` | revision, templateId, familyId, openTemplateId | engineer |
| `createTemplateVersion` | `POST /commands/create-template-version` | `objectId, expectedRevision, familyId` | revision, templateId, openTemplateId, existingDraft, changed | engineer |
| `duplicateTemplateFamily` | `POST /commands/duplicate-template-family` | `objectId, expectedRevision, familyId, sourceTemplateId, name` | revision, templateId, familyId, openTemplateId, message | engineer |
| `renameTemplateFamily` | `POST /commands/rename-template-family` | `objectId, expectedRevision, familyId, name` | revision, changed | engineer |
| `archiveTemplateFamily` | `POST /commands/archive-template-family` | `objectId, expectedRevision, familyId` | revision, changed | engineer |
| `restoreTemplateFamily` | `POST /commands/restore-template-family` | `objectId, expectedRevision, familyId` | revision, changed | engineer |
| `deleteTemplateFamily` | `POST /commands/delete-template-family` | `objectId, expectedRevision, familyId` | revision, removedTemplateIds, name | engineer |
| `deleteTemplateVersion` | `POST /commands/delete-template-version` | `objectId, expectedRevision, templateId, origin` | revision, openTemplateId, draftMessage | engineer |
| `previewTemplatePublish` | `POST /queries/template-publish-preview` | `objectId, templateId` | revision, ok, title, errors, report, reasonLabel, reasonMaxLength, notice, submit | engineer |
| `publishTemplate` | `POST /commands/publish-template` | `objectId, expectedRevision, templateId, reason` | revision, templateId, version, updatedIds, message | engineer |
| `getTemplateVersionReport` | `POST /queries/template-version-report` | `objectId, templateId, draft` | revision, title, heading, columns, rows, empty, reason | admin, rp, engineer |
| `getTemplateVersionDecisions` | `POST /queries/template-version-decisions` | `objectId, templateId` | revision, title, templateId, version, intro, rows | engineer |
| `previewTemplateImport` | `POST /queries/template-import-preview` | `objectId, files` | title, intro, notice, submit, items, revision | engineer |
| `commitTemplateImport` | `POST /commands/commit-template-import` | `objectId, expectedRevision, files, selected` | revision, created, message | engineer |
| `getTemplateAppliedApartments` | `POST /queries/template-applied-apartments` | `objectId, templateId` | templateId, title, intro, columns, rows, revision | admin, rp, engineer |
| `dismissLayoutNote` | `POST /commands/dismiss-layout-note` | `objectId, rowId, expectedRevision` | rowId, revision | сторона интегратора, доступ к объекту и видимая отметка |
| `setFinalCount` | `POST /commands/set-final-count` | `rowId, expectedRevision, contextToken, value` | ревизия, квартира, этап, пломба | Н: владелец работы |
| `setFinalCheck` | `POST /commands/set-final-check` | `rowId, expectedRevision, contextToken, key, value` | ревизия, квартира, этап, пломба | Н: владелец работы |
| `failFinalCheck` | `POST /commands/fail-final-check` | `rowId, expectedRevision, contextToken, key, detail` | ревизия, квартира, этап, пломба | Н: владелец работы |
| `retryFinalCheck` | `POST /commands/retry-final-check` | `rowId, expectedRevision, contextToken, key` | ревизия, квартира, этап, пломба | Н: владелец работы |
| `runFinalScenario` | `POST /commands/run-final-scenario` | `rowId, expectedRevision, contextToken, key` | ревизия, квартира, этап, пломба | Н: владелец работы |
| `repeatFinalChecks` | `POST /commands/repeat-final-checks` | `rowId, expectedRevision, contextToken` | ревизия, квартира, этап, пломба | Н: владелец работы |
| `attachPackingPhoto` | `POST /commands/attach-packing-photo` | `rowId, expectedRevision, contextToken, kind, code, uploadId` | ревизия, квартира, этап, пломба | Н: владелец работы |
| `setPackingCheck` | `POST /commands/set-packing-check` | `rowId, expectedRevision, contextToken, key, value` | ревизия, квартира, этап, пломба | Н: владелец работы |
| `buildKitDocument` | `POST /commands/build-kit-document` | `rowId, expectedRevision, contextToken, signature` | JSON фиксации документа, не бинарный PDF | Н: владелец работы |
| `downloadSealPdf` | `POST /commands/download-seal-pdf` | `rowId, expectedRevision, contextToken, signature` | JSON фиксации документа, не бинарный PDF | Н: владелец работы |
| `setReturnNewBox` | `POST /commands/set-return-new-box` | `rowId, expectedRevision, contextToken, value` | ревизия, квартира, этап, пломба | Н: владелец работы |
| `getTemplateEditor` | `POST /queries/template-editor` | `objectId, templateId` | TemplateEditorView | admin, rp, engineer |
| `reserveTemplatePositionCode` | `POST /commands/reserve-template-position-code` | `objectId, templateId, typeKey` | резерв кода | engineer |
| `saveTemplateDraft` | `POST /commands/save-template-draft` | `objectId, templateId, template, expectedRevision` | TemplateEditorView, revision | engineer |
| `previewLayoutRevision` | `POST /queries/template-layout-revision-preview` | `objectId, templateId, template` | LayoutRevisionPreview | engineer |
| `publishLayoutRevision` | `POST /commands/publish-layout-revision` | `objectId, templateId, template, reason, expectedRevision` | TemplateEditorView, result, revision | engineer |
| `getHeadBinding` | `POST /previews/head-binding` | `rowId, code` | состояние привязки и доступные действия | Н: владелец работы |
| `confirmSpeakerApp` | `POST /commands/confirm-speaker-app` | `rowId, code, expectedRevision` | revision и результат команды | Н: владелец работы |
| `confirmSpeakerSerial` | `POST /commands/confirm-speaker-serial` | `rowId, code, expectedRevision, sn, model` | revision и результат команды | Н: владелец работы |
| `reopenSpeakerSerial` | `POST /commands/reopen-speaker-serial` | `rowId, code, expectedRevision` | revision и результат команды | Н: владелец работы |
| `useServiceHub` | `POST /commands/use-service-hub` | `rowId, code, expectedRevision, deviceId` | новый deviceId и revision | Н: владелец работы |
| `returnHeadDevice` | `POST /commands/return-head-device` | `rowId, code, expectedRevision` | revision и результат команды | Н: владелец работы |
| `getInvitationOverview` | `POST /queries/resident-invitations` | `objectId` | ограниченный список квартир и статусов | dev, manager |
| `getApartmentInvitation` | `POST /queries/apartment-invitation` | `objectId, rowId` | view строки; share только управомоченному | dev, manager |
| `getResidentAudit` | `POST /queries/resident-audit` | `objectId` | revision, entries (до 200) | dev или manager, член объекта |
| `issueApartmentInvitation` | `POST /commands/issue-apartment-invitation` | `objectId, rowId, lifetime, replace, expectedRevision` | результат для своей строки и revision | ответственный manager |
| `revokeApartmentInvitation` | `POST /commands/revoke-apartment-invitation` | `objectId, rowId, expectedRevision` | результат для своей строки и revision | ответственный manager |
| `takeResponsibleApartments` | `POST /commands/take-responsible-apartments` | `objectId, rowIds, expectedRevision` | результат выбора и revision | manager |
| `assignResponsibleManager` | `POST /commands/assign-responsible-manager` | `objectId, rowIds, managerId, expectedRevision` | результат назначения и revision | dev |
| `previewAssignment` | `POST /previews/assignment` | `kind, ids` | revision, оценка строк | по виду назначения |
| `previewTemplateVersionDecision` | `POST /previews/template-version` | `rowId, targetId, choice, reason, expectedRevision` | решение, последствия, revision | engineer |
| `assign` | `POST /commands/assign` | `kind, ids, targetId, expectedRevision` | revision, changedIds | шаблон: engineer; наладчик: engineer, rp, admin |
| `decideTemplateVersion` | `POST /commands/decide-template-version` | `rowId, targetId, choice, reason, expectedRevision` | revision и результат команды | engineer |
| `startChangeWork` | `POST /commands/start-change-work` | `objectId, rowId, expectedRevision` | revision, rowId, status | Н: владелец работы |
| `confirmChangeReturn` | `POST /commands/confirm-change-return` | `objectId, rowId, code, confirmed, expectedRevision` | revision, rowId, code, status | Н: владелец работы |
| `setChangeTask` | `POST /commands/set-change-task` | `objectId, rowId, index, done` или `newBox`; `expectedRevision` | revision, rowId | Н: владелец работы |
| `finishChangeWork` | `POST /commands/finish-change-work` | `objectId, rowId, expectedRevision` | revision, rowId, status, next, message | Н: владелец работы |
| `continueVersionWork` | `POST /commands/continue-version-work` | `objectId, rowId, expectedRevision` | revision, rowId, workId, status | Н: владелец работы |
| `cancelChangeWork` | `POST /commands/cancel-change-work` | `objectId, rowId, expectedRevision` | revision, rowId, status | engineer |
| `takeAvailableApartment` | `POST /commands/take-apartment` | `rowId, expectedRevision` | revision и результат команды | Н: владелец работы |
| `startAssembly` | `POST /commands/start-assembly` | `rowId, token, confirmations, expectedRevision` | rowId, actorId, revision | Н: владелец работы |
| `changeWorkSession` | `POST /commands/change-work-session` | `rowId, action, expectedRevision, pauseReason (при pause)` | revision и результат команды | Н: владелец работы |
| `confirmHeadIdentity` | `POST /commands/confirm-head-identity` | `rowId, code, expectedRevision, expectedBinding, confirmed` | revision и результат команды | Н: владелец работы |
| `confirmHeadMarking` | `POST /commands/confirm-head-marking` | `rowId, code, expectedRevision, expectedBinding, printed, deviceLabel, slotLabel` | rowId, code, revision | Н: владелец работы |
| `recordHeadCheck` | `POST /commands/record-head-check` | `rowId, checkId, contextToken, passed, observed, expectedRevision` | rowId, passed, advanced, revision | Н: владелец работы |
| `suggestApartmentExternalId` | `POST /previews/apartment-external-id` | `objectId` | externalId, revision | engineer |
| `previewApartmentImport` | `POST /previews/apartment-import` | `objectId, fileName, rows` | fileName, items, counts, revision | engineer |
| `createApartment` | `POST /commands/create-apartment` | `objectId, number, floor, section, additional, externalId, templateId?, expectedRevision` | созданная строка (`templateId`, если назначен) и revision | engineer |
| `commitApartmentImport` | `POST /commands/import-apartments` | `objectId, fileName, rows, expectedRevision` | итоги импорта и revision | engineer |
| `updateApartmentParams` | `POST /commands/update-apartment-params` | `objectId, apartmentId, section, floor, extra, expectedRevision` | revision, apartment, message | engineer |
| `deleteApartment` | `POST /commands/delete-apartment` | `objectId, apartmentId, expectedRevision` | revision, apartmentId, number, message | engineer |
| `startDevicePairing` | `POST /commands/start-device-pairing` | `rowId, code, expectedRevision` | revision и результат команды | Н: владелец работы |
| `stopDevicePairing` | `POST /commands/stop-device-pairing` | `rowId, expectedRevision` | revision и результат команды | Н: владелец работы |
| `rejectPairedDevice` | `POST /commands/reject-paired-device` | `rowId, code, expectedRevision` | revision и результат команды | Н: владелец работы |
| `removeExtraDevice` | `POST /commands/remove-extra-device` | `rowId, deviceId, expectedRevision` | revision и результат команды | Н: владелец работы |
| `applyDeviceSettings` | `POST /commands/apply-device-settings` | `rowId, code, expectedRevision` | rowId, revision, operation; затем опрос статуса | Н: владелец работы |
| `sendDeviceCommand` | `POST /commands/send-device-command` | `rowId, code, expectedRevision, command, channel` | revision и результат команды | Н: владелец работы |
| `setDeviceCheck` | `POST /commands/set-device-check` | `rowId, code, expectedRevision, kind, value, channel` | revision и результат команды | Н: владелец работы |
| `recordDeviceLabelPrint` | `POST /commands/record-device-label-print` | `rowId, code, expectedRevision` | revision и результат команды | Н: владелец работы |
| `recordChannelFailure` | `POST /commands/record-channel-failure` | `rowId, code, expectedRevision, channel, observed` | revision и результат команды | Н: владелец работы |
| `retryChannel` | `POST /commands/retry-channel` | `rowId, code, expectedRevision, channel` | revision и результат команды | Н: владелец работы |
| `getReturnToWork` | `POST /previews/return-to-work` | `objectId, rowId` | objectId, rowId, revision, canReturn, mode (`assembly` / `service` / null), defaultWorker, defaultStage, stages (у `service` без `packing`) | сторона интегратора |
| `returnToWork` (Р-130, Р-131) | `POST /commands/return-to-work` | `objectId, rowId, reason, workerId, stage, expectedRevision` | ровно rowId, revision = expectedRevision + 1, mode, serviceId (у `service` – SRV-N, иначе null) | admin, rp, engineer |
| `stagePackingPhoto` | `POST multipart /uploads/packing-photo` | `objectId, rowId, expectedRevision, contextToken, kind, code, file, takenAt, thumb` | uploadId, метаданные | Н: владелец работы |
| `getPackingPhoto` | `GET /files/packing-photo` | `objectId, rowId, ref, variant` | Blob разрешённого изображения | Доступ к объекту и строке |

Для стадии фото сначала загрузить файл, затем отдельной командой связать `uploadId` с квартирой; загрузка сама по себе не подтверждает упаковку или пломбу. Время снимка не сверяется с текущим временем или предыдущим этапом; проверки состояния упаковки, типа и размера файла остаются. Не выдавать произвольный файл по присланному пути. Методы сброса, смены демоаккаунта, генерации телеметрии и учебного получения не входят в контракт Go.

`completeServiceWork` (Р-131): назначенный наладчик, сервис в работе, итоговые проверки пройдены; `completion` — непустой комментарий, иначе 422. Полей `place` и `workTypes` нет. Результат — комплект снова К9, пломба и фото прежние.

Удаление и архив (Р-03, Р-04, Р-128). Кнопку «Удалить квартиру» показывает только `allowedActions` карточки (`deleteApartment`): инженер, статус К1 или К2, объект не в архиве; команда повторяет проверки в момент записи. `getObjectInfo.lifecycle = {archived, apartments, shipped, actions, blockers}`: `actions` – `['deleteObject']` без отгруженных квартир, `['archiveObject']` с отгруженными, `['restoreObject']` архивному объекту, `[]` не администратору. `blockers.deleteObject = {reason: 'OBJECT_HAS_ACTIVE_WORK', message, apartments}` – удаление запрещено, пока идут наладка или работы (квартира вне К1/К2 или открытый сервис): UI показывает кнопку недоступной и `message` («Удалить нельзя: …»), команда повторяет проверку и отвечает 409 `CONFLICT`. Удаление объекта каскадно убирает квартиры, их заявки, шаблоны, отгрузки, приглашения жителей и доступ сотрудников; журналы аудита и архив работ остаются. Архив: `object.archived: true`, реквизиты и состав квартир не меняются, работы и сервис по квартирам продолжаются. `restoreObject` (только admin, с подтверждением в UI) снимает архив: объект снова редактируется, `actions` – снова `['archiveObject']`. Архив работ удалённого объекта не удаляется. В `getWorkspace.objects` у архивного объекта `archived: true`.

Отказы добавленных операций. 401 `AUTH_REQUIRED` действует для всех; `expectedRevision` не совпал: 409.

| Операция | Отказы (HTTP: условие) |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getApartmentWorkspace` | 404: строка вне объекта или не отгружена для dev/manager; `CONTRACT`: ответ не по форме или чужая область |
| `getWorkArchive` | 403: роль вне списка или объект вне сессии; 404: `rowId` вне доступных строк; `CONTRACT`: лишние поля или чужая область |
| `updateOrganizationContact` | 403, 409, 422: нет телефона и почты |
| `listEmployees`, `getEmployeeForm`, `getEmployeeAccess`, `getTeamDraft` | 403 |
| `createEmployee` | 403; 409: e-mail уже в пуле, `details.reason: employeeExists`; 422: поля, недоступная роль, роли разных сторон |
| `updateEmployee` | 403; 409: `stamp` не совпал; 422 |
| `updateEmployeeAccess`, `restoreEmployee` | 403, 409, 422: роли или объекты |
| `deactivateEmployee` | 403, 409 |
| `grantObjectAccess` | 403; 409: состав выбранных изменился, ничего не применено; 422: нет доступных объектов |
| `previewTeamChanges`, `applyTeamChanges` | 403; 409: `details.reason: teamChanged` (отпечаток или право); 422: нет изменений |
| `archiveTemplateFamily` | 403 `TEMPLATES_WRITE_DENIED`; 404 `OBJECT_NOT_FOUND`, `TEMPLATE_FAMILY_NOT_FOUND`; 409 `REVISION_MISMATCH`; повтор: успех, `changed: false`, ревизия прежняя |
| `restoreTemplateFamily` | 403 `TEMPLATES_WRITE_DENIED`; 404 `OBJECT_NOT_FOUND`, `TEMPLATE_FAMILY_NOT_FOUND`; 409 `REVISION_MISMATCH`; повтор: успех, `changed: false`, ревизия прежняя |
| `previewTemplateImport` | 403 `TEMPLATES_WRITE_DENIED`; 404; 422 `IMPORT_FILES_REQUIRED`, `IMPORT_TOO_MANY_FILES`; ошибка файла: в `items`, не отказ |
| `commitTemplateImport` | как `previewTemplateImport`; 409 `IMPORT_FILE_INVALID`, `REVISION_MISMATCH`; 422 `IMPORT_NOTHING_SELECTED` |
| `getTemplateAppliedApartments` | 403 `TEMPLATES_READ_DENIED`; 404 `OBJECT_NOT_FOUND`, `TEMPLATES_NOT_SUPPORTED`, `TEMPLATE_NOT_FOUND` |
| `startChangeWork`, `finishChangeWork`, `continueVersionWork` | 404; `BLOCKED`: наладчику, шаг недоступен; 403: прочим ролям |
| `confirmChangeReturn` | как выше; 422: нет `confirmed: true` |
| `setChangeTask` | как выше; 422: неизвестное задание, `newBox` не для вскрытого комплекта |
| `cancelChangeWork` | 404; `BLOCKED`: инженеру после начала изменений; 403: прочим ролям |
| `updateApartmentParams` | 403: не инженер; 404: квартира вне объекта; 422: `number`, `externalId` или лишнее поле, значения; `BLOCKED`: у жителя или отгружена без начатого сервиса |
| `deleteApartment` (Р-03) | 403: не инженер; 422: лишнее поле; 404: квартира вне объекта; 409 `REVISION_MISMATCH`; 409 `BLOCKED` `APARTMENT_NOT_DELETABLE`, `details {status}`: статус вне К1, К2; 409 `BLOCKED` `OBJECT_ARCHIVED` |
| `deleteObject` (Р-04) | 403: не admin; 409 `BLOCKED` `OBJECT_HAS_SHIPPED`, `details {shipped}`: есть отгруженные квартиры (К9–К14); 409 `CONFLICT` `OBJECT_HAS_ACTIVE_WORK`, `details {apartments}` (Р-128): отгрузок нет, но идут наладка или работы – квартира вне К1/К2, открытая доработка или сервис |
| `archiveObject` (Р-04) | 403: не admin; 409 `BLOCKED` `OBJECT_NOTHING_SHIPPED`: отгруженных нет, объект удаляется; 409 `BLOCKED` `OBJECT_ARCHIVED`: уже в архиве |
| `restoreObject` (Р-128) | 403: не admin; 409 `BLOCKED` `OBJECT_NOT_ARCHIVED`: объект не в архиве; 409 `CONFLICT`: устаревшая ревизия |
| `updateObjectInfo`, `createApartment`, `commitApartmentImport` | 409 `BLOCKED` `OBJECT_ARCHIVED`: объект в архиве (Р-04) |
| `getReturnToWork` | 403: не сторона интегратора или сотрудник неактивен; 404: строки нет в объекте; `CONTRACT`: ответ не по форме; `canReturn` – false вне К5 и К9 (не у жителя, без начатого сервиса) или без роли admin, rp, engineer |
| `returnToWork` (Р-130, Р-131) | 403 `FORBIDDEN`: не admin, rp, engineer; 409 `CONFLICT`: устаревшая ревизия; 409 `BLOCKED`: комплект не К5 и не К9 (не собран, у жителя, сервис уже начат), у наладчика другая активная квартира (Р-131, «Сначала завершите или приостановите квартиру N»); 422 `VALIDATION`: пустая причина, `workerId` не активный наладчик объекта, `stage` не из `heads, devices, tests, packing` (у К9 — без `packing`); ответ не ровно `{rowId, revision, mode, serviceId}`: `OUTCOME_UNKNOWN` |

## Изменение версии и работы по квартире (UC04, UC12)

Решение касается одной квартиры, а не всего семейства шаблонов. Область квартиры определяется `objectId, rowId`; `expectedRevision` сверяется с прочитанным состоянием. Команды возвращают новую `revision`. Роль и исполнитель определяются сессией, а не подписью в браузере.

- **Решение инженера:** `POST /previews/template-version` проверяет `targetId, choice, reason` и возвращает `source, target, changesConfiguration, work` без записи. `POST /commands/decide-template-version` повторяет проверку; Вариантов ровно два (Р-123): `choice=apply` – «Обновить», может назначить работу; `choice=keep` – «Оставить как было», требует непустой причины. Решение не подтверждает тесты приборов и не создаёт пломбу.
- **Замены шаблона и разукомплектования нет (Р-122):** методов `previewTemplateReplacement`, `assignTemplateReplacement`, `finishDisassembly` и маршрутов `/previews/template-replacement`, `/commands/assign-template-replacement`, `/commands/finish-disassembly` нет. Шаблон К1 и К2 назначают и меняют в реестре (`assign`) и при создании квартиры. После начала сборки шаблон не меняется: устройства освобождает «Заменить устройство», собранный комплект (К5) возвращают в работу с причиной (Р-130), дальше действует решение по версии начатой сборки. Работа по изменению всегда `kind: update`, значение `replace` сервер отклоняет как повреждённое состояние.
- **Работа наладчика:** `POST /commands/start-change-work` открывает работу. Для отключения затронутых новой версией приборов `POST /commands/confirm-change-return` принимает `code` и `confirmed: true`; после последнего отключения новая конфигурация применяется выборочно, незатронутые привязки сохраняются. `POST /commands/set-change-task` принимает либо `index, done` для задания, либо `newBox` для ранее опломбированного комплекта.
- **Завершение и продолжение:** `POST /commands/finish-change-work` повторно проверяет техническую готовность; `POST /commands/continue-version-work` переходит к согласованной следующей цели без промежуточного пломбирования. `POST /commands/cancel-change-work` доступен инженеру только до начала физических изменений. Для применённого `update` без следующей цели техническая готовность может установиться внутри команды по фактическим результатам всех заданий и проверок. В проверенном пути до отгрузки работа закрывается при новой пломбе, а не при выборе версии.

Сопоставление методов и URL: [маршруты работ](../frontend/src/change_work/routes.ts). Предусловия и автоматический пересчёт: [правила наладки](../frontend/src/change_work/rules.ts) и [проверка готовности update](../frontend/src/change_work/auto-technical.ts).

## Импорт шаблонов и квартиры версии

Импорт и архивирование требуют инженерного права записи; для просмотра квартир версии достаточно права чтения шаблонов этого объекта. Роль в теле запроса не заменяет серверную сессию.

- **Проверить файлы:** `POST /queries/template-import-preview` принимает `objectId, files`, где файл имеет `name, size, text`. От 1 до 30 файлов; до 2 500 000 байт на файл, проверяется и фактический размер текста в UTF-8. Ответ `items` сохраняет индекс и результат каждого файла (`ok`, ошибка или сведения о шаблоне); запрос не пишет данные.
- **Импортировать выбранные:** `POST /commands/commit-template-import` принимает `objectId, files, selected, expectedRevision`. `selected` содержит индексы, начиная с нуля. Сервер повторно читает файлы: выбранный некорректный файл отклоняет команду, отсутствие выбранных не создаёт черновиков. Успех возвращает `revision` и `created` с новыми `templateId`. Для каждого выбранного файла создаётся отдельный черновик v1 без физических экземпляров, назначений квартир и прежней истории.
- **Квартиры версии:** `POST /queries/template-applied-apartments` принимает `objectId, templateId` и возвращает `rows` с номером, этапом комплекта (`kitKey, kitLabel`) и состоянием передачи (`delivery, deliveryLabel`). В выборке только фактическое назначение этой версии, не ожидающее решение и не все квартиры семейства. Чтение списка не даёт прав записи.
- **Архивирование:** `POST /commands/archive-template-family` принимает `objectId, familyId, expectedRevision`. Архивное семейство идёт в конце списка и исключается из выбора для назначения и смены шаблона, но уже назначенный состав не меняется.
- **Возврат из архива:** `POST /commands/restore-template-family` – те же поля, право и ошибки, что у архивирования. Снимает признак архива семейства (и устаревший признак на версиях), семейство возвращается в общий порядок списка и снова доступно для назначения и смены шаблона; квартиры и версии не меняются. В `allowedActions` семейства вместо `archive` приходит `restore`. Новая версия архивного семейства запрещена (`blockers.newVersion` `FAMILY_ARCHIVED`, `createTemplateVersion` – 409 `FAMILY_ARCHIVED`, в редакторе `capabilities.newVersion: false`): сначала вернуть из архива. Повтор для неархивного семейства: успех, `changed: false`, ревизия прежняя. [Команды](../frontend/src/templates/commands.ts).

## Назначение шаблона квартире

Одна команда реестра – `previewAssignment` → `assign` с `kind: template`; право – `capabilities.template` реестра (матрица `template_assign`, сейчас только инженер). Цель – последняя опубликованная версия неархивного семейства объекта; квартира с шаблоном, у жителя или отгруженная не подходит. Входы UI ([правила](../frontend/src/templates/assignment.ts)):

- **«Добавить квартиру»:** необязательное поле «Шаблон» (варианты – `registry.templates`, по умолчанию «Без шаблона»). `createApartment` с `templateId` создаёт квартиру и назначает версию одной записью; недоступный шаблон – 422 без создания квартиры. Поле передаётся, только если у сессии есть право назначения.
- **Карточка квартиры без шаблона:** «Назначить шаблон» → выбор опубликованного шаблона → предпросмотр одной квартиры → «Подтвердить назначение».
- **Редактор шаблона:** `TemplateEditorView.capabilities.assignApartments` – только для просмотра последней опубликованной версии неархивного семейства и при праве назначения. «Назначить квартирам» показывает квартиры объекта без шаблона с предпросмотром, «Выбрать все» и подтверждением; `assign` уходит с `targetId` этой версии.

Кнопка «Решения по квартирам» в редакторе (`capabilities.versionDecisions`) показывается акцентной, только когда есть ожидающие решения.

Строка `rows[]` в `getTemplateVersionDecisions`: `id, number, version, keepVersion, kit` и при ожидании второй стороны `decisionBlocker`. `kit` – проекция для бейджа статуса комплекта (`kitKey, kitLabel, service, workCase{kind,status}`), та же, что у строки реестра (`api/kit-badge-row.ts`); отдельной текстовой подписи состояния нет. В диалоге обе кнопки решения – табличные secondary в одну строку.

## Группы устройств шаблона

- **Хранение:** `Template.groups[]` = `{ id, name, room, type, members }` в `saveTemplateDraft`: исполнительные логические каналы (`{code}` или `{code}~{index}`) одного `typeId` каталога, не меньше двух, канал – в одной группе, `room` – не `r0`, имя до 80 символов и уникально без учёта регистра. Комната каналов равна комнате группы. Сохранение проверяет только форму (`TEMPLATE_STRUCTURE`), правила – `previewTemplatePublish`. Правка групп опубликованной версии – через новую версию шаблона. [Схема](../frontend/src/template_editor/contract.ts), [правила](../frontend/src/template_editor/groups.ts).
- **Сценарии:** действие `{ kind: 'group', group, command: 'on' | 'off' }`; доступно для группы с командами типа. Расформированная группа – ошибка предпросмотра публикации.
- **Наладка:** `WorkspaceNode.group` – название группы; наладчику группа видна только папкой.
- **УД:** UI вызывает только API ЛК; ручки групп УД вызывает сервер, см. [границу с УД](ud-integration.md).

## Состав команды объекта

`POST /queries/team-draft` читает состав, `POST /queries/team-changes-preview` показывает предполагаемые изменения, `POST /commands/apply-team-changes` записывает подтверждённый выбор. Создание через `POST /commands/create-employee` не добавляет сотрудника в объект само по себе. Поля каждой операции, включая выдачу и восстановление доступа, перечислены в [контракте пользователей](../frontend/src/users_object/routes.ts). Список объектов, явно выдаваемых другому сотруднику, не определяет права инициатора. Снять собственный доступ к объекту нельзя, в том числе через групповое изменение состава.

## Изоляция DTO и житель

- **Внешняя строка реестра:** только отгруженные строки своего объекта. Разрешённые верхнеуровневые поля: `id`, `obj`, `number`, `floor`, `section`, `additional`, `extra`, `externalId`, `tpl`, `version`, `templateLabel`, `templateFamily`, `templateLayoutRevision`, `templateState`, `kitKey`, `kitStatus`, `kitLabel`, `deliveryLabel`, `worker`, `workerLabel`, `shipped`, `resident`, `service`, `serviceLabel`, `changeWork`, `layoutNotices`, `physicalCount`, `logicalCount`, `shipdate`, `basis`, `workflow`, `attentionReasons`, `workCase`, `kitFilter`. Это имена полей проекции, а не разрешение сериализовать внутренние объекты: вложенные `templateState, changeWork, service, workflow, workCase` тоже фильтруются. У внешней стороны `layoutNotices` пуст; фильтр состояния принимает только `packed, service, none`. [Проектор и проверка полей](../frontend/src/api/registry-row-contract.ts).
- **Архив и сервис:** ответ отдельного запроса привязан к активной сессии, роли, объекту и квартире. У архивной строки свой allowlist: нельзя возвращать живой рабочий снимок, историю поиска, тело пломбы, полные привязки или технические credentials. У сервиса наружу уходят только разрешённые атрибуция, история, действия и причины; рабочий grant содержит только `{active:true}` для своей строки, а не весь запрос. [Архив](../frontend/src/archive/contract.ts), [сервис](../frontend/src/shipments_service/service-contract.ts).
- **Приглашение сотрудника:** overview и детальная карточка проверяются раздельно, не показывают чужой share и не сохраняют ссылку предыдущей квартиры на первом кадре. Идентификатор навигации и временная ссылка получения не должны появляться в отчётах, логах или трассировке. [Контракт](../frontend/src/api/staff-invitation-contract.ts).
- **Публичная поверхность:** `POST /public/resident/navigation`, `POST /public/resident/navigation/confirm`, `POST /public/resident/navigation/reject`: JSON `{token}` → допустимая проекция страницы со `state` (NP). Вызов без cookie сотрудника (`credentials: omit`), токен в теле, не в query; не отдавайте ею профиль сотрудника, сырой реестр или техническую операцию УД. Не документируйте учебный экран получения как реальный backend ACK. [Клиент жителя](../frontend/src/resident/http-resident-api.ts).
- **Сроки ссылок (UC-19):** навигационная ссылка действует выбранный срок приглашения. Ссылка для получения дома в мобильном приложении действует 10 минут с выдачи; пока приглашение действительно, житель может запросить новую.
- **Передача (UC-20/21):** подтверждённая смена аккаунта привязки переводит комплект из К9 в К14; если смены не было, остаётся К9. Таймаут не доказывает успех и не вводит статус «требует восстановления передачи». Восстановление относится к внешнему сервису, не к командам ЛК.

## XLSX: 25 колонок в фиксированном порядке

Это экспорт по доступной объектной проекции, не API выдачи полной рабочей базы. Фильтры экрана не сужают отчёт, а роль и архивная граница сохраняются. Пустое/недоступное значение не надо додумывать из другой стороны; идентификаторы и текст не превращайте в формулы. Канонический порядок задаёт [модель отчёта](../frontend/src/registry/report.ts).

1. Дата и время снимка
2. ID объекта
3. Объект
4. Внешний ID
5. Квартира
6. Секция
7. Дополнительно
8. Этаж
9. Статус комплекта
10. Сервис
11. Статус отгрузки
12. Шаблон
13. Версия шаблона
14. Состояние шаблона
15. Причина сохранения версии
16. Исполнитель сборки
17. Сервисное обращение
18. Статус обращения
19. Исполнитель сервиса
20. Дата отгрузки
21. Основание отгрузки
22. Требует внимания
23. Причина проблемы
24. Физических приборов
25. Логических устройств
