// Чтение реестра для useRegistry: «последний запрос побеждает» и пассивное догоняющее чтение.
// Ответ getRegistry, начатый раньше более нового чтения (команда, пассивный sync, событие
// соседнего окна), не применяется — иначе поздний старый ответ откатил бы свежий реестр.
// Полное чтение (команда, «Обновить данные») применяет ответ и сообщает смену сессии.
// Пассивное (passive) только догоняет данные той же сессии: при другой сессии/роли или
// меньшей ревизии ответ отбрасывается; неизвестный исход, подготовленные действия и
// уведомление решает вызывающий — для passive он их не трогает.
/** Минимум снимка реестра, нужный читателю: сессия и ревизия. */
export interface ReadableRegistry {
  revision: number;
  session?: { actorId: string; role: string } | null;
}
export type ReadMode = 'identity' | 'full' | 'passive';

export function identityOf(registry: ReadableRegistry) {
  return registry.session
    ? JSON.stringify([registry.session.actorId, registry.session.role])
    : 'demo';
}

export function createRegistryReader<R extends ReadableRegistry>(
  fetch: () => Promise<R>,
  {
    isActive = () => true,
    apply,
  }: { isActive?: () => boolean; apply: (next: R, mode: ReadMode) => void },
) {
  let seq = 0,
    current = null as R | null,
    identity = null as string | null;
  const read = async ({ passive = false } = {}) => {
    const ticket = ++seq;
    let next: R;
    try {
      next = await fetch();
    } catch (error) {
      // Ошибка устаревшего чтения не закрывает уже успешное более новое; ошибку новейшего
      // чтения получает вызывающий (команда — как прежде, sync — см. useRegistry).
      if (!isActive() || ticket !== seq) return 'stale';
      throw error;
    }
    if (!isActive() || ticket !== seq) return 'stale';
    const nextIdentity = identityOf(next);
    if (passive) {
      if (identity !== nextIdentity) return 'ignored';
      if (current && !(next.revision >= current.revision)) return 'ignored';
      current = next;
      apply(next, 'passive');
      return 'passive';
    }
    const changed = identity !== nextIdentity;
    identity = nextIdentity;
    current = next;
    apply(next, changed ? 'identity' : 'full');
    return changed ? 'identity' : 'full';
  };
  return {
    read,
    // Размонтирование: ответы уже начатых чтений не применяются.
    stop: () => {
      seq++;
    },
    // AUTH_REQUIRED: реестра нет. Начатые чтения не применяются, доверенная сессия сброшена —
    // пассивное чтение ничего не восстанавливает до новой полной авторизации (полного чтения).
    forget: () => {
      seq++;
      current = null;
      identity = null;
    },
  };
}
