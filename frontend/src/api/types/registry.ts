// DTO чтения реестра: ответ GET /api/cabinet/v1/registry?objectId=…
// Поля выведены из проверки ответа клиентом (validateRegistry в api/http-application.ts) и
// производителя ответа эмулятора (getRegistry в api/demo.ts). Строка реестра для внешней
// стороны и квартиры «У жителя» ограничена allowlist из api/registry-row-contract.ts.
import type { Row, Template } from '../../types/domain.ts';
import type { Session } from './session.ts';

/** Права роли в реестре (capabilities[role]). */
export interface RegistryCapabilities {
  template: boolean;
  worker: boolean;
  /** UC-02: добавление и импорт квартир; только инженерной сессии. Может отсутствовать. */
  apartments?: boolean;
  /** Решение инженера по версии шаблона; нет флага — только чтение. */
  versionDecision?: boolean;
  /** Грант наладчика объекта (в т. ч. совмещённый РП+наладчик). */
  commission?: boolean;
  /** false скрывает «Сохранить отчёт» (reportAccess); производители флаг не задают. */
  report?: boolean;
}

export interface RegistryWorker {
  id: string;
  name: string;
  [extra: string]: unknown;
}

/** Активный поиск сопряжения по объекту (pairingSearches[obj]). */
export interface RegistryPairingSearch {
  id: string;
  obj: string;
  rowId: string;
  head: string;
  active: boolean;
  /** Окончание окна поиска (активный поиск, publicPairingSearches). */
  expiresAt?: string;
  [extra: string]: unknown;
}

/** Нерешённый долг настроек (settingsDebts[rowId][code]). */
export interface RegistrySettingsDebt {
  status: 'unresolved';
  deviceId: string;
}

/** Тело ответа /registry (до присоединения подтверждённой сессии клиентом). */
export interface RegistryResponse {
  revision: number;
  objectId?: string;
  objectLabel?: string;
  rows: Row[];
  templates: Template[];
  workers: RegistryWorker[];
  /** Подписи ролей: role → название. */
  roles: Record<string, string>;
  /** Подписи этапов комплекта: kitKey → название. */
  stages: Record<string, string>;
  capabilities: Record<string, RegistryCapabilities>;
  pairingSearches?: Record<string, RegistryPairingSearch>;
  settingsDebts?: Record<string, Record<string, RegistrySettingsDebt>>;
  /** UC-18 × UC-08: {rowId: {active: true}} для своей рабочей строки наладчика. */
  serviceContexts?: Record<string, { active: true }>;
  /** Сессия в теле HTTP-ответа (проверяется adoptSession). */
  session?: unknown;
  [extra: string]: unknown;
}

/** Результат getRegistry() адаптера: снимок + подтверждённая сессия. */
export type RegistrySnapshot = RegistryResponse & {
  session: Session;
  apiMode: 'http' | 'demo';
};

/** Строка предпросмотра массового назначения (preview в api/demo.ts). */
export interface AssignmentItem {
  id: string;
  number: string | number;
  eligible: boolean;
  reason: string;
}

/** Ответ previewAssignment: ревизия, к которой привязан предпросмотр, и строки. */
export interface AssignmentPreview {
  revision: number;
  role: string;
  kind: string;
  items: AssignmentItem[];
}

/** Ответ assign: изменённые и пропущенные строки. */
export interface AssignmentResult {
  revision: number;
  changedIds: string[];
  skipped: AssignmentItem[];
}
