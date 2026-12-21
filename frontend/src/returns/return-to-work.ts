import { resetInstallCheck } from '../install_check/install-check.ts';
import type { ApiErrorClass, CabinetState, Person, Row } from '../types/domain.ts';
import { side } from '../users_object/rules.ts';
import { objectTechnicians } from '../api/object-technicians.ts';
import { activeApartment } from '../api/work-session.ts';
import { sessionBlockers } from '../api/session-blockers.ts';
import { trackStepResets } from '../assembly_finish/step-journal.ts';
import {
  createBlockerTexts,
  createServiceBlocker,
  openStartedService,
} from '../shipments_service/service-rules.ts';

/**
 * Р-130 «Вернуть в работу»: собранный, не отгруженный комплект (К5) возвращается в К3
 * «В работе» на выбранном этапе. Пломба и фото аннулируются сразу; этот этап и следующие
 * сбрасываются каскадно (Р-59), привязки и маркировка сохраняются. Дальше – обычная сборка.
 */
export const RETURN_STAGES = Object.freeze([
  { value: 'heads', label: 'Головные устройства' },
  { value: 'devices', label: 'Устройства' },
  { value: 'tests', label: 'Проверка комплекта' },
  { value: 'packing', label: 'Упаковка' },
] as const);
export type ReturnStage = (typeof RETURN_STAGES)[number]['value'];
export const DEFAULT_RETURN_STAGE: ReturnStage = 'packing';
/**
 * Р-131: сервис – тот же «Вернуть в работу», но для отгруженного комплекта (К9) и без
 * повторной упаковки: этапа «Упаковка» нет, пломба, фото и снимок готовности не меняются.
 */
export const SERVICE_STAGES = Object.freeze(RETURN_STAGES.filter((s) => s.value !== 'packing'));
export const DEFAULT_SERVICE_STAGE: ReturnStage = 'tests';
export type ReturnMode = 'assembly' | 'service';
// Р-137: возвращают в работу РП и инженер интегратора; Администратор (застройщик) – нет.
export const RETURN_ROLES = Object.freeze(['rp', 'engineer']);

const stageLabel = (stage: string) => RETURN_STAGES.find((s) => s.value === stage)?.label || '';
const canManage = (p: Person) =>
  p.active && side(p) === 'integrator' && p.roles.some((r) => RETURN_ROLES.includes(r));

/** Уведомление в карточке наладчика: почему комплект вернули и с какого этапа. */
export interface ReturnNotice {
  kind: ReturnMode;
  reason: string;
  stage: ReturnStage;
}
const STAGE_ORDER: string[] = RETURN_STAGES.map((s) => s.value);
/**
 * Последний возврат в работу (запись finishJournal 'return-to-work') виден, пока комплект в
 * работе и этап, с которого вернули, ещё не пройден заново. Сервис – до «Завершить сервис».
 */
export function returnNotice(row: Row): ReturnNotice | null {
  if (!row?.started || row.resident) return null;
  const last = [...(row.finishJournal || [])].reverse().find((e) => e?.key === 'return-to-work');
  if (!last || typeof last.reason !== 'string' || !last.reason.trim()) return null;
  const service = Boolean(last.service);
  if (service !== (row.workCase?.kind === 'service')) return null;
  if (!service && (row.sealed || row.shipped)) return null;
  const to = STAGE_ORDER.indexOf(last.to as string),
    at = STAGE_ORDER.indexOf(row.phase as string);
  if (to < 0 || at > to) return null;
  return {
    kind: service ? 'service' : 'assembly',
    reason: last.reason,
    stage: last.to as ReturnStage,
  };
}

/** К5 до отгрузки: опломбирован, не отгружен, не у жителя, без операции на устройстве. */
export const returnable = (row: Row) =>
  Boolean(
    row?.sealed &&
      !row.shipped &&
      !row.resident &&
      !row.service &&
      row.deviceOperation?.status !== 'running',
  );

