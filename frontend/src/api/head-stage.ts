import type {
  ApiErrorClass,
  CabinetState,
  HeadCheck,
  HeadCheckPlan,
  Row,
  StoreDeps,
  Template,
} from '../types/domain.ts';
import { journalStep } from '../assembly_finish/step-journal.ts';
import { configuration } from '../template-versions.ts';
import { HEAD_PLAN_REQUIRED, HEAD_PLAN_SOURCE, assemblyManifest } from './assembly-start.ts';
import { activeApartment, assemblySessionReason, headIdentityState } from './work-session.ts';
import { templateBlocksAssembly } from '../change_work/assembly-gate.ts';

const record = (value: unknown): value is Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value)) as boolean;
const text = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim());

export class HeadStageError extends Error {
  declare code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// { client: true } — только проекция UI по реестру клиента (HeadStagePanel); команды сервера
// (recordHeadCheck, reconcileHeadStage) — строгий серверный контекст.
export function headStageState(
  state: CabinetState,
  row: Row | undefined,
  actorId: string,
  { client = false } = {},
) {
  const blocked = (reason: string) => ({ reason, heads: [], checks: [], ready: false });
  if (!row) return blocked('Квартира не найдена');
  const reason = assemblySessionReason(state, row, actorId, { client });
  if (reason) return blocked(reason);
  if ((row.phase || (row.assemblyStart ? 'heads' : null)) !== 'heads') {
    return blocked('Проверки доступны только на этапе головных устройств');
  }
  if (row.problem) return blocked('Сначала устраните блокирующую проблему');
  if (templateBlocksAssembly(row, state.templates)) {
    return blocked('Сначала решение инженера по версии');
  }
  if (activeApartment(state, actorId, row.id)) return blocked('Есть другая активная квартира');
  const manifest = assemblyManifest(row, state.templates);
  if (manifest.reason) return blocked(manifest.reason);
  // assemblyManifest выше отклоняет квартиру без опубликованной конфигурации.
  const snapshot = configuration(row, state.templates) as Template;
  const positions = snapshot.positions;
  const sources = positions.filter((position) => position.type.startsWith('head-'));
  if (sources.some((position) => !/^H[1-9]\d*$/.test(position.code))) {
    return blocked('Некорректный код головной позиции');
  }
  if (Object.keys(row.bound || {}).some((code) => !positions.some((p) => p.code === code))) {
    return blocked('Есть привязки вне фактического состава');
  }
  if (Object.keys(row.headBindings || {}).some((code) => !sources.some((p) => p.code === code))) {
    return blocked('Есть головные привязки вне фактического состава');
  }
  // Учебный комплект несёт явный план в снимке; штатная сборка — замороженный при старте
  // системный минимум v8.12 (без наблюдательных проверок). Старые начатые квартиры без плана
  // задним числом не дополняются.
  const frozen = row.assemblyStart?.headPlan;
  if (!snapshot.headCheckPlan && record(frozen)) {
    if (
      frozen.schema !== 1 ||
      frozen.source !== HEAD_PLAN_SOURCE ||
      !Array.isArray(frozen.heads) ||
      frozen.heads.some(
        (item) =>
          !record(item) || JSON.stringify(item.required) !== JSON.stringify(HEAD_PLAN_REQUIRED),
      )
    ) {
      return blocked('Повреждён план обязательных проверок');
    }
    // Форма heads проверена условием выше.
    const frozenHeads = frozen.heads as Array<Record<string, unknown>>;
    if (
      frozenHeads.length !== sources.length ||
      sources.some(
        (p) => !frozenHeads.some((item) => item.code === p.code && item.model === p.model),
      )
    ) {
      return blocked('План не покрывает все головные позиции');
    }
  }
  const system = !snapshot.headCheckPlan && record(frozen);
  const plan: HeadCheckPlan | undefined = system
    ? { schema: 1, checks: [] }
    : snapshot.headCheckPlan;
  if (
    !system &&
    (plan?.schema !== 1 ||
      plan.scope !== (state.apiMode === 'http' ? 'server-v1' : 'demo-v1') ||
      !Array.isArray(plan.checks) ||
      !plan.checks.length)
  ) {
    return blocked('Нет поддерживаемого плана обязательных проверок Hn');
  }
  // Системный план задан выше, иначе форма плана проверена условием выше.
  const planChecks = (plan as HeadCheckPlan).checks as HeadCheck[];
  const ids = new Set<unknown>();
  for (const check of planChecks) {
    if (
      !record(check) ||
      !text(check.id) ||
      ids.has(check.id) ||
      !sources.some((p) => p.code === check.code) ||
      !text(check.title) ||
      !text(check.instruction) ||
      !text(check.expected)
    ) {
      return blocked('Повреждён план обязательных проверок');
    }
    ids.add(check.id);
  }
  if (!system && sources.some((p) => !planChecks.some((check) => check.code === p.code))) {
    return blocked('План не покрывает все головные позиции');
  }
  if (row.headCheckResults !== undefined && !record(row.headCheckResults)) {
    return blocked('Повреждены результаты проверок');
  }
  const heads = sources.map((position) => {
    const view = headIdentityState(state, row, actorId, position.code, { client });
    return {
      ...position,
      ...view,
      marked: Boolean(view.token && row.headMarkings?.[position.code]?.token === view.token),
    };
  });
  const checks = planChecks.map((check) => {
    // Каждая проверка плана ссылается на головную позицию состава (проверено выше).
    const head = heads.find((item) => item.code === check.code)!;
    const token = row.uiTokens?.checks?.[check.id] ?? JSON.stringify([snapshot, check, head.token]);
    const saved = row.headCheckResults?.[check.id];
    const result = record(saved) && saved.contextToken === token ? saved : null;
    const passed =
      result?.passed === true &&
      text(result.observed) &&
      result.evidence === 'manual-physical-observation';
    return {
      ...check,
      token,
      result,
      passed,
      reason: head.reason || (!head.verified ? 'Сначала сверьте модель и S/N' : ''),
    };
  });
  const ready =
    heads.every((head) => !head.reason && head.verified && head.marked) &&
    checks.every((check) => !check.reason && check.passed);
  return { reason: '', heads, checks, ready };
}

export function reconcileHeadStage(
  state: CabinetState,
  row: Row,
  actorId: string,
  ApiError: ApiErrorClass = HeadStageError,
) {
  if (!headStageState(state, row, actorId).ready) return false;
  if (row.headStageHistory !== undefined && !Array.isArray(row.headStageHistory)) {
    throw new ApiError('CORRUPT', 'Повреждена история этапов');
  }
  row.headStageHistory = [
    ...(row.headStageHistory || []),
    {
      from: 'heads',
      to: 'devices',
      actorId,
      at: new Date().toISOString(),
      revision: state.revision,
    },
  ];
  row.phase = 'devices';
  journalStep(row, 'heads', row.headStageHistory.at(-1)!);
  return true;
}

export interface RecordHeadCheckRequest {
  role?: string;
  actorId: string;
  rowId?: unknown;
  expectedRevision?: unknown;
  checkId?: unknown;
  contextToken?: unknown;
  passed?: unknown;
  observed?: unknown;
}

export function createHeadStageMethods({
  read,
  save,
  ApiError = HeadStageError,
}: Pick<StoreDeps, 'read' | 'save'> & { ApiError?: ApiErrorClass }) {
  return {
    async recordHeadCheck(request = {} as RecordHeadCheckRequest) {
      const { role, actorId, rowId, expectedRevision, checkId, contextToken, passed, observed } =
        request;
      if (role !== 'tech') throw new ApiError('FORBIDDEN', 'Проверка доступна только наладчику');
      const state = structuredClone(read());
      if (expectedRevision !== state.revision) throw new ApiError('CONFLICT', 'Данные изменились');
      const found = state.rows.find((item) => item.id === rowId);
      const view = headStageState(state, found, actorId);
      if (view.reason) throw new ApiError('BLOCKED', view.reason);
      const check = view.checks.find((item) => item.id === checkId);
      if (!check) throw new ApiError('VALIDATION', 'Неизвестная проверка');
      if (check.reason) throw new ApiError('BLOCKED', check.reason);
      // headStageState без квартиры возвращает reason — выше уже отказ.
      const row = found as Row;
      if (contextToken !== check.token)
        throw new ApiError('CONFLICT', 'Экземпляр или план изменился');
      if (typeof passed !== 'boolean' || !text(observed) || observed.trim().length > 1000) {
        throw new ApiError('VALIDATION', 'Укажите результат и наблюдение до 1000 символов');
      }
      if (row.headCheckHistory !== undefined && !Array.isArray(row.headCheckHistory)) {
        throw new ApiError('CORRUPT', 'Повреждена история проверок');
      }
      if (!Number.isSafeInteger(state.revision + 1))
        throw new ApiError('VALIDATION', 'Лимит ревизий');
      state.revision++;
      const result = {
        id: check.id,
        code: check.code,
        expected: check.expected,
        passed,
        observed: observed.trim(),
        contextToken,
        actorId,
        at: new Date().toISOString(),
        revision: state.revision,
        templateId: row.tpl,
        templateVersion: row.version,
        evidence: 'manual-physical-observation',
      };
      row.headCheckResults = { ...(row.headCheckResults || {}), [check.id]: result };
      row.headCheckHistory = [...(row.headCheckHistory || []), result];
      const advanced = reconcileHeadStage(state, row, actorId, ApiError);
      save(state);
      return { revision: state.revision, rowId, passed, advanced };
    },
  };
}
