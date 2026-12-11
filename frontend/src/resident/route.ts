// Публичный маршрут навигационной страницы жителя.
// Поддерживаются обе формы: «#resident/<token>» (ссылки прототипа v8.12) и «#/resident/<token>».
// «#/receive/<token>» — эмуляция PWA «Салют» по ссылке получения дома (только демо-сборка).
// Короткий код приглашения не является идентификатором доступа: принимается только
// длинный непрогнозируемый навигационный токен.

export const NAVIGATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

const ROUTE_PATTERN = /^#\/?(resident|receive)\/(.*)$/;

export function isNavigationToken(value: unknown) {
  return typeof value === 'string' && NAVIGATION_TOKEN_PATTERN.test(value);
}

// null — это не маршрут жителя (оболочка ЛК обрабатывает адрес сама).
// { kind: 'resident', token: null } — маршрут жителя с недопустимым токеном: страница
// показывает «Ссылка не работает» без обращения к серверу.
export function parseResidentRoute(hash: unknown) {
  if (typeof hash !== 'string') return null;
  const match = ROUTE_PATTERN.exec(hash);
  if (!match) return null;
  let token;
  try {
    token = decodeURIComponent(match[2]);
  } catch {
    token = '';
  }
  return { kind: match[1], token: isNavigationToken(token) ? token : null };
}

export function residentHash(token: string) {
  if (!isNavigationToken(token)) throw new TypeError('Недопустимый навигационный токен');
  return `#/resident/${token}`;
}
