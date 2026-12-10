import { trackStepResets } from './step-journal.mjs';
import { duringCheck } from '../api/pairing-pause.mjs';
import { workspaceFacts } from './workspace-facts.mjs';
// Команды API ЛК шагов «Проверка комплекта» и «Упаковка» (демо-сервер в браузере и эталон для Go).
// Форма как у createAssemblyStartMethods: { role, actorId, rowId, expectedRevision, contextToken, … }.
// Каждая команда заново строит проекцию из текущего состояния; браузерные флаги не используются.

import { serviceAssemblyContext } from '../api/service-assembly.mjs';
import { workers } from '../domain.mjs';
import { AssemblyFinishError } from './errors.mjs';
import { finalizeManualReturn } from '../returns/manual-return.mjs';
import {
  failFinalCheck,
  recordScenarioRun,
  repeatFinalChecks,
  retryFinalCheck,
  setFinalCheck,
  setFinalCount,
} from './final-checks.mjs';
import {
  MESSAGES as MESSAGES_PACK,
  completePacking,
  invalidatePacking,
  packingBlockers,
  recordDocument,
  recordSealPdf,
  setPackingCheck,
  uploadPhoto,
} from './packing.mjs';
import {
  currentPacking,
  currentResults,
  defaultFlowAdapter,
  finishGate,
  testsBlockers,
} from './projection.mjs';
import { kitDocumentModel, personName, sealModel } from './kit-document.mjs';
import { recordOwner } from '../api/assembly-owner.mjs';
import { captureReadyRecord } from '../archive/ready-record.mjs';
import { finalizeChangeWork } from '../change_work/engine.mjs';
import { reconcileUpdateTechnical } from '../change_work/auto-technical.mjs';
import { pendingVersionDecision } from '../template-versions.mjs';

/**
 * Демо-эмуляция запуска сценария. В контракте УД нет ручки запуска сценария, поэтому реальная
 * доставка, исполнение и ошибки устройства остаются неподтверждёнными: запись помечается emulated.
 */
export const demoScenarioRunner = Object.freeze({
  emulated: true,
  async run({ rowId, key }) {
    return { accepted: true, emulated: true, operationId: 'demo-run-' + rowId + '-' + key };
  },
});

const MAX_DETAIL = 1000;
const PHOTO_KINDS = ['devices', 'box', 'sealed'];
const STAGED_TTL_MS = 30 * 60 * 1000;
const isBlob = (value) => typeof Blob !== 'undefined' && value instanceof Blob;

/** Все ссылки на бинарь фото, упомянутые в квартире. */
/**
 * Право работать наладчиком на объекте квартиры — по справочнику сотрудников сервера, а не по
 * основной роли навигации (совмещённый РП+наладчик rp2, docs/integration/combined-technician.md):
 * активен, явная роль tech, роль сессии принадлежит сотруднику, без ролей dev/manager, член объекта.
 * Старое состояние без справочника — список наладчиков (как knownWorker в work-session).
 */
export function canWork(state, row, actorId, role) {
  if (!actorId || role === 'dev' || role === 'manager') return false;
  if (Array.isArray(state.people)) {
    const person = state.people.find((p) => p.id === actorId);
    return Boolean(
      person?.active &&
        Array.isArray(person.roles) &&
        person.roles.includes('tech') &&
        person.roles.includes(role) &&
        !person.roles.some((r) => r === 'dev' || r === 'manager') &&
        (!row || (Array.isArray(person.objects) && person.objects.includes(row.obj))),
    );
  }
  // Обратная совместимость: старый DTO без справочника — основная роль tech и список наладчиков.
  return role === 'tech' && (state.workers || workers).some((w) => w.id === actorId);
}

