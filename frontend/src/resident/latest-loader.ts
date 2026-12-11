// Перечитывание «последний запрос побеждает» для обзора приглашений и карточки квартиры.
// Опрос раз в 30 с, событие storage и reload после команды (своей или сервисной) могут идти
// одновременно; ответ, начатый раньше более нового запроса, не применяется — иначе
// задержавшийся старый опрос тихо откатил бы свежее состояние. Ошибка устаревшего запроса
// тоже не показывается. stop() — при размонтировании или смене объекта/квартиры.
export function createLatestLoader<T>(
  fetch: () => Promise<T>,
  { apply, fail }: { apply: (value: T) => void; fail: (error: unknown) => void },
) {
  let seq = 0;
  const load = async (): Promise<void> => {
    const id = ++seq;
    try {
      const value = await fetch();
      if (id === seq) apply(value);
    } catch (error) {
      if (id === seq) fail(error);
    }
  };
  load.stop = () => {
    seq++;
  };
  return load;
}
