import { journalStep } from '../assembly_finish/step-journal.mjs';
import { configuration } from '../template-versions.mjs';
import { HEAD_PLAN_REQUIRED, HEAD_PLAN_SOURCE, assemblyManifest } from './assembly-start.mjs';
import { activeApartment, assemblySessionReason, headIdentityState } from './work-session.mjs';
import { templateBlocksAssembly } from '../change_work/assembly-gate.mjs';

const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && Boolean(value.trim());

export class HeadStageError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// { client: true } — только проекция UI по реестру клиента (HeadStagePanel); команды сервера
// (recordHeadCheck, reconcileHeadStage) — строгий серверный контекст.
export function headStageState(state, row, actorId, { client = false } = {}) {
  const blocked = (reason) => ({ reason, heads: [], checks: [], ready: false });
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
  const snapshot = configuration(row, state.templates);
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
    if (
      frozen.heads.length !== sources.length ||
      sources.some(
        (p) => !frozen.heads.some((item) => item.code === p.code && item.model === p.model),
      )
    ) {
      return blocked('План не покрывает все головные позиции');
    }
  }
  const system = !snapshot.headCheckPlan && record(frozen);
  const plan = system ? { schema: 1, checks: [] } : snapshot.headCheckPlan;
  if (
    !system &&
    (plan?.schema !== 1 ||
      plan.scope !== (state.apiMode === 'http' ? 'server-v1' : 'demo-v1') ||
      !Array.isArray(plan.checks) ||
      !plan.checks.length)
  ) {
    return blocked('Нет поддерживаемого плана обязательных проверок Hn');
  }
  const ids = new Set();
  for (const check of plan.checks) {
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
  if (!system && sources.some((p) => !plan.checks.some((check) => check.code === p.code))) {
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
  const checks = plan.checks.map((check) => {
    const head = heads.find((item) => item.code === check.code);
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

export function reconcileHeadStage(state, row, actorId, ApiError = HeadStageError) {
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
  journalStep(row, 'heads', row.headStageHistory.at(-1));
  return true;
}

export function createHeadStageMethods({ read, save, ApiError = HeadStageError }) {
  return {
    async recordHeadCheck(request = {}) {
      const { role, actorId, rowId, expectedRevision, checkId, contextToken, passed, observed } =
        request;
      if (role !== 'tech') throw new ApiError('FORBIDDEN', 'Проверка доступна только наладчику');
      const state = structuredClone(read());
      if (expectedRevision !== state.revision) throw new ApiError('CONFLICT', 'Данные изменились');
      const row = state.rows.find((item) => item.id === rowId);
      const view = headStageState(state, row, actorId);
      if (view.reason) throw new ApiError('BLOCKED', view.reason);
      const check = view.checks.find((item) => item.id === checkId);
      if (!check) throw new ApiError('VALIDATION', 'Неизвестная проверка');
      if (check.reason) throw new ApiError('BLOCKED', check.reason);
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
