import type {
  ApiErrorClass,
  ApiErrorInstance,
  CabinetState,
  HistoryEntry,
  Role,
  Row,
} from '../types/domain.ts';
import type { FinalCtx, FinalKit, FinalResults, ScenarioDispatch } from './final-checks.ts';
import type { PackingContext, PackingGate, PackingState, PhotoFile } from './packing.ts';
import type { FinishFlow } from './projection.ts';
import type { PhotoBlobs } from './photo-blobs.ts';
import { trackStepResets } from './step-journal.ts';
import { duringCheck } from '../api/pairing-pause.ts';
import { workspaceFacts } from './workspace-facts.ts';
// Команды API ЛК шагов «Проверка комплекта» и «Упаковка» (демо-сервер в браузере и эталон для Go).
// Форма как у createAssemblyStartMethods: { role, actorId, rowId, expectedRevision, contextToken, … }.
// Каждая команда заново строит проекцию из текущего состояния; браузерные флаги не используются.

import { serviceAssemblyContext } from '../api/service-assembly.ts';
import { workers } from '../domain.ts';
import { AssemblyFinishError } from './errors.ts';
import { finalizeManualReturn } from '../returns/manual-return.ts';
import {
  failFinalCheck,
  recordScenarioRun,
  repeatFinalChecks,
  retryFinalCheck,
  setFinalCheck,
  setFinalCount,
} from './final-checks.ts';
import {
  MESSAGES as MESSAGES_PACK,
  completePacking,
  invalidatePacking,
  packingBlockers,
  recordDocument,
  recordSealPdf,
  setPackingCheck,
  uploadPhoto,
} from './packing.ts';
import {
  currentPacking,
  currentResults,
  defaultFlowAdapter,
  finishGate,
  testsBlockers,
} from './projection.ts';
import { kitDocumentModel, personName, sealModel } from './kit-document.ts';
import { recordOwner } from '../api/assembly-owner.ts';
import { captureReadyRecord } from '../archive/ready-record.ts';
import { finalizeChangeWork } from '../change_work/engine.ts';
import { reconcileUpdateTechnical } from '../change_work/auto-technical.ts';
import { pendingVersionDecision } from '../template-versions.ts';

/**
 * Демо-эмуляция запуска сценария. В контракте УД нет ручки запуска сценария, поэтому реальная
 * доставка, исполнение и ошибки устройства остаются неподтверждёнными: запись помечается emulated.
 */
export const demoScenarioRunner = Object.freeze({
  emulated: true,
  async run({ rowId, key }: { rowId: string; key: string }) {
    return { accepted: true, emulated: true, operationId: 'demo-run-' + rowId + '-' + key };
  },
});

const MAX_DETAIL = 1000;
const PHOTO_KINDS = ['devices', 'box', 'sealed'];
const STAGED_TTL_MS = 30 * 60 * 1000;
const isBlob = (value: unknown): value is Blob =>
  typeof Blob !== 'undefined' && value instanceof Blob;

/** Все ссылки на бинарь фото, упомянутые в квартире. */
/**
 * Право работать наладчиком на объекте квартиры — по справочнику сотрудников сервера, а не по
 * основной роли навигации (совмещённый РП+наладчик rp2, тесты combined-technician.test.mjs и
 * e2e/tests/combined-technician.spec.mjs):
 * активен, явная роль tech, роль сессии принадлежит сотруднику, без ролей dev/manager, член объекта.
 * Старое состояние без справочника — список наладчиков (как knownWorker в work-session).
 */
export function canWork(
  state: CabinetState,
  row: Row | null | undefined,
  actorId: string | undefined,
  role: Role | undefined,
) {
  if (!actorId || role === 'dev' || role === 'manager') return false;
  if (Array.isArray(state.people)) {
    const person = state.people.find((p) => p.id === actorId);
    return Boolean(
      person?.active &&
        Array.isArray(person.roles) &&
        person.roles.includes('tech') &&
        person.roles.includes(role as Role) &&
        !person.roles.some((r) => r === 'dev' || r === 'manager') &&
        (!row || (Array.isArray(person.objects) && person.objects.includes(row.obj))),
    );
  }
  // Обратная совместимость: старый DTO без справочника — основная роль tech и список наладчиков.
  return role === 'tech' && (state.workers || workers).some((w) => w.id === actorId);
}