/** К9: отгружен, не у жителя, сервис не открыт, комплект готов (createServiceBlocker). */
const serviceReturnBlocker = (state: CabinetState, row: Row) =>
  createServiceBlocker(row, 'rp', {
    templates: state.templates || [],
    services: state.services || [],
  });
export const returnMode = (state: CabinetState, row: Row): ReturnMode | null => {
  if (returnable(row)) return 'assembly';
  if (row?.shipped && !row.resident && row.deviceOperation?.status !== 'running')
    return serviceReturnBlocker(state, row) ? null : 'service';
  return null;
};

/**
 * Каскадный сброс выбранного этапа и всех последующих (Р-59). Мутирует строку команды.
 * keepPacking – сервис (Р-131): упаковка, пломба и снимок готовности сохраняются.
 */
export function resetFromStage(
  row: Row,
  stage: ReturnStage,
  entry: Record<string, unknown>,
  { keepPacking = false }: { keepPacking?: boolean } = {},
) {
  const order = RETURN_STAGES.map((s) => s.value) as string[];
  const from = order.indexOf(stage);
  const at = (i: string) => from <= order.indexOf(i);
  if (at('heads')) {
    // Этап «Головные устройства» – сверка заново; привязки и маркировка остаются (Р-130).
    delete row.headCheckResults;
    delete row.headIdentityChecks;
    row.headStageHistory = [...(row.headStageHistory || []), { ...entry, to: 'heads' }];
  }
  if (at('devices')) {
    delete row.deviceChecks;
    delete row.deviceFailures;
    row.deviceStageHistory = [
      ...(row.deviceStageHistory || []),
      { ...entry, to: stage === 'heads' ? 'heads' : 'devices' },
    ];
  }
  if (at('tests')) {
    delete row.finalChecks;
    row.finishHistory = [...(row.finishHistory || []), { ...entry, to: 'tests' }];
  }
  row.phase = stage;
  if (keepPacking) return;
  // Возврат собранного комплекта: пломба, фото, документ и снимок готовности аннулируются.
  delete row.packing;
  delete row.readySnapshot;
}

export interface ReturnToWorkInput {
  objectId?: string;
  rowId?: string;
  expectedRevision?: number;
  reason?: unknown;
  workerId?: unknown;
  stage?: unknown;
}

export interface ReturnToWorkView {
  objectId: string;
  rowId: string;
  revision: number;
  canReturn: boolean;
  /** assembly – К5 до отгрузки (Р-130), service – К9 (Р-131). */
  mode: ReturnMode | null;
  defaultWorker: string | null;
  defaultStage: ReturnStage;
  stages: Array<{ value: string; label: string }>;
}

export interface ReturnToWorkDeps {
  resolve: (input: ReturnToWorkInput) => {
    state: CabinetState;
    person: Person;
    objectId: string;
  };
  save: (state: CabinetState) => void;
  ApiError: ApiErrorClass;
  now?: () => string;
}

