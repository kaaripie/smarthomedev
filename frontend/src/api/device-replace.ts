// «Заменить устройство» в любом контексте работ: обычная сборка, доработка, сервис.
// Одна структурная причина недоступности {code, message, resolver} для кнопки и подсказки;
// сами команды (rejectPairedDevice, returnHeadDevice) проверяют те же правила на сервере.
import type { CabinetState, Row } from '../types/domain.ts';
import { configuration } from '../template-versions.ts';
import { templateBlocksAssembly } from '../change_work/assembly-gate.ts';
import { sessionBlockers, type SessionBlocker } from './session-blockers.ts';
import { activeApartment, serviceSessionBlocker, workSessionBlocker } from './work-session.ts';
import { serviceAssemblyContext, SERVICE_CONTEXT_TEXT } from './service-assembly.ts';
import { devicePairingReason, PAIRING_TEXT } from './device-pairing.ts';
import { headBindingReason } from './head-binding.ts';
import { DEVICE_OPERATION_WAIT } from './pairing-pause.ts';

/** Головное устройство: исполнительные позиции, привязанные к нему (отвязываются вместе с ним). */
export function replaceDependents(state: CabinetState, row: Row, code: string) {
  const snapshot = configuration(row, state.templates);
  const positions = Array.isArray(snapshot?.positions) ? snapshot.positions.filter(Boolean) : [];
  return positions.filter((p) => p.parent === code && row.bound?.[p.code]).map((p) => p.code);
}

/** Резолвер «снимает наладчик» с подписью конкретного действия. */
const byTech = (label: string) => ({ roles: ['tech' as const], label, action: null });

const manualRework = (row: Row) =>
  row.returnToWork?.kind === 'manual' && row.returnToWork.status === 'Активен';

/**
 * Почему зритель не может заменить устройство позиции; null — замена доступна.
 * head — головная позиция (returnHeadDevice), иначе исполнительная (rejectPairedDevice).
 */
export function replaceBlocker(
  state: CabinetState,
  row: Row | null | undefined,
  viewer: { actorId: string; role: string },
  { head = false }: { head?: boolean } = {},
): SessionBlocker | null {
  if (!row) return sessionBlockers.notFound();
  if (row.resident) return sessionBlockers.resident();
  const service = row.workCase?.kind === 'service';
  if (row.shipped && !service) return sessionBlockers.shippedNoService();
  if (row.needsReassignment) return sessionBlockers.reassignment();
  if (!row.worker) return sessionBlockers.notAssignee('Наладчик не назначен');
  if (viewer.actorId !== row.worker || viewer.role !== 'tech')
    return sessionBlockers.notAssignee('Заменить устройство может только назначенный наладчик');
  // Доработка назначена, но не начата: комплект ещё опломбирован.
  if (manualRework(row) && !row.returnToWork!.startedAt)
    return sessionBlockers.notStarted(
      'Доработка ещё не начата',
      byTech('назначенный наладчик кнопкой «Начать доработку»'),
    );
  if (service && row.workCase?.status !== 'В работе')
    return sessionBlockers.notStarted(
      'Сервисные работы ещё не начаты',
      byTech('назначенный наладчик по сервисной заявке'),
    );
  if (!service && row.sealed) return sessionBlockers.sealedKit();
  if (row.started !== true)
    return sessionBlockers.notStarted(
      'Сборка ещё не начата',
      byTech('назначенный наладчик кнопкой «Начать работу»'),
    );
  if (row.paused === true) return sessionBlockers.workPaused();
  const strict = service && serviceAssemblyContext(state, row, viewer.actorId);
  const session = strict
    ? serviceSessionBlocker(state, row, viewer.actorId, 'work')
    : service
      ? null
      : workSessionBlocker(state, row, viewer.actorId, 'work');
  if (session) return session;
  const reason = head
    ? headBindingReason(state, row, viewer.actorId, { reset: true })
    : devicePairingReason(state, row, viewer.actorId, { reset: true });
  if (!reason) return null;
  if (reason === DEVICE_OPERATION_WAIT || reason === 'Сначала остановите поиск устройств')
    return sessionBlockers.safePoint(reason);
  if (reason === PAIRING_TEXT.paused) return sessionBlockers.workPaused();
  if (reason === SERVICE_CONTEXT_TEXT) return sessionBlockers.serviceContext();
  if (templateBlocksAssembly(row, state.templates))
    return sessionBlockers.unappliedDecision(
      Number(row.changeWork?.target?.version ?? row.version ?? 0),
    );
  const occupied = activeApartment(state, viewer.actorId, row.id);
  if (occupied) return sessionBlockers.otherApartment(occupied.id, String(occupied.number));
  return sessionBlockers.replaceUnavailable(reason);
}
