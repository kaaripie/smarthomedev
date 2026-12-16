import type { ApiErrorClass, CabinetState, Person, Row } from '../types/domain.ts';
import { side } from '../users_object/rules.ts';
import { objectTechnicians } from '../api/object-technicians.ts';
import { activeApartment } from '../api/work-session.ts';
import { sessionBlockers } from '../api/session-blockers.ts';
import { trackStepResets } from '../assembly_finish/step-journal.ts';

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
export const RETURN_ROLES = Object.freeze(['admin', 'rp', 'engineer']);

const stageLabel = (stage: string) => RETURN_STAGES.find((s) => s.value === stage)?.label || '';
const canManage = (p: Person) =>
  p.active && side(p) === 'integrator' && p.roles.some((r) => RETURN_ROLES.includes(r));

/** К5 до отгрузки: опломбирован, не отгружен, не у жителя, без операции на устройстве. */
export const returnable = (row: Row) =>
  Boolean(
    row?.sealed &&
      !row.shipped &&
      !row.resident &&
      !row.service &&
      row.deviceOperation?.status !== 'running',
  );

/** Каскадный сброс выбранного этапа и всех последующих (Р-59). Мутирует строку команды. */
export function resetFromStage(row: Row, stage: ReturnStage, entry: Record<string, unknown>) {
  const order = RETURN_STAGES.map((s) => s.value) as string[];
  const from = order.indexOf(stage);
  const at = (i: string) => from <= order.indexOf(i);
  if (at('heads')) {
    delete row.headCheckResults;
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
  // Упаковка сбрасывается всегда: пломба, фото, документ и снимок готовности аннулируются.
  delete row.packing;
  delete row.readySnapshot;
  row.phase = stage;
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
      return {
        objectId,
        rowId: row.id,
        revision: state.revision,
        canReturn: canManage(person) && returnable(row),
        defaultWorker: workers.some((p) => p.id === row.worker) ? (row.worker as string) : null,
        defaultStage: DEFAULT_RETURN_STAGE,
        stages: RETURN_STAGES.map((s) => ({ ...s })),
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
      if (!returnable(row))
        throw new ApiError(
          'BLOCKED',
          'Вернуть в работу можно только собранный, не отгруженный комплект',
        );
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      if (!reason) throw new ApiError('VALIDATION', 'Укажите причину возврата в работу');
      if (reason.length > 2000) throw new ApiError('VALIDATION', 'Причина слишком длинная');
      const worker = input.workerId;
      if (
        typeof worker !== 'string' ||
        !objectTechnicians(state, row.obj).some((p) => p.id === worker)
      )
        throw new ApiError('VALIDATION', 'Укажите активного наладчика объекта');
      const stage = input.stage === undefined ? DEFAULT_RETURN_STAGE : input.stage;
      if (!RETURN_STAGES.some((s) => s.value === stage))
        throw new ApiError('VALIDATION', 'Укажите этап, на который вернуть комплект');
      // Р-19: у наладчика одна активная сборка – возвращённый К3 сразу активен.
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
      resetFromStage(row, stage as ReturnStage, {
        from: 'packed',
        reason: 'return-to-work',
        ...ctx,
      });
      Object.assign(row, { worker, started: true, paused: false, sealed: false });
      delete row.needsReassignment;
      row.finishJournal = [
        ...(row.finishJournal || []),
        {
          key: 'return-to-work',
          text: `Комплект возвращён в работу на этап «${stageLabel(stage as string)}»: ${reason}`,
          reason,
          to: stage as string,
          by: person.id,
          ...ctx,
        },
      ];
      resets(ctx, 'комплект возвращён в работу');
      save(state);
      return { rowId: row.id, revision: state.revision };
    },
  };
}
