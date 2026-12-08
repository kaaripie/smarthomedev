// Синхронный guard отрисовки карточки приглашения. Состояние диалога могло быть загружено для
// другой квартиры (rowId сменился в том же экземпляре) — такая карточка не показывается ни
// одного кадра, пока не придёт ответ для текущей. Ссылка, текст и QR — только когда сервер
// отдал share и ответственный — текущий сотрудник (responsible.isMe): так владелец видит
// ссылку и после получения дома (NP-40), а не владелец — никогда. Смену сотрудника/объекта
// закрывает keyed remount (Cabinet routeKey, key диалога), а не этот guard.
export const visibleInvitation = (view, rowId) => (view && view.rowId === rowId ? view : null);
// latest — что клиент уже знает о квартире из обзора: { revision, responsible } строки
// getInvitationOverview. Если обзор новее карточки (revision больше) и там ответственный — не
// текущий сотрудник, прежний share не показывается ни одного кадра. Карточка или ответ команды
// той же или более новой ревизии — источник истины (законный владелец не теряет ссылку).
export const visibleShare = (view, latest = null) => {
  if (!view?.share || view.responsible?.isMe !== true) return null;
  const newer =
    Number.isFinite(latest?.revision) &&
    Number.isFinite(view.revision) &&
    latest.revision > view.revision;
  if (newer && latest.responsible?.isMe !== true) return null;
  return view.share;
};