export function photoRefs(row) {
  const p = row?.packing?.photos;
  if (!p) return [];
  return [p.box, p.sealed, ...Object.values(p.devices || {})]
    .map((item) => item?.ref)
    .filter((ref) => typeof ref === 'string' && ref);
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
}) {
  const fail = (code, message, reason, details) => {
    const error = new ApiError(code, message);
    if (reason) error.reason = reason;
    if (details) error.details = details;
    return error;
  };
  const rethrow = (error) => {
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

  function requireSignature(request, gate) {
    if (request.signature !== gate.signature)
      throw fail('CONFLICT', 'Состав изменён — сформируйте PDF заново', 'STALE_DOCUMENT');
  }

  function load(request) {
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
    if (row.shipped && !serviceAssemblyContext(state, row, actorId))
      throw fail('BLOCKED', 'Комплект уже передан застройщику', 'SHIPPED');
    // Долгая операция УД этой квартиры (контракт assembly_flow row.deviceOperation).
    if (row.deviceOperation?.status === 'running')
      throw fail('BLOCKED', 'Дождитесь завершения операции на устройстве', 'DEVICE_OPERATION');
    const g = finishGate(state, row, actorId, flow);
    if (!g.kit) throw fail('BLOCKED', g.reason, 'NO_TEMPLATE');
    if (contextToken !== g.kit.contextToken)
      throw fail(
        'CONFLICT',
        'Состав или привязки изменились. Обновите карточку квартиры.',
        'CONTEXT',
      );
    if (!Number.isSafeInteger(state.revision + 1))
      throw fail('VALIDATION', 'Исчерпан счётчик ревизий', 'REVISION_LIMIT');
    return { state, row, g, actorId };
  }

  function journal(row, record, revision) {
    if (!record) return;
    row.finishJournal = [
      ...(Array.isArray(row.finishJournal) ? row.finishJournal : []),
      { ...record, revision },
    ];
  }

  function history(row, from, to, actorId, at, revision) {
    row.finishHistory = [
      ...(Array.isArray(row.finishHistory) ? row.finishHistory : []),
      { from, to, actorId, at, revision },
    ];
  }

  /** Автопереходы (flowAutoComplete): tests → packing → опломбирован; откат при устаревании. */
  function reconcile(state, row, actorId, at) {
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
  let orphans = [];
  async function flushOrphans() {
    const list = orphans;
    orphans = [];
    if (!photos) return;
    for (const ref of list) await photos.remove(ref).catch(() => {});
  }

  function commit(ctx, mutate) {
    const { state, row, actorId } = ctx;
    const before = photoRefs(row);
    const resets = trackStepResets(row);
    const at = now();
    state.revision++;
    let record;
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

  const writeResults = (row, kit, results) => {
    row.finalChecks = {
      contextToken: kit.contextToken,
      results,
      legacyIssues: row.finalChecks?.legacyIssues,
    };
    if (!row.finalChecks.legacyIssues) delete row.finalChecks.legacyIssues;
  };

  function testsCommand(request, apply) {
    const ctx = load(request);
    const { row, g } = ctx;
    return commit(ctx, (c) => {
      const out = apply(g.kit, currentResults(row, g.kit), { ...c, active: g.testsActive });
      writeResults(row, g.kit, out.results);
      return out.record;
    });
  }

  function packingContext(request) {
    const ctx = load(request);
    if (ctx.g.gate.packingVersionWait)
      throw fail('BLOCKED', ctx.g.gate.packingVersionWait, 'VERSION_DECISION_PENDING');
    return ctx;
  }
  function packingCommand(request, apply) {
    const ctx = packingContext(request);
    const { row, g } = ctx;
    return commit(ctx, (c) => {
      const out = apply(currentPacking(row, g.gate), g.gate, c, row);
      row.packing = out.packing;
      return out.record;
    });
  }

  /** Удаляет бинарь фото, не упомянутые ни в одной квартире (сброс демо, чужие откаты). */
  async function sweepPhotos({ olderThan = Infinity } = {}) {
    if (!photos) return 0;
    const used = new Set(read().rows.flatMap(photoRefs));
    let removed = 0;
    for (const key of await photos.keys()) {
      if (used.has(key)) continue;
      const item = await photos.get(key);
      if (item && !(item.stagedAt < olderThan)) continue;
      await photos.remove(key).catch(() => {});
      removed++;
    }
    return removed;
  }

  const methods = {
    async setFinalCount(request = {}) {
      return testsCommand(request, (kit, results, c) =>
        setFinalCount(kit, results, request.value, c),
      );
    },

    async setFinalCheck(request = {}) {
      if (typeof request.value !== 'boolean')
        throw fail('VALIDATION', 'Некорректная команда', 'VALUE');
      return testsCommand(request, (kit, results, c) =>
        setFinalCheck(kit, results, request.key, request.value, c),
      );
    },

    async failFinalCheck(request = {}) {
      if (String(request.detail ?? '').trim().length > MAX_DETAIL)
        throw fail('VALIDATION', 'Описание не длиннее 1000 символов', 'DETAIL_TOO_LONG');
      return testsCommand(request, (kit, results, c) =>
        failFinalCheck(kit, results, request.key, request.detail, c),
      );
    },

    async retryFinalCheck(request = {}) {
      return testsCommand(request, (kit, results, c) =>
        retryFinalCheck(kit, results, request.key, c),
      );
    },

    /** «Запустить»: только через runner; без него — честный отказ (ручки запуска в УД нет). */
    async runFinalScenario(request = {}) {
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
          request.key,
          { actor: first.actorId, now: now(), active: first.g.testsActive },
          { accepted: true },
        );
      } catch (error) {
        rethrow(error);
      }
      const dispatch = await duringCheck({ read, save }, first.state, first.row, () =>
        scenarioRunner.run({ rowId: request.rowId, key: request.key }),
      );
      const ctx = load(request);
      const { row, g } = ctx;
      return {
        ...commit(ctx, (c) => {
          const out = recordScenarioRun(
            g.kit,
            currentResults(row, g.kit),
            request.key,
            { ...c, active: g.testsActive },
            dispatch,
          );
          writeResults(row, g.kit, out.results);
          return out.record;
        }),
        emulated: dispatch?.emulated === true,
      };
    },

    async repeatFinalChecks(request = {}) {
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
    async stagePackingPhoto(request = {}) {
      if (!photos) throw fail('BLOCKED', 'Загрузка фото недоступна', 'CAPABILITY_UNAVAILABLE');
      const { kind, code = '', file, thumb } = request;
      if (!PHOTO_KINDS.includes(kind))
        throw fail('VALIDATION', 'Некорректный вид фото', 'PHOTO_KIND');
      if (!isBlob(file)) throw fail('VALIDATION', 'Файл фото не передан', 'PHOTO_FILE');
      const ctx = packingContext(request);
      const meta = {
        name: String(file.name || request.name || '').slice(0, 200),
        size: file.size,
        type: file.type,
        takenAt: request.takenAt,
      };
      try {
        uploadPhoto(currentPacking(ctx.row, ctx.g.gate), kind, code, meta, ctx.g.gate, {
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
    async attachPackingPhoto(request = {}) {
      const { kind, code = '', uploadId } = request;
      if (!PHOTO_KINDS.includes(kind))
        throw fail('VALIDATION', 'Некорректный вид фото', 'PHOTO_KIND');
      const staged = photos && typeof uploadId === 'string' ? await photos.get(uploadId) : null;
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
          uploadPhoto(p, kind, code, { ...staged.meta, ref: uploadId }, gate, c),
        );
      } catch (error) {
        await photos.remove(uploadId).catch(() => {});
        throw error;
      }
    },

    /** Чтение бинаря фото квартиры (variant: 'thumb' | 'file'); только привязанные ссылки. */
    async getPackingPhoto(request = {}) {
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
      if (!row || !photos || !photoRefs(row).includes(ref))
        throw fail('NOT_FOUND', 'Фото не найдено', 'PHOTO');
      const stored = await photos.get(ref);
      if (!stored) throw fail('NOT_FOUND', 'Фото не найдено', 'PHOTO');
      return variant === 'file' ? stored.file : stored.thumb || stored.file;
    },

    async setPackingCheck(request = {}) {
      if (typeof request.value !== 'boolean')
        throw fail('VALIDATION', 'Некорректная команда', 'VALUE');
      return packingCommand(request, (p, gate, c) =>
        setPackingCheck(p, request.key, request.value, gate, c),
      );
    },

    /**
     * Фиксация сформированного PDF квартиры. Браузер строит файл по данным проекции и передаёт
     * signature, по которой строил; при расхождении с текущим составом — CONFLICT, файл не выдаётся.
     */
    async buildKitDocument(request = {}) {
      return packingCommand(request, (p, gate, c, row) => {
        if (gate.active && !gate.sealed) requireSignature(request, gate);
        return recordDocument(p, gate, c, row.number);
      });
    },

    async downloadSealPdf(request = {}) {
      return packingCommand(request, (p, gate, c, row) => {
        if (gate.active && !gate.sealed) requireSignature(request, gate);
        return recordSealPdf(p, gate, c, row.number);
      });
    },

    /** «Взята новая коробка…» при возврате в работу (returnNewBox). */
    async setReturnNewBox(request = {}) {
      if (typeof request.value !== 'boolean')
        throw fail('VALIDATION', 'Некорректная команда', 'VALUE');
      const ctx = packingContext(request);
      const { row, g } = ctx;
      if (row.returnToWork?.status !== 'Активен')
        throw fail('BLOCKED', 'Комплект не возвращён в работу', 'RETURN_NOT_ACTIVE');
      if (!g.gate.active) throw fail('BLOCKED', MESSAGES_PACK.STEP_NOT_ACTIVE, 'STEP_NOT_ACTIVE');
      return commit(ctx, (c) => {
        row.returnToWork = { ...row.returnToWork, newBox: request.value };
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
  const api = {};
  for (const [name, method] of Object.entries(methods)) {
    api[name] = async (request) => {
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