export function createReturnToWork({
  resolve,
  save,
  ApiError,
  now = () => new Date().toISOString(),
}: ReturnToWorkDeps) {
  function context(input: ReturnToWorkInput) {
    const { state, person, objectId } = resolve(input);
    if (!person.active || side(person) !== 'integrator')
      throw new ApiError('FORBIDDEN', 'Нет доступа');
    const row = state.rows.find((r) => r.obj === objectId && r.id === input.rowId);
    if (!row) throw new ApiError('NOT_FOUND', 'Комплект недоступен');
    return { state, person, row, objectId };
  }
  return {
    async getReturnToWork(input: ReturnToWorkInput = {}): Promise<ReturnToWorkView> {
      const { state, person, row, objectId } = context(input);
      const workers = objectTechnicians(state, row.obj);
      const mode = canManage(person) ? returnMode(state, row) : null;
      const service = mode === 'service';
      return {
        objectId,
        rowId: row.id,
        revision: state.revision,
        canReturn: Boolean(mode),
        mode,
        defaultWorker: workers.some((p) => p.id === row.worker) ? (row.worker as string) : null,
        defaultStage: service ? DEFAULT_SERVICE_STAGE : DEFAULT_RETURN_STAGE,
        stages: (service ? SERVICE_STAGES : RETURN_STAGES).map((s) => ({ ...s })),
      };
    },
    async returnToWork(input: ReturnToWorkInput = {}) {
      const { state, person, row } = context(input);
      if (!canManage(person))
        throw new ApiError(
          'FORBIDDEN',
          'Вернуть комплект в работу может администратор, РП интегратора или инженер',
        );
      if (input.expectedRevision !== state.revision || !Number.isSafeInteger(state.revision + 1))
        throw new ApiError('CONFLICT', 'Состояние изменилось. Обновите карточку.');
      const mode = returnMode(state, row);
      if (!mode) {
        const blocker = row.shipped ? serviceReturnBlocker(state, row) : '';
        throw new ApiError(
          'BLOCKED',
          blocker && blocker !== 'FORBIDDEN'
            ? createBlockerTexts[blocker as keyof typeof createBlockerTexts]
            : 'Вернуть в работу можно собранный комплект до отгрузки или отгруженный до передачи жителю',
        );
      }
      const service = mode === 'service';
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      if (!reason)
        throw new ApiError(
          'VALIDATION',
          service ? 'Опишите работы' : 'Укажите причину возврата в работу',
        );
      if (reason.length > 2000) throw new ApiError('VALIDATION', 'Текст слишком длинный');
      const worker = input.workerId;
      if (
        typeof worker !== 'string' ||
        !objectTechnicians(state, row.obj).some((p) => p.id === worker)
      )
        throw new ApiError('VALIDATION', 'Укажите активного наладчика объекта');
      const stages = service ? SERVICE_STAGES : RETURN_STAGES;
      const stage =
        input.stage === undefined
          ? service
            ? DEFAULT_SERVICE_STAGE
            : DEFAULT_RETURN_STAGE
          : input.stage;
      if (!stages.some((s) => s.value === stage))
        throw new ApiError('VALIDATION', 'Укажите этап, на который вернуть комплект');
      // Р-19: у наладчика одна активная квартира – возвращённый К3 и сервис К12 сразу активны.
      const other = activeApartment(state, worker, row.id);
      if (other)
        throw new ApiError(
          'BLOCKED',
          sessionBlockers.otherApartment(other.id, String(other.number)).message,
        );
      const at = now();
      const revision = ++state.revision;
      const ctx = { actorId: person.id, at, revision };
      const resets = trackStepResets(row);
      if (row.worker !== worker)
        row.assignmentHistory = [
          ...(row.assignmentHistory || []),
          {
            action: 'replace',
            previousWorkerId: row.worker,
            workerId: worker,
            actorId: person.id,
            revision,
            at,
          },
        ];
      resetFromStage(
        row,
        stage as ReturnStage,
        {
          from: service ? 'shipped' : 'packed',
          reason: service ? 'service' : 'return-to-work',
          ...ctx,
        },
        { keepPacking: service },
      );
      Object.assign(row, { worker, started: true, paused: false, sealed: false });
      // Р-138: возврат в работу (К5, сервис К9) сбрасывает «Монтаж подтверждён».
      resetInstallCheck(row, { by: person.id, at, revision });
      delete row.needsReassignment;
      const opened = service
        ? openStartedService(state, row, {
            by: person.id,
            byName: person.name,
            problem: reason,
            stage: stage as string,
            worker,
            at,
          })
        : null;
      row.finishJournal = [
        ...(row.finishJournal || []),
        {
          key: 'return-to-work',
          text: service
            ? `Сервис ${opened!.id} начат с этапа «${stageLabel(stage as string)}»: ${reason}`
            : `Комплект возвращён в работу на этап «${stageLabel(stage as string)}»: ${reason}`,
          reason,
          to: stage as string,
          ...(opened ? { service: opened.id } : {}),
          by: person.id,
          ...ctx,
        },
      ];
      resets(ctx, service ? 'комплект взят в сервис' : 'комплект возвращён в работу');
      save(state);
      return { rowId: row.id, revision: state.revision, mode, serviceId: opened?.id || null };
    },
  };
}