export function photoRefs(row: Row) {
  const p = row?.packing?.photos;
  if (!p) return [];
  return [p.box, p.sealed, ...Object.values(p.devices || {})]
    .map((item) => item?.ref)
    .filter((ref): ref is string => typeof ref === 'string' && Boolean(ref));
}

/** Запуск сценария на УД (демо — demoScenarioRunner). */
export interface ScenarioRunner {
  emulated?: boolean;
  run(input: { rowId: string; key: string }): Promise<ScenarioDispatch>;
}

/** Общая форма команд этапов «Проверка комплекта» и «Упаковка». */
export interface AssemblyFinishRequest {
  role?: Role;
  actorId?: string;
  rowId?: string;
  expectedRevision?: number;
  contextToken?: string;
  key?: string;
  value?: unknown;
  detail?: unknown;
  signature?: string;
  kind?: string;
  code?: string;
  file?: unknown;
  thumb?: unknown;
  name?: string;
  takenAt?: string | number;
  uploadId?: unknown;
  ref?: string;
  variant?: 'thumb' | 'file';
}

/** Запись хранилища фото: бинарь, миниатюра и метаданные загрузки (шаг 1). */
interface StagedPhoto {
  file: Blob;
  thumb: Blob | null;
  meta: PhotoFile;
  rowId: string;
  actorId: string;
  kind: string;
  code: string;
  stagedAt: number;
}

type JournalRecord = HistoryEntry | null | undefined;

export interface AssemblyFinishDeps {
  read: () => CabinetState;
  save: (state: CabinetState) => void;
  ApiError: ApiErrorClass;
  flow?: FinishFlow;
  scenarioRunner?: ScenarioRunner | null;
  photos?: PhotoBlobs | null;
  now?: () => string;
  newId?: () => string;
}

export function createAssemblyFinishMethods({
  read,
  save,
  ApiError,
  flow = defaultFlowAdapter,
  scenarioRunner = null,
  photos = null,
  now = () => new Date().toISOString(),
  newId = () => globalThis.crypto.randomUUID(),
}: AssemblyFinishDeps) {
  const fail = (code: string, message: string, reason: string, details?: unknown) => {
    const error = new ApiError(code, message) as ApiErrorInstance & {
      reason?: string;
      details?: unknown;
    };
    if (reason) error.reason = reason;
    if (details) error.details = details;
    return error;
  };
  const rethrow = (error: unknown) => {
    if (error instanceof AssemblyFinishError) {
      throw fail(
        error.code === 'CONFLICT' ? 'BLOCKED' : error.code,
        error.message,
        error.reason,
        error.details,
      );
    }
    throw error;
  };

  function requireSignature(request: AssemblyFinishRequest, gate: PackingGate) {
    if (request.signature !== gate.signature)
      throw fail('CONFLICT', 'Состав изменён — сформируйте PDF заново', 'STALE_DOCUMENT');
  }

  function load(request: AssemblyFinishRequest) {
    const { role, actorId, rowId, expectedRevision, contextToken } = request || {};
    const state = structuredClone(read());
    const target = state.rows.find((item) => item.id === rowId);
    if (!canWork(state, target, actorId, role))
      throw fail('FORBIDDEN', 'Действие доступно только наладчику', 'ROLE');
    if (expectedRevision !== state.revision)
      throw fail('CONFLICT', 'Данные изменились. Обновите карточку квартиры.', 'REVISION');
    const row = state.rows.find((item) => item.id === rowId);
    if (!row) throw fail('NOT_FOUND', 'Квартира не найдена', 'ROW');
    // Эталон: квартира у жильца/передана — никаких записей и файлов (до reconcile и генерации).
    if (row.resident) throw fail('BLOCKED', 'Квартира уже передана жителю', 'RESIDENT');
    // Сервисная замена (UC-18 × UC-08): повторная проверка комплекта отгруженной квартиры —
    // только в едином серверном контексте сервиса (serviceAssemblyContext).
    if (row.shipped && !serviceAssemblyContext(state, row, actorId as string))
      throw fail('BLOCKED', 'Комплект уже передан застройщику', 'SHIPPED');
    // Долгая операция УД этой квартиры (контракт assembly_flow row.deviceOperation).
    if (row.deviceOperation?.status === 'running')
      throw fail('BLOCKED', 'Дождитесь завершения операции на устройстве', 'DEVICE_OPERATION');
    // canWork отказывает без исполнителя.
    const gate = finishGate(state, row, actorId as string, flow);
    if (!gate.kit) throw fail('BLOCKED', gate.reason, 'NO_TEMPLATE');
    const g = gate as typeof gate & { kit: NonNullable<typeof gate.kit> };
    if (contextToken !== g.kit.contextToken)
      throw fail(
        'CONFLICT',
        'Состав или привязки изменились. Обновите карточку квартиры.',
        'CONTEXT',
      );
    if (!Number.isSafeInteger(state.revision + 1))
      throw fail('VALIDATION', 'Исчерпан счётчик ревизий', 'REVISION_LIMIT');
    return { state, row, g, actorId: actorId as string };
  }

  function journal(row: Row, record: JournalRecord, revision: number) {
    if (!record) return;
    row.finishJournal = [
      ...(Array.isArray(row.finishJournal) ? row.finishJournal : []),
      { ...record, revision },
    ];
  }

  function history(
    row: Row,
    from: string,
    to: string,
    actorId: string,
    at: string,
    revision: number,
  ) {
    row.finishHistory = [
      ...(Array.isArray(row.finishHistory) ? row.finishHistory : []),
      { from, to, actorId, at, revision },
    ];
  }

  /** Автопереходы (flowAutoComplete): tests → packing → опломбирован; откат при устаревании. */
  function reconcile(state: CabinetState, row: Row, actorId: string, at: string) {
    let g = finishGate(state, row, actorId, flow);
    if (row.phase === 'packing' && !row.sealed && g.first === 'tests') {
      row.phase = 'tests';
      history(row, 'packing', 'tests', actorId, at, state.revision);
      g = finishGate(state, row, actorId, flow);
    }
    // flowAutoComplete: этап закрывается только при пустом flowBlockers(a,3), а не по одному finalReady.
    if (row.phase === 'tests' && g.testsActive && !testsBlockers(g.gate).length) {
      row.phase = 'packing';
      history(row, 'tests', 'packing', actorId, at, state.revision);
      journal(
        row,
        {
          key: 'step-tests',
          text: 'Этап завершён автоматически: Проверка комплекта',
          detail: '',
          by: actorId,
          at,
        },
        state.revision,
      );
      g = finishGate(state, row, actorId, flow);
    }
    if (row.changeWork?.kind === 'update') {
      reconcileUpdateTechnical(state, row, actorId, g, at);
      g = finishGate(state, row, actorId, flow);
    }
    if (row.phase === 'packing' && g.gate.active) {
      const packing = currentPacking(row, g.gate);
      if (!packingBlockers(packing, g.gate).length) {
        const out = completePacking(packing, g.gate, { actor: actorId, now: at });
        row.packing = out.packing;
        row.sealed = true;
        row.started = false;
        row.paused = false;
        row.phase = null;
        history(row, 'packing', 'sealed', actorId, at, state.revision);
        recordOwner(
          row,
          {
            action: 'assembled',
            actorId,
            workerId: row.worker,
            workerName: personName(state, row.worker),
            revision: state.revision,
            at,
          },
          ApiError,
        );
        journal(row, out.record, state.revision);
        // UC-12 (proto finalizeVersionWorks/finalizeReturnWorks): закрыть применённую работу
        // по изменению и связанную заявку в той же транзакции, что и пломба,
        // до снимка готовности.
        finalizeChangeWork(state, row, {
          at,
          gate: finishGate(state, row, actorId, flow).gate,
          pending: Boolean(pendingVersionDecision(row, state.templates)),
        });
        // Снимок готовности (archive_handoff) — в той же транзакции, что и пломба.
        finalizeManualReturn(row, actorId, at, state.revision);
        row.readySnapshot = captureReadyRecord({
          row,
          facts: workspaceFacts(state, row),
          at,
          workerName: personName(state, row.worker),
          document: kitDocumentModel(state, row),
          seal: sealModel(state, row),
        });
        return { sealed: true };
      }
    }
    return { sealed: false };
  }

  // Ссылки на бинарь фото, которые перестали упоминаться в квартире после команды.
  // Сервер удаляет их сам (замена, каскад, повтор проверок, откат этапа); UI ничего не чистит.
  let orphans: string[] = [];
  async function flushOrphans() {
    const list = orphans;
    orphans = [];
    if (!photos) return;
    for (const ref of list) await photos.remove(ref).catch(() => {});
  }

  function commit(ctx: ReturnType<typeof load>, mutate: (c: PackingContext) => JournalRecord) {
    const { state, row, actorId } = ctx;
    const before = photoRefs(row);
    const resets = trackStepResets(row);
    const at = now();
    state.revision++;
    let record: JournalRecord;
    try {
      record = mutate({ actor: actorId, now: at });
    } catch (error) {
      rethrow(error);
    }
    journal(row, record, state.revision);
    const { sealed } = reconcile(state, row, actorId, at);
    resets(
      { actorId, at, revision: state.revision },
      record?.key === 'repeat-tests'
        ? 'назначена повторная проверка'
        : 'сняты зависимые подтверждения',
    );
    save(state);
    const after = new Set(photoRefs(row));
    orphans.push(...before.filter((ref) => !after.has(ref)));
    return { revision: state.revision, rowId: row.id, phase: row.phase || null, sealed };
  }

  const writeResults = (row: Row, kit: { contextToken: string }, results: FinalResults) => {
    row.finalChecks = {
      contextToken: kit.contextToken,
      results,
      legacyIssues: row.finalChecks?.legacyIssues,
    };
    if (!row.finalChecks.legacyIssues) delete row.finalChecks.legacyIssues;
  };

  function testsCommand(
    request: AssemblyFinishRequest,
    apply: (
      kit: FinalKit,
      results: FinalResults,
      c: FinalCtx,
    ) => { results: FinalResults; record: JournalRecord },
  ) {
    const ctx = load(request);
    const { row, g } = ctx;
    return commit(ctx, (c) => {
      const out = apply(g.kit, currentResults(row, g.kit), { ...c, active: g.testsActive });
      writeResults(row, g.kit, out.results);
      return out.record;
    });
  }

  function packingContext(request: AssemblyFinishRequest) {
    const ctx = load(request);
    if (ctx.g.gate.packingVersionWait)
      throw fail('BLOCKED', ctx.g.gate.packingVersionWait, 'VERSION_DECISION_PENDING');
    return ctx;
  }
  function packingCommand(
    request: AssemblyFinishRequest,
    apply: (
      p: PackingState,
      gate: PackingGate,
      c: PackingContext,
      row: Row,
    ) => { packing: PackingState; record: JournalRecord },
  ) {
    const ctx = packingContext(request);
    const { row, g } = ctx;
    return commit(ctx, (c) => {
      const out = apply(currentPacking(row, g.gate), g.gate, c, row);
      row.packing = out.packing;
      return out.record;
    });
  }

  /** Удаляет бинарь фото, не упомянутые ни в одной квартире (сброс демо, чужие откаты). */
  async function sweepPhotos({ olderThan = Infinity }: { olderThan?: number } = {}) {
    if (!photos) return 0;
    const used = new Set(read().rows.flatMap(photoRefs));
    let removed = 0;
    for (const key of await photos.keys()) {
      if (used.has(key as string)) continue;
      const item = (await photos.get(key as string)) as StagedPhoto | null;
      if (item && !(item.stagedAt < olderThan)) continue;
      await photos.remove(key as string).catch(() => {});
      removed++;
    }
    return removed;
  }

  const methods = {
    async setFinalCount(request: AssemblyFinishRequest = {}) {
      return testsCommand(request, (kit, results, c) =>
        setFinalCount(kit, results, request.value, c),
      );
    },

    async setFinalCheck(request: AssemblyFinishRequest = {}) {
      if (typeof request.value !== 'boolean')
        throw fail('VALIDATION', 'Некорректная команда', 'VALUE');
      return testsCommand(request, (kit, results, c) =>
        setFinalCheck(kit, results, request.key as string, request.value, c),
      );
    },

    async failFinalCheck(request: AssemblyFinishRequest = {}) {
      if (String(request.detail ?? '').trim().length > MAX_DETAIL)
        throw fail('VALIDATION', 'Описание не длиннее 1000 символов', 'DETAIL_TOO_LONG');
      return testsCommand(request, (kit, results, c) =>
        failFinalCheck(kit, results, request.key as string, request.detail, c),
      );
    },

    async retryFinalCheck(request: AssemblyFinishRequest = {}) {
      return testsCommand(request, (kit, results, c) =>
        retryFinalCheck(kit, results, request.key as string, c),
      );
    },

    /** «Запустить»: только через runner; без него — честный отказ (ручки запуска в УД нет). */
    async runFinalScenario(request: AssemblyFinishRequest = {}) {
      if (!scenarioRunner)
        throw fail(
          'BLOCKED',
          'Запуск сценария из кабинета пока недоступен: в API умного дома нет такой операции',
          'CAPABILITY_UNAVAILABLE',
        );
      const first = load(request);
      try {
        // Предпроверка без записи: те же правила, что и при фиксации.
        recordScenarioRun(
          first.g.kit,
          currentResults(first.row, first.g.kit),
          request.key as string,
          { actor: first.actorId, now: now(), active: first.g.testsActive },
          { accepted: true },
        );
      } catch (error) {
        rethrow(error);
      }
      const dispatch = await duringCheck({ read, save }, first.state, first.row, () =>
        scenarioRunner.run({ rowId: request.rowId as string, key: request.key as string }),
      );
      const ctx = load(request);
      const { row, g } = ctx;
      return {
        ...commit(ctx, (c) => {
          const out = recordScenarioRun(
            g.kit,
            currentResults(row, g.kit),
            request.key as string,
            { ...c, active: g.testsActive },
            dispatch,
          );
          writeResults(row, g.kit, out.results);
          return out.record;
        }),
        emulated: dispatch?.emulated === true,
      };
    },

    async repeatFinalChecks(request: AssemblyFinishRequest = {}) {
      const ctx = load(request);
      const { row, g } = ctx;
      return commit(ctx, (c) => {
        const out = repeatFinalChecks(c, {
          testsDone: row.phase === 'packing',
          sealed: Boolean(row.sealed),
          canWork: g.gate.canRepeatTests,
        });
        writeResults(row, g.kit, out.results);
        row.packing = invalidatePacking(currentPacking(row, g.gate), {
          serviceWork: g.gate.serviceWork,
        });
        return {
          key: 'repeat-tests',
          text: 'Сняты зависимые подтверждения',
          detail: 'Проверка комплекта',
          by: c.actor,
          at: c.now,
        };
      });
    },

    /**
     * Шаг 1 загрузки фото: бинарь (и миниатюра) уходит на сервер ЛК, в квартиру ничего не пишется.
     * Сервер сам измеряет тип и размер и проверяет окно съёмки по текущему состоянию.
     * Ответ — uploadId; без шага 2 файл не привязан и удаляется при очистке.
     */
    async stagePackingPhoto(request: AssemblyFinishRequest = {}) {
      if (!photos) throw fail('BLOCKED', 'Загрузка фото недоступна', 'CAPABILITY_UNAVAILABLE');
      const { kind, code = '', file, thumb } = request;
      if (!PHOTO_KINDS.includes(kind as string))
        throw fail('VALIDATION', 'Некорректный вид фото', 'PHOTO_KIND');
      if (!isBlob(file)) throw fail('VALIDATION', 'Файл фото не передан', 'PHOTO_FILE');
      const ctx = packingContext(request);
      const meta = {
        name: String((file as Blob & { name?: string }).name || request.name || '').slice(0, 200),
        size: file.size,
        type: file.type,
        takenAt: request.takenAt,
      };
      try {
        uploadPhoto(currentPacking(ctx.row, ctx.g.gate), kind as string, code, meta, ctx.g.gate, {
          actor: ctx.actorId,
          now: now(),
        });
      } catch (error) {
        rethrow(error);
      }
      await sweepPhotos({ olderThan: Date.now() - STAGED_TTL_MS });
      const uploadId = 'photo-' + newId();
      await photos.put(uploadId, {
        file,
        thumb: isBlob(thumb) && /^image\//.test(thumb.type) ? thumb : null,
        meta,
        rowId: ctx.row.id,
        actorId: ctx.actorId,
        kind,
        code,
        stagedAt: Date.now(),
      });
      return { uploadId, name: meta.name, size: meta.size, type: meta.type };
    },

    /** Шаг 2: привязка загруженного файла к квартире (команда с ревизией и контекстом). */
    async attachPackingPhoto(request: AssemblyFinishRequest = {}) {
      const { kind, code = '', uploadId } = request;
      if (!PHOTO_KINDS.includes(kind as string))
        throw fail('VALIDATION', 'Некорректный вид фото', 'PHOTO_KIND');
      const staged =
        photos && typeof uploadId === 'string'
          ? ((await photos.get(uploadId)) as StagedPhoto | null)
          : null;
      if (
        !staged ||
        staged.rowId !== request.rowId ||
        staged.actorId !== request.actorId ||
        staged.kind !== kind ||
        staged.code !== code
      )
        throw fail('VALIDATION', 'Файл фото не найден. Выберите фото заново.', 'PHOTO_UPLOAD');
      try {
        return packingCommand(request, (p, gate, c) =>
          uploadPhoto(p, kind as string, code, { ...staged.meta, ref: uploadId }, gate, c),
        );
      } catch (error) {
        // staged найден только при наличии хранилища и строкового uploadId.
        await photos!.remove(uploadId as string).catch(() => {});
        throw error;
      }
    },

    /** Чтение бинаря фото квартиры (variant: 'thumb' | 'file'); только привязанные ссылки. */
    async getPackingPhoto(request: AssemblyFinishRequest = {}) {
      const { rowId, ref, variant = 'thumb' } = request;
      const state = read();
      const row = state.rows.find((item) => item.id === rowId);
      // Права проверяются до чтения бинаря: наладчик квартиры, квартира не у жильца.
      if (
        !canWork(state, row, request.actorId, request.role) ||
        (row && (row.workCase?.workerId || row.worker) !== request.actorId)
      )
        throw fail('FORBIDDEN', 'Действие доступно только наладчику', 'ROLE');
      if (row?.resident) throw fail('BLOCKED', 'Квартира уже передана жителю', 'RESIDENT');
      if (!row || !photos || !photoRefs(row).includes(ref as string))
        throw fail('NOT_FOUND', 'Фото не найдено', 'PHOTO');
      const stored = (await photos.get(ref as string)) as StagedPhoto | null;
      if (!stored) throw fail('NOT_FOUND', 'Фото не найдено', 'PHOTO');
      return variant === 'file' ? stored.file : stored.thumb || stored.file;
    },

    async setPackingCheck(request: AssemblyFinishRequest = {}) {
      if (typeof request.value !== 'boolean')
        throw fail('VALIDATION', 'Некорректная команда', 'VALUE');
      return packingCommand(request, (p, gate, c) =>
        setPackingCheck(p, request.key as string, request.value, gate, c),
      );
    },

    /**
     * Фиксация сформированного PDF квартиры. Браузер строит файл по данным проекции и передаёт
     * signature, по которой строил; при расхождении с текущим составом — CONFLICT, файл не выдаётся.
     */
    async buildKitDocument(request: AssemblyFinishRequest = {}) {
      return packingCommand(request, (p, gate, c, row) => {
        if (gate.active && !gate.sealed) requireSignature(request, gate);
        return recordDocument(p, gate, c, row.number);
      });
    },

    async downloadSealPdf(request: AssemblyFinishRequest = {}) {
      return packingCommand(request, (p, gate, c, row) => {
        if (gate.active && !gate.sealed) requireSignature(request, gate);
        return recordSealPdf(p, gate, c, row.number);
      });
    },

    /** «Взята новая коробка…» при возврате в работу (returnNewBox). */
    async setReturnNewBox(request: AssemblyFinishRequest = {}) {
      if (typeof request.value !== 'boolean')
        throw fail('VALIDATION', 'Некорректная команда', 'VALUE');
      const ctx = packingContext(request);
      const { row, g } = ctx;
      if (row.returnToWork?.status !== 'Активен')
        throw fail('BLOCKED', 'Комплект не возвращён в работу', 'RETURN_NOT_ACTIVE');
      if (!g.gate.active) throw fail('BLOCKED', MESSAGES_PACK.STEP_NOT_ACTIVE, 'STEP_NOT_ACTIVE');
      return commit(ctx, (c) => {
        row.returnToWork = { ...row.returnToWork, newBox: request.value as boolean };
        return {
          key: 'return-new-box',
          text:
            'Квартира ' +
            row.number +
            ': ' +
            (request.value ? 'подтверждена новая коробка' : 'подтверждение новой коробки снято'),
          detail: '',
          by: c.actor,
          at: c.now,
        };
      });
    },
  };
  type Methods = typeof methods;
  const api = {} as Methods & { readonly sweepPhotos: typeof sweepPhotos };
  for (const [name, method] of Object.entries(methods) as Array<
    [keyof Methods, (request?: AssemblyFinishRequest) => Promise<unknown>]
  >) {
    (api as Record<string, unknown>)[name] = async (request?: AssemblyFinishRequest) => {
      try {
        return await method(request);
      } finally {
        await flushOrphans();
      }
    };
  }
  Object.defineProperty(api, 'sweepPhotos', { value: sweepPhotos, enumerable: false });
  return api;
}
